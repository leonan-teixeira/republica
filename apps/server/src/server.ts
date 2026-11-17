import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { performance } from "node:perf_hooks";
import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, type MatchConfig } from "@republica/config";
import { FeedbackSubmitSchema, PartyCreateSchema, PartyJoinSchema, type ErrorCode } from "@republica/contracts";
import {
  clockAnchor,
  officeOf,
  isVisibleTo,
  defaultCommands,
  defaultScheduledHandlers,
  projectSnapshot,
  type CommandRegistry,
  type ScheduledRegistry,
} from "@republica/engine";
import { Server, type Socket } from "socket.io";
import { z } from "zod";
import { Metrics, roomRef, silentLogger, type Logger } from "./observability";
import { TokenBucket } from "./rateLimit";
import { InMemoryRoomRepository, type RoomRepository } from "./repository";
import { generateRoomCode, Room, RoomError, type RoomListener } from "./room";

export interface GameServerOptions {
  repo?: RoomRepository;
  monotonicNow?: () => number;
  wallNow?: () => number;
  /** 0 desliga o loop automático (testes chamam `room.tick()`). */
  tickIntervalMs?: number;
  /** Comandos extras, além dos do Marco 1. */
  extraCommands?: CommandRegistry;
  scheduled?: ScheduledRegistry;
  config?: MatchConfig;
  corsOrigin?: string | string[];
  tokenTtlMs?: number;
  rateLimit?: { capacity: number; refillPerSecond: number };
  logger?: Logger;
  metrics?: Metrics;
  /** Se definido, /metrics exige `Authorization: Bearer <token>`. */
  metricsToken?: string;
  /** Salas sem ninguém conectado e sem atividade por este tempo são removidas da memória e do banco. */
  lobbyTtlMs?: number;
  endedTtlMs?: number;
}

const NameSchema = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, "").trim())
  .pipe(z.string().min(1).max(24));

const CreateSchema = z.strictObject({ displayName: NameSchema });
const JoinSchema = z.union([
  z.strictObject({ code: z.string().min(1).max(8), displayName: NameSchema }),
  z.strictObject({ code: z.string().min(1).max(8), reconnectToken: z.string().min(16).max(128) }),
]);

const RemoveBotSchema = z.strictObject({ participantId: z.string().min(1).max(64) });
const ChatSchema = z.strictObject({
  text: z
    .string()
    .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(280)),
});
const CHAT_HISTORY = 50;

type Ack = (response: unknown) => void;
const fail = (code: ErrorCode, message: string) => ({ ok: false as const, error: { code, message } });

interface Session {
  room: Room;
  participantId: string;
}

