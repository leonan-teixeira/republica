import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { CommandResult, ErrorCode, GameEvent } from "@republica/contracts";
import {
  appendEvents,
  applyAgents,
  pauseClock,
  processCommand,
  setConnected as engineSetConnected,
  startMatch,
  tick,
  upgradeWorld,
  type CommandRegistry,
  type MatchState,
  type ScheduledRegistry,
} from "@republica/engine";
import type { MatchConfig } from "@republica/config";
import { Metrics, roomRef, silentLogger, type Logger } from "./observability";
import { FencedOutError } from "./postgres";
import type { LobbyParty, RoomRecord, RoomRepository } from "./repository";

export class RoomError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface RoomListener {
  onEvents(room: Room, events: GameEvent[]): void;
  onClock(room: Room): void;
  onRoom(room: Room): void;
}

export interface RoomDeps {
  repo: RoomRepository;
  /** Relógio monotônico em ms (nunca Date.now: não pode andar para trás). */
  monotonicNow: () => number;
  /** Relógio de parede, só para validade de tokens. */
  wallNow: () => number;
  registry: CommandRegistry;
  scheduled: ScheduledRegistry;
  listener: RoomListener;
  tokenTtlMs: number;
  logger?: Logger;
  metrics?: Metrics;
}

export interface RoomView {
  code: string;
  status: RoomRecord["status"];
  ownerParticipantId: string;
  minHumans: number;
  maxHumans: number;
  participants: { id: string; displayName: string; connected: boolean; bot: boolean; partyId: string | null }[];
  parties: LobbyParty[];
}

const MAX_PARTIES = 6;
/** Siglas fictícias para partidos fundados por bots (nenhuma de partido real). */
const BOT_PARTY_SIGLAS = { governing: ["ELO", "PONTE", "UNIR"], opposition: ["RUMO", "VOZ", "ALERTA"] } as const;