export function createGameServer(options: GameServerOptions = {}) {
  const repo: RoomRepository = options.repo ?? new InMemoryRoomRepository();
  const monotonicNow = options.monotonicNow ?? (() => performance.now());
  const wallNow = options.wallNow ?? (() => Date.now());
  const tickIntervalMs = options.tickIntervalMs ?? 250;
  const config = options.config ?? DEFAULT_MATCH_CONFIG;
  const rate = options.rateLimit ?? { capacity: 30, refillPerSecond: 15 };

  const logger = options.logger ?? silentLogger;
  const metrics = options.metrics ?? new Metrics();
  const startedAt = wallNow();
  const lobbyTtlMs = options.lobbyTtlMs ?? 2 * 60 * 60 * 1000;
  const endedTtlMs = options.endedTtlMs ?? 24 * 60 * 60 * 1000;

  const rooms = new Map<string, Room>();
  /** Um socket ativo por participante; reconectar substitui o anterior. */
  const sockets = new Map<string, Map<string, Socket>>();
  const sessions = new WeakMap<Socket, Session>();

  /** Saúde e métricas operacionais: só contagens e tempos, nunca dado de jogo nem código de sala. */
  const httpServer: HttpServer = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, uptimeSeconds: Math.round((wallNow() - startedAt) / 1000), rooms: rooms.size }));
      return;
    }
    if (req.method === "GET" && path === "/metrics") {
      if (options.metricsToken && req.headers["authorization"] !== `Bearer ${options.metricsToken}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(metrics.snapshot()));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false }));
  });
  const io = new Server(httpServer, {
    cors: { origin: options.corsOrigin ?? ["http://localhost:5173"] },
    maxHttpBufferSize: 64 * 1024,
  });

  const registry: CommandRegistry = { ...defaultCommands, ...options.extraCommands };

  /** Chat não é estado de jogo: fica em memória, por sala, e funciona com o jogo pausado. */
  const chats = new Map<string, { id: number; participantId: string; displayName: string; text: string; sentAt: number }[]>();

  const roomSockets = (room: Room) => sockets.get(room.code) ?? new Map<string, Socket>();

  const listener: RoomListener = {
    onRoom(room) {
      io.to(`room:${room.code}`).emit("room.snapshot", room.view());
    },
    onClock(room) {
      const m = room.match;
      if (m) io.to(`room:${room.code}`).emit("game.clock", { matchId: m.matchId, version: m.version, ...clockAnchor(m) });
    },
    onEvents(room, events) {
      const m = room.match;
      if (!m || events.length === 0) return;
      const fromSequence = (events[0]?.sequence ?? 1) - 1;
      for (const [participantId, socket] of roomSockets(room)) {
        const visible = events.filter((e) => isVisibleTo(e, participantId));
        // Lote sem eventos visíveis também é enviado: serve de cursor, para o
        // cliente distinguir "evento privado alheio" de "atualização perdida".
        socket.emit("game.update", {
          matchId: m.matchId,
          version: m.version,
          fromSequence,
          lastSequence: m.nextEventSequence - 1,
          events: visible,
        });
      }
    },
  };

  const deps = () => ({
    repo,
    monotonicNow,
    wallNow,
    registry,
    scheduled: { ...defaultScheduledHandlers, ...options.scheduled },
    listener,
    tokenTtlMs: options.tokenTtlMs ?? 24 * 60 * 60 * 1000,
    logger,
    metrics,
  });

  function bind(socket: Socket, room: Room, participantId: string) {
    const byParticipant = sockets.get(room.code) ?? new Map<string, Socket>();
    sockets.set(room.code, byParticipant);
    const previous = byParticipant.get(participantId);
    byParticipant.set(participantId, socket);
    sessions.set(socket, { room, participantId });
    void socket.join(`room:${room.code}`);
    if (previous && previous !== socket) {
      sessions.delete(previous);
      previous.disconnect(true);
    }
  }

  io.on("connection", (socket) => {
    const bucket = new TokenBucket(rate.capacity, rate.refillPerSecond, monotonicNow);

    /** Envolve um handler: limite de taxa, erro tipado e ack seguro. */
    const handle =
      (fn: (payload: unknown, session: Session | undefined) => Promise<unknown>) =>
      async (...args: unknown[]) => {
        // Evento emitido sem payload (`emitWithAck("room.start")`): o ack chega como primeiro argumento.
        const ack = (typeof args.at(-1) === "function" ? args.at(-1) : undefined) as Ack | undefined;
        const payload = ack && args.length === 1 ? undefined : args[0];
        const reply = (r: unknown) => typeof ack === "function" && ack(r);
        if (!bucket.take()) {
          metrics.inc("rate_limited");
          logger.log("warn", "rate_limited", { socket: socket.id });
          return reply(fail("RATE_LIMITED", "Muitas ações em pouco tempo."));
        }
        try {
          reply(await fn(payload, sessions.get(socket)));
        } catch (e) {
          if (e instanceof RoomError) {
            metrics.inc(`errors_${e.code}`);
            return reply(fail(e.code, e.message));
          }
          metrics.inc("errors_unexpected");
          logger.log("error", "unexpected_error", { error: e instanceof Error ? e.name : "unknown" });
          reply(fail("INVALID_PAYLOAD", "Não foi possível processar a solicitação."));
        }
      };

    const need = (s: Session | undefined): Session => {
      if (!s) throw new RoomError("UNAUTHENTICATED", "Entre em uma sala primeiro.");
      return s;
    };

    socket.on(
      "room.create",
      handle(async (payload) => {
        const parsed = CreateSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", "Informe um nome de 1 a 24 caracteres.");
        let code = generateRoomCode();
        while (rooms.has(code)) code = generateRoomCode();
        const { room, participantId, reconnectToken } = await Room.create(code, config, parsed.data.displayName, deps());
        rooms.set(code, room);
        metrics.inc("rooms_created");
        logger.log("info", "room.created", { room: roomRef(code) });
        bind(socket, room, participantId);
        await room.setConnected(participantId, true);
        return { ok: true, code, participantId, reconnectToken, room: room.view() };
      }),
    );

    socket.on(
      "room.join",
      handle(async (payload) => {
        const parsed = JoinSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", "Dados de entrada inválidos.");
        const data = parsed.data;
        const room = rooms.get(data.code.toUpperCase());
        if (!room) throw new RoomError("FORBIDDEN", "Sala não encontrada.");

        let participantId: string;
        let reconnectToken: string | undefined;
        if ("reconnectToken" in data) {
          const id = room.authenticate(data.reconnectToken);
          if (!id) throw new RoomError("UNAUTHENTICATED", "Sessão expirada ou inválida.");
          participantId = id;
        } else {
          ({ participantId, reconnectToken } = await room.join(data.displayName));
        }
        bind(socket, room, participantId);
        metrics.inc("reconnectToken" in data ? "reconnects" : "joins");
        logger.log("info", "reconnectToken" in data ? "room.reconnected" : "room.joined", { room: roomRef(room.code), participant: participantId });
        await room.setConnected(participantId, true);
        if (room.match) socket.emit("game.snapshot", projectSnapshot(room.match, participantId));
        socket.emit("chat.history", chats.get(room.code) ?? []);
        return { ok: true, code: room.code, participantId, ...(reconnectToken ? { reconnectToken } : {}), room: room.view() };
      }),
    );

    socket.on(
      "room.start",
      handle(async (_payload, session) => {
        const { room, participantId } = need(session);
        await room.start(participantId);
        metrics.inc("matches_started");
        logger.log("info", "match.started", { room: roomRef(room.code), players: room.record.participants.length });
        return { ok: true };
      }),
    );

    socket.on(
      "room.addBot",
      handle(async (_payload, session) => {
        const { room, participantId } = need(session);
        const botId = await room.addBot(participantId);
        logger.log("info", "room.bot_added", { room: roomRef(room.code), participant: botId });
        return { ok: true, participantId: botId };
      }),
    );

    socket.on(
      "room.removeBot",
      handle(async (payload, session) => {
        const { room, participantId } = need(session);
        const parsed = RemoveBotSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", "Informe o bot.");
        await room.removeBot(participantId, parsed.data.participantId);
        return { ok: true };
      }),
    );

    socket.on(
      "party.create",
      handle(async (payload, session) => {
        const { room, participantId } = need(session);
        const parsed = PartyCreateSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", parsed.error.issues[0]?.message ?? "Partido inválido.");
        const partyId = await room.createParty(participantId, parsed.data.sigla, parsed.data.opposition);
        return { ok: true, partyId };
      }),
    );

    socket.on(
      "party.join",
      handle(async (payload, session) => {
        const { room, participantId } = need(session);
        const parsed = PartyJoinSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", "Informe o partido.");
        await room.joinParty(participantId, parsed.data.partyId);
        return { ok: true };
      }),
    );

    socket.on(
      "party.leave",
      handle(async (_payload, session) => {
        const { room, participantId } = need(session);
        await room.leaveParty(participantId);
        return { ok: true };
      }),
    );

    socket.on(
      "game.command",
      handle(async (payload, session) => {
        const { room, participantId } = need(session);
        return room.command(participantId, payload);
      }),
    );

    socket.on(
      "chat.send",
      handle(async (payload, session) => {
        const { room, participantId } = need(session);
        const parsed = ChatSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", "A mensagem deve ter de 1 a 280 caracteres.");
        const who = room.view().participants.find((p) => p.id === participantId);
        const history = chats.get(room.code) ?? [];
        const message = {
          id: (history.at(-1)?.id ?? 0) + 1,
          participantId,
          displayName: who?.displayName ?? "Jogador",
          text: parsed.data.text,
          sentAt: wallNow(),
        };
        history.push(message);
        if (history.length > CHAT_HISTORY) history.shift();
        chats.set(room.code, history);
        io.to(`room:${room.code}`).emit("chat.message", message);
        return { ok: true };
      }),
    );

    /** Questionário de playtest: fora do estado do jogo, uma resposta por pessoa e partida (reenviar substitui). */
    const myFeedback = async (room: Room, participantId: string) =>
      (await repo.readFeedback()).find((f) => f.roomCode === room.code && f.matchId === room.match?.matchId && f.participantId === participantId) ?? null;

    socket.on(
      "feedback.submit",
      handle(async (payload, session) => {
        const { room, participantId } = need(session);
        const m = room.match;
        if (!m) throw new RoomError("MATCH_NOT_ACTIVE", "A partida ainda não começou.");
        const parsed = FeedbackSubmitSchema.safeParse(payload);
        if (!parsed.success) throw new RoomError("INVALID_PAYLOAD", "Respostas inválidas.");
        const me = room.record.participants.find((p) => p.id === participantId);
        if (!me || me.bot) throw new RoomError("FORBIDDEN", "Só jogadores respondem o questionário.");
        await repo.saveFeedback({
          roomCode: room.code,
          matchId: m.matchId,
          participantId,
          displayName: me.displayName,
          office: officeOf(m.world, participantId),
          gameMonth: Math.round((m.clock.gameTimeMs / GAME_MONTH_MS) * 10) / 10,
          answers: parsed.data.answers,
          comment: parsed.data.comment,
          submittedAt: wallNow(),
        });
        metrics.inc("feedback_submitted");
        logger.log("info", "feedback.submitted", { room: roomRef(room.code), participant: participantId });
        return { ok: true };
      }),
    );

    socket.on(
      "feedback.get",
      handle(async (_payload, session) => {
        const { room, participantId } = need(session);
        const f = await myFeedback(room, participantId);
        return { ok: true, feedback: f ? { answers: f.answers, comment: f.comment } : null };
      }),
    );

    socket.on(
      "game.resync",
      handle(async (_payload, session) => {
        const { room, participantId } = need(session);
        if (!room.match) throw new RoomError("MATCH_NOT_ACTIVE", "A partida ainda não começou.");
        const snapshot = projectSnapshot(room.match, participantId);
        socket.emit("game.snapshot", snapshot);
        return { ok: true };
      }),
    );

    socket.on("disconnect", () => {
      const session = sessions.get(socket);
      if (!session) return;
      sessions.delete(socket);
      const byParticipant = sockets.get(session.room.code);
      // Só marca desconexão se este ainda era o socket ativo do participante.
      if (byParticipant?.get(session.participantId) === socket) {
        byParticipant.delete(session.participantId);
        void session.room.setConnected(session.participantId, false);
      }
    });
  });

  let loop: ReturnType<typeof setInterval> | undefined;
  let sweepLoop: ReturnType<typeof setInterval> | undefined;

  metrics.gauge("rooms", () => rooms.size);
  metrics.gauge("sockets", () => [...sockets.values()].reduce((n, m) => n + m.size, 0));

  return {
    io,
    httpServer,
    rooms,
    /** Recarrega salas salvas; partidas ativas voltam pausadas. */
    async restore() {
      for (const record of await repo.loadAll()) {
        rooms.set(record.code, await Room.restore(record, deps()));
      }
      logger.log("info", "rooms.restored", { rooms: rooms.size });
    },
    metrics,
    /** Remove salas abandonadas: lobby sem ninguém por muito tempo e partidas encerradas antigas. */
    async sweep(): Promise<number> {
      const now = wallNow();
      let removed = 0;
      for (const [code, room] of [...rooms]) {
        const anyone = roomSockets(room).size > 0;
        const idleMs = now - room.lastActivityAt;
        const limit = room.record.status === "LOBBY" ? lobbyTtlMs : room.record.status === "ENDED" ? endedTtlMs : Infinity;
        if (anyone || idleMs < limit) continue;
        await room.idle();
        await repo.remove(code);
        rooms.delete(code);
        sockets.delete(code);
        chats.delete(code);
        removed++;
        metrics.inc("rooms_swept");
        logger.log("info", "room.swept", { room: roomRef(code), status: room.record.status });
      }
      return removed;
    },
    /** Desligamento limpo: para o loop, leva o relógio até agora, grava tudo e fecha. */
    async shutdown(): Promise<void> {
      if (loop) clearInterval(loop);
      if (sweepLoop) clearInterval(sweepLoop);
      loop = undefined;
      sweepLoop = undefined;
      for (const room of rooms.values()) await room.flush();
      logger.log("info", "server.shutdown", { rooms: rooms.size });
      await io.close();
      await repo.close?.();
    },
    async listen(port = 0): Promise<number> {
      await new Promise<void>((resolve) => httpServer.listen(port, resolve));
      if (tickIntervalMs > 0) {
        loop = setInterval(() => {
          for (const room of rooms.values()) {
            if (room.match?.status === "ACTIVE") void room.tick();
          }
        }, tickIntervalMs);
      }
      sweepLoop = setInterval(() => void this.sweep(), 60_000);
      sweepLoop.unref?.();
      return (httpServer.address() as AddressInfo).port;
    },
    async close() {
      if (loop) clearInterval(loop);
      if (sweepLoop) clearInterval(sweepLoop);
      await Promise.all([...rooms.values()].map((r) => r.idle()));
      await io.close();
    },
  };
}

export type GameServer = ReturnType<typeof createGameServer>;