const BOT_NAMES = ["Bruno", "Carla", "Davi", "Elisa", "Fábio", "Gabi"];

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRoomCode(): string {
  return Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CHECKPOINT_EVERY_TICKS = 20;

/**
 * Uma sala = uma autoridade de execução. Toda mutação passa pela fila serial
 * (`run`): comandos, ticks e mudanças de conexão nunca se intercalam.
 */
export class Room {
  private readonly connected = new Set<string>();
  private lastTickAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private ticksSincePersist = 0;
  /** Há mudanças em memória que ainda não chegaram ao banco: o próximo passo tenta de novo. */
  private dirty = false;
  /** Outro processo assumiu a sala: este processo para de simulá-la. */
  private fenced = false;
  private readonly log: Logger;
  readonly metrics: Metrics;
  /** Última atividade, em relógio de parede, para limpar salas abandonadas. */
  lastActivityAt: number;

  private constructor(
    readonly record: RoomRecord,
    private readonly deps: RoomDeps,
  ) {
    this.log = deps.logger ?? silentLogger;
    this.metrics = deps.metrics ?? new Metrics();
    this.lastActivityAt = deps.wallNow();
  }

  static async create(
    code: string,
    config: MatchConfig,
    ownerName: string,
    deps: RoomDeps,
  ): Promise<{ room: Room; participantId: string; reconnectToken: string }> {
    const room = new Room(
      { code, ownerParticipantId: "", status: "LOBBY", config, participants: [], match: null },
      deps,
    );
    const joined = await room.join(ownerName);
    room.record.ownerParticipantId = joined.participantId;
    await deps.repo.save(room.record);
    return { room, ...joined };
  }

  /** Recupera após queda: retoma pausado, sem simular o período offline. */
  static async restore(record: RoomRecord, deps: RoomDeps): Promise<Room> {
    const room = new Room(record, deps);
    // Estado salvo por uma versão anterior: completa cargos novos com agentes do governo.
    if (record.match) record.match = { ...record.match, world: upgradeWorld(record.match.world) };
    const m = record.match;
    if (m && m.status === "ACTIVE") {
      let next: MatchState = { ...m, connectedHumans: [], pauseVotes: {}, clock: pauseClock(m.clock) };
      if (!m.clock.paused) {
        next = appendEvents(next, [
          { type: "clock.paused", visibility: "PUBLIC", payload: { reason: "SERVER_RESTART" } },
        ]);
      }
      record.match = next;
      await deps.repo.save(record);
    }
    return room;
  }

  get code(): string {
    return this.record.code;
  }

  get match(): MatchState | null {
    return this.record.match;
  }

  isConnected(participantId: string): boolean {
    return this.connected.has(participantId);
  }

  view(): RoomView {
    return {
      code: this.record.code,
      status: this.record.status,
      ownerParticipantId: this.record.ownerParticipantId,
      minHumans: this.record.config.minHumans,
      maxHumans: this.record.config.maxHumans,
      participants: this.record.participants.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        connected: this.connected.has(p.id),
        bot: p.bot === true,
        partyId: p.partyId ?? null,
      })),
      parties: this.record.parties ?? [],
    };
  }

  // ---------------------------------------------------------------- partidos (lobby)

  private requireLobbyMember(actorId: string) {
    if (this.record.status !== "LOBBY") throw new RoomError("FORBIDDEN", "Partidos só se formam no lobby, antes de a partida começar.");
    const me = this.record.participants.find((p) => p.id === actorId);
    if (!me) throw new RoomError("FORBIDDEN", "Você não está nesta sala.");
    return me;
  }

  /** Partido sem membros some do lobby. */
  private dropEmptyParties(): void {
    const used = new Set(this.record.participants.map((p) => p.partyId).filter(Boolean));
    this.record.parties = (this.record.parties ?? []).filter((p) => used.has(p.id));
  }

  /**
   * Ao iniciar: bots sem partido não podem cair todos no mesmo. Se faltar um lado (base ou oposição),
   * os bots fundam um partido fictício desse lado; depois cada bot entra no partido com menos membros
   * (desempate: o lado com menos gente, depois o mais antigo).
   */
  private seatBotsInParties(): void {
    const bots = this.record.participants.filter((p) => p.bot && !p.partyId);
    if (bots.length === 0) return;
    const parties = (this.record.parties ??= []);
    const used = new Set(parties.map((p) => p.sigla));
    const fresh = (opposition: boolean) => {
      const sigla = (opposition ? BOT_PARTY_SIGLAS.opposition : BOT_PARTY_SIGLAS.governing).find((s) => !used.has(s));
      if (!sigla || parties.length >= MAX_PARTIES) return;
      used.add(sigla);
      parties.push({ id: randomUUID(), sigla, opposition });
    };
    if (!parties.some((p) => !p.opposition)) fresh(false);
    if (!parties.some((p) => p.opposition)) fresh(true);
    if (parties.length === 0) return;
    const members = (id: string) => this.record.participants.filter((p) => p.partyId === id).length;
    const side = (opposition: boolean) =>
      this.record.participants.filter((p) => parties.find((x) => x.id === p.partyId)?.opposition === opposition).length;
    for (const bot of bots) {
      const target = [...parties].sort((a, b) => members(a.id) - members(b.id) || side(a.opposition) - side(b.opposition))[0]!;
      bot.partyId = target.id;
    }
  }

  /** Cria um partido (sigla única na sala) e entra nele. */
  createParty(actorId: string, sigla: string, opposition: boolean): Promise<string> {
    return this.run(async () => {
      const me = this.requireLobbyMember(actorId);
      const parties = (this.record.parties ??= []);
      if (parties.some((p) => p.sigla === sigla)) throw new RoomError("FORBIDDEN", `Já existe o partido ${sigla} nesta sala. Entre nele ou escolha outra sigla.`);
      if (parties.length >= MAX_PARTIES) throw new RoomError("FORBIDDEN", `A sala já tem ${MAX_PARTIES} partidos.`);
      const id = randomUUID();
      parties.push({ id, sigla, opposition });
      me.partyId = id;
      this.dropEmptyParties();
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
      return id;
    });
  }

  /** Entra num partido já criado (sai do anterior). */
  joinParty(actorId: string, partyId: string): Promise<void> {
    return this.run(async () => {
      const me = this.requireLobbyMember(actorId);
      if (!(this.record.parties ?? []).some((p) => p.id === partyId)) throw new RoomError("FORBIDDEN", "Partido não encontrado.");
      me.partyId = partyId;
      this.dropEmptyParties();
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
    });
  }

  leaveParty(actorId: string): Promise<void> {
    return this.run(async () => {
      const me = this.requireLobbyMember(actorId);
      me.partyId = null;
      this.dropEmptyParties();
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
    });
  }

  private run<T>(fn: () => T | Promise<T>): Promise<T> {
    this.lastActivityAt = this.deps.wallNow();
    const result = this.queue.then(fn);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Resolve o token de reconexão para um participante (não usa a fila: só leitura). */
  authenticate(token: string): string | null {
    const wanted = Buffer.from(sha256(token), "hex");
    const now = this.deps.wallNow();
    for (const p of this.record.participants) {
      const have = Buffer.from(p.tokenHash, "hex");
      if (have.length === wanted.length && timingSafeEqual(have, wanted) && p.tokenExpiresAt > now) return p.id;
    }
    return null;
  }

  join(displayName: string): Promise<{ participantId: string; reconnectToken: string }> {
    return this.run(async () => {
      if (this.record.status !== "LOBBY") throw new RoomError("FORBIDDEN", "A partida já começou.");
      if (this.record.participants.length >= this.record.config.maxHumans) {
        throw new RoomError("FORBIDDEN", "A sala está cheia.");
      }
      const participantId = randomUUID();
      const reconnectToken = randomBytes(32).toString("base64url");
      this.record.participants.push({
        id: participantId,
        displayName,
        tokenHash: sha256(reconnectToken),
        tokenExpiresAt: this.deps.wallNow() + this.deps.tokenTtlMs,
      });
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
      return { participantId, reconnectToken };
    });
  }

  /** O anfitrião preenche uma vaga do lobby com um bot (jogado pelo agente virtual). */
  addBot(actorId: string): Promise<string> {
    return this.run(async () => {
      this.requireOwnerInLobby(actorId);
      const ps = this.record.participants;
      if (ps.length >= this.record.config.maxHumans) throw new RoomError("FORBIDDEN", "A sala está cheia.");
      const used = new Set(ps.map((p) => p.displayName));
      const name = `${BOT_NAMES.find((n) => !used.has(`${n} (bot)`)) ?? `Bot ${ps.length}`} (bot)`;
      const id = randomUUID();
      // Hash de um segredo descartado: nenhum token consegue entrar por esta vaga.
      ps.push({ id, displayName: name, tokenHash: sha256(randomBytes(32).toString("base64url")), tokenExpiresAt: 0, bot: true });
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
      return id;
    });
  }

  /** O anfitrião tira um bot do lobby. */
  removeBot(actorId: string, botId: string): Promise<void> {
    return this.run(async () => {
      this.requireOwnerInLobby(actorId);
      const i = this.record.participants.findIndex((p) => p.id === botId && p.bot === true);
      if (i < 0) throw new RoomError("FORBIDDEN", "Bot não encontrado.");
      this.record.participants.splice(i, 1);
      this.dropEmptyParties();
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
    });
  }

  private requireOwnerInLobby(actorId: string): void {
    if (actorId !== this.record.ownerParticipantId) throw new RoomError("FORBIDDEN", "Só quem criou a sala pode mexer nos bots.");
    if (this.record.status !== "LOBBY") throw new RoomError("FORBIDDEN", "A partida já começou.");
  }

  start(actorId: string): Promise<void> {
    return this.run(async () => {
      if (actorId !== this.record.ownerParticipantId) {
        throw new RoomError("FORBIDDEN", "Só quem criou a sala pode iniciar a partida.");
      }
      if (this.record.status !== "LOBBY") throw new RoomError("INVALID_TRANSITION", "A partida já começou.");
      const ids = this.record.participants.map((p) => p.id);
      const { minHumans } = this.record.config;
      if (ids.length < minHumans) {
        throw new RoomError("INVALID_TRANSITION", `São necessários ao menos ${minHumans} jogadores.`);
      }
      this.seatBotsInParties();
      const parties = this.record.parties ?? [];
      const { state } = startMatch({
        matchId: randomUUID(),
        seed: randomInt(2 ** 31),
        participantIds: ids,
        botIds: this.record.participants.filter((p) => p.bot).map((p) => p.id),
        config: this.record.config,
        parties: parties.map((party) => ({ ...party, memberIds: this.record.participants.filter((p) => p.partyId === party.id).map((p) => p.id) })),
      });
      this.record.match = { ...state, connectedHumans: ids.filter((id) => this.connected.has(id)) };
      this.record.status = "ACTIVE";
      this.lastTickAt = this.deps.monotonicNow();
      await this.deps.repo.save(this.record);
      this.deps.listener.onRoom(this);
      this.deps.listener.onEvents(this, [...this.record.match.events]);
      this.deps.listener.onClock(this);
    });
  }

  /** Há outro processo simulando esta sala. */
  get isFenced(): boolean {
    return this.fenced;
  }

  /**
   * Grava o estado e mede a duração. Falha de banco vira erro do servidor para o cliente tentar de novo;
   * perder a ficha de exclusividade (fencing) para a simulação desta sala neste processo.
   */
  private async persist(): Promise<void> {
    if (this.fenced) throw new RoomError("SERVER_UNAVAILABLE", "Esta sala está sendo executada por outro servidor.");
    const t0 = performance.now();
    try {
      await this.deps.repo.save(this.record);
      this.dirty = false;
    } catch (e) {
      this.dirty = true;
      if (e instanceof FencedOutError) {
        this.fenced = true;
        this.metrics.inc("persist_fenced");
        this.log.log("error", "room.fenced_out", { room: roomRef(this.code) });
      } else {
        this.metrics.inc("persist_failures");
        this.log.log("error", "persist.failed", { room: roomRef(this.code), error: e instanceof Error ? e.name : "unknown" });
      }
      throw new RoomError("SERVER_UNAVAILABLE", "O servidor não conseguiu salvar. Tente novamente em instantes.");
    } finally {
      this.metrics.time("persist_ms", performance.now() - t0);
    }
  }

  /** Registra em log e em métricas os fatos operacionais, só com identificadores. */
  private observe(events: readonly GameEvent[]): void {
    for (const e of events) {
      if (e.type === "agent.took_over" || e.type === "agent.released") {
        this.metrics.inc(e.type === "agent.took_over" ? "agent_takeovers" : "agent_releases");
        this.log.log("info", e.type, { room: roomRef(this.code), participant: (e.payload as { participantId?: string })?.participantId ?? null });
      }
      if (e.type === "match.ended") {
        this.log.log("info", "match.ended", { room: roomRef(this.code), reason: (e.payload as { reason?: string })?.reason ?? null });
      }
    }
  }

  /** Para o desligamento: leva o relógio até agora e grava. */
  flush(): Promise<void> {
    return this.run(async () => {
      if (this.fenced) return;
      const events = this.advance();
      await this.persist();
      if (events.length > 0) this.deps.listener.onEvents(this, events);
    });
  }

  /** Avança relógio e eventos vencidos. Chamar sempre dentro da fila. */
  private statusChanged = false;

  /** Avisa os clientes se a sala mudou de estado durante este passo. */
  private announceStatus(): void {
    if (!this.statusChanged) return;
    this.statusChanged = false;
    this.deps.listener.onRoom(this);
  }

  private advance(): GameEvent[] {
    const m = this.record.match;
    if (!m || m.status !== "ACTIVE") return [];
    const now = this.deps.monotonicNow();
    const delta = Math.max(0, now - this.lastTickAt);
    this.lastTickAt = now;
    // Agentes virtuais agem pelo mesmo pipeline de comandos, logo depois de o tempo andar.
    return this.commit(applyAgents(tick(m, delta, this.deps.scheduled), this.deps.registry));
  }

  /** Grava o novo estado e devolve os eventos acrescentados. */
  private commit(next: MatchState): GameEvent[] {
    const prev = this.record.match;
    const from = prev ? prev.nextEventSequence - 1 : 0;
    this.record.match = next;
    // Partida encerrada (votação da sala ou colapso): a sala passa a ENDED e todos recebem o novo estado.
    if (next.status === "ENDED" && this.record.status === "ACTIVE") {
      this.record.status = "ENDED";
      this.statusChanged = true;
    }
    return next.events.slice(from);
  }

  /** Passo do loop da sala. O intervalo só acorda o loop; não define o tempo. */
  tick(): Promise<void> {
    return this.run(async () => {
      if (this.fenced) return;
      const events = this.advance();
      this.ticksSincePersist++;
      if (events.length > 0 || this.dirty || this.ticksSincePersist >= CHECKPOINT_EVERY_TICKS) {
        this.ticksSincePersist = 0;
        try {
          await this.persist();
        } catch {
          // O tempo passou e fica em memória; o próximo passo tenta gravar de novo.
        }
      }
      this.observe(events);
      if (events.length > 0) this.deps.listener.onEvents(this, events);
      this.deps.listener.onClock(this);
      this.announceStatus();
    });
  }

  command(actorId: string, raw: unknown): Promise<CommandResult> {
    return this.run(async () => {
      const t0 = performance.now();
      const m = this.record.match;
      if (!m) {
        return {
          commandId: typeof (raw as { commandId?: unknown })?.commandId === "string" ? (raw as { commandId: string }).commandId : "",
          accepted: false,
          stateVersion: 0,
          error: { code: "MATCH_NOT_ACTIVE", message: "A partida ainda não começou." },
        } satisfies CommandResult;
      }
      if (this.fenced) throw new RoomError("SERVER_UNAVAILABLE", "Esta sala está sendo executada por outro servidor.");
      const before = this.advance();
      const checkpoint = this.record.match as MatchState;
      const previousStatus = this.record.status;
      const { state, result } = processCommand(checkpoint, actorId, raw, this.deps.registry);
      const added = this.commit(state);
      try {
        // Persistir antes de confirmar ao cliente.
        await this.persist();
      } catch (e) {
        // Nada foi confirmado: volta ao estado anterior ao comando, recibo incluído, para o reenvio valer.
        this.record.match = checkpoint;
        this.record.status = previousStatus;
        this.statusChanged = false;
        if (before.length > 0) this.deps.listener.onEvents(this, before);
        throw e;
      }
      const events = [...before, ...added];
      this.metrics.inc("commands_total");
      if (!result.accepted) this.metrics.inc(`commands_rejected_${result.error?.code ?? "UNKNOWN"}`);
      this.metrics.time("command_ms", performance.now() - t0);
      this.observe(events);
      if (events.length > 0) this.deps.listener.onEvents(this, events);
      this.deps.listener.onClock(this);
      this.announceStatus();
      return result;
    });
  }

  setConnected(participantId: string, isConnected: boolean): Promise<void> {
    return this.run(async () => {
      if (isConnected === this.connected.has(participantId)) return;
      const known = this.record.participants.some((p) => p.id === participantId);
      if (!known) return;
      if (isConnected) this.connected.add(participantId);
      else this.connected.delete(participantId);
      this.metrics.inc(isConnected ? "connections" : "disconnections");

      let events: GameEvent[] = [];
      if (this.record.match && this.record.match.status === "ACTIVE" && !this.fenced) {
        const before = this.advance();
        const current = this.record.match as MatchState;
        events = [...before, ...this.commit(engineSetConnected(current, participantId, isConnected))];
        try {
          await this.persist();
        } catch {
          // Conexão não depende do banco: a sala segue e tenta gravar no próximo passo.
        }
      }
      this.observe(events);
      if (events.length > 0) this.deps.listener.onEvents(this, events);
      this.deps.listener.onRoom(this);
      this.deps.listener.onClock(this);
    });
  }

  /** Aguarda tudo que já está na fila (útil em testes e no desligamento). */
  idle(): Promise<void> {
    return this.run(() => undefined);
  }
}
