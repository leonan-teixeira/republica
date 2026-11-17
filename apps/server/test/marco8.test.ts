import { afterEach, describe, expect, it } from "vitest";
import { AGENTS, GAME_MONTH_MS } from "@republica/config";
import { exportBackup, importBackup, parseBackup } from "../src/backup";
import { consoleLogger, Metrics, roomRef, sanitize, type LogFields, type LogLevel, type Logger } from "../src/observability";
import { PostgresRoomRepository } from "../src/postgres";
import { InMemoryRoomRepository, type FeedbackRecord, type RoomRecord, type RoomRepository } from "../src/repository";
import type { GameServer } from "../src/server";
import { cmdId, connect, fakeClock, lobby, startServer, type TestClient } from "./helpers";
import { newPool } from "./pgmem";

const servers: GameServer[] = [];
const clients: TestClient[] = [];

async function boot(options = {}) {
  const s = await startServer(options);
  servers.push(s.server);
  return s;
}
async function game(n: number, options = {}) {
  const s = await boot(options);
  const l = await lobby(s.url, n);
  clients.push(...l.clients);
  return { ...s, ...l, room: s.server.rooms.get(l.code)! };
}
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const s of servers.splice(0)) await s.close();
});

const cmd = (room: any, type: string, payload: unknown = {}, commandId = cmdId()) => ({ commandId, matchId: room.match!.matchId, type, payload });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Repositório que falha sob comando, para provar o que acontece quando o banco cai. */
class FlakyRepo implements RoomRepository {
  failing = false;
  readonly inner = new InMemoryRoomRepository();
  async save(room: RoomRecord) {
    if (this.failing) throw new Error("banco indisponível");
    await this.inner.save(room);
  }
  loadAll() {
    return this.inner.loadAll();
  }
  readAll() {
    return this.inner.readAll();
  }
  remove(code: string) {
    return this.inner.remove(code);
  }
  saveFeedback(f: FeedbackRecord) {
    return this.inner.saveFeedback(f);
  }
  readFeedback() {
    return this.inner.readFeedback();
  }
}

describe("logs e métricas sem segredos", () => {
  it("sanitize remove segredos, sementes, textos e conteúdo de jogo, e corta textos longos", () => {
    const out = sanitize({
      room: "abc",
      reconnectToken: "segredo",
      seed: 42,
      chatText: "oi",
      payload: "x",
      cardTitle: "c",
      authorization: "Bearer x",
      ms: 12,
      note: "y".repeat(300),
    });
    expect(Object.keys(out).sort()).toEqual(["ms", "note", "room"]);
    expect(String(out["note"]).length).toBeLessThan(130);
  });

  it("consoleLogger escreve uma linha JSON por evento, avisos em stderr, e respeita o nível", () => {
    const out: string[] = [];
    const err: string[] = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (l: string) => void out.push(l);
    console.error = (l: string) => void err.push(l);
    try {
      const log = consoleLogger("info", () => 0);
      log.log("debug", "ignorado");
      log.log("info", "ola", { n: 1, token: "segredo" });
      log.log("error", "falha", { code: "X" });
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({ t: "1970-01-01T00:00:00.000Z", level: "info", event: "ola", n: 1 });
    expect(err).toHaveLength(1);
    expect(JSON.parse(err[0]!)).toMatchObject({ level: "error", event: "falha", code: "X" });
  });

  it("uma partida inteira não vaza token, texto do chat nem código da sala nos logs", async () => {
    const lines: string[] = [];
    const logger: Logger = {
      log: (level: LogLevel, event: string, fields?: LogFields) => void lines.push(JSON.stringify({ level, event, ...sanitize(fields) })),
    };
    const clock = fakeClock();
    const { clients: cs, sessions, code, room } = await game(4, { monotonicNow: clock.now, logger });
    await cs[0]!.emit("chat.send", { text: "mensagem muito privada do jogador" });
    await cs[0]!.emit("game.command", cmd(room, "pause.vote", { pause: true }));
    clock.advance(3 * 120_000);
    await room.tick();
    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(3);
    expect(all).toContain("room.created");
    expect(all).toContain("match.started");
    expect(all).not.toContain(sessions[0]!.reconnectToken);
    expect(all).not.toContain("mensagem muito privada");
    expect(all).not.toContain(code);
    expect(all).toContain(roomRef(code));
  });

  it("/health responde, /metrics traz só contagens e pode exigir token", async () => {
    const metrics = new Metrics();
    const { url, server } = await boot({ metrics, metricsToken: "t0k3n" });
    const l = await lobby(url, 4);
    clients.push(...l.clients);
    await l.clients[0]!.emit("game.command", cmd(server.rooms.get(l.code), "pause.vote", { pause: true }));

    const health = await (await fetch(`${url}/health`)).json();
    expect(health).toMatchObject({ ok: true, rooms: 1 });
    expect((await fetch(`${url}/metrics`)).status).toBe(401);
    const m: any = await (await fetch(`${url}/metrics`, { headers: { authorization: "Bearer t0k3n" } })).json();
    expect(m.counters).toMatchObject({ rooms_created: 1, matches_started: 1, commands_total: 1 });
    expect(m.timings.command_ms.count).toBe(1);
    expect(m.timings.persist_ms.count).toBeGreaterThan(0);
    expect(m.gauges).toMatchObject({ rooms: 1, sockets: 4 });
    expect(JSON.stringify(m)).not.toContain(l.code);
    expect((await fetch(`${url}/qualquer`)).status).toBe(404);
  });

  it("limite de mensagens é contado", async () => {
    const metrics = new Metrics();
    const { url } = await boot({ metrics, rateLimit: { capacity: 2, refillPerSecond: 0.001 } });
    const c = await connect(url);
    clients.push(c);
    for (let i = 0; i < 4; i++) await c.emit("game.command", {});
    expect(metrics.counter("rate_limited")).toBeGreaterThanOrEqual(2);
  });
});

describe("falha do banco: nada confirmado, nada perdido", () => {
  it("comando não confirmado volta ao estado anterior, e o reenvio com o mesmo id vale uma vez", async () => {
    const repo = new FlakyRepo();
    const clock = fakeClock();
    const { clients: cs, room } = await game(4, { repo, monotonicNow: clock.now });
    const before = room.match!.version;
    const c = cmd(room, "pause.vote", { pause: true }, "same-id-0001");

    repo.failing = true;
    const failed = await cs[0]!.emit("game.command", c);
    expect(failed.error.code).toBe("SERVER_UNAVAILABLE");
    expect(room.match!.version).toBe(before); // nada mudou
    expect(room.match!.receipts[`${room.record.participants[0]!.id}:same-id-0001`]).toBeUndefined(); // sem recibo: o reenvio vale
    expect(room.match!.pauseVotes).toEqual({});

    repo.failing = false;
    const ok = await cs[0]!.emit("game.command", c);
    expect(ok.accepted).toBe(true);
    const again = await cs[0]!.emit("game.command", c);
    expect(again.stateVersion).toBe(ok.stateVersion); // mesmo recibo, sem reaplicar
    expect(room.match!.version).toBe(ok.stateVersion);
  });

  it("o relógio continua e grava de novo quando o banco volta", async () => {
    const repo = new FlakyRepo();
    const clock = fakeClock();
    const { room } = await game(4, { repo, monotonicNow: clock.now });
    repo.failing = true;
    clock.advance(2 * 120_000);
    await room.tick(); // não derruba a sala
    expect(room.match!.clock.gameTimeMs).toBeGreaterThan(0);
    repo.failing = false;
    await room.tick();
    const [saved] = await repo.inner.readAll();
    expect(saved!.match!.clock.gameTimeMs).toBe(room.match!.clock.gameTimeMs);
  });
});

describe("PostgreSQL de ponta a ponta", () => {
  it("reinício recupera a última ação confirmada, pausado, sem avançar o país offline e sem duplicar", async () => {
    const { pool } = newPool();
    const repo1 = new PostgresRoomRepository(pool);
    await repo1.migrate();
    const clock = fakeClock();
    const first = await boot({ repo: repo1, monotonicNow: clock.now });
    const l = await lobby(first.url, 4);
    clients.push(...l.clients);
    const room1 = first.server.rooms.get(l.code)!;

    clock.advance(4 * 120_000);
    await room1.tick();
    const confirmed = cmd(room1, "pause.vote", { pause: false }, "confirmed-0001");
    const r1 = await l.clients[1]!.emit("game.command", confirmed);
    expect(r1.accepted).toBe(true);
    const timeAtCrash = room1.match!.clock.gameTimeMs;
    const eventsBefore = room1.match!.events.length;

    // "Queda": o processo some, sem desligamento limpo.
    await first.server.close();
    servers.splice(servers.indexOf(first.server), 1);

    clock.advance(10 * 120_000); // tempo real passa com o servidor fora do ar
    const second = await boot({ repo: new PostgresRoomRepository(pool), monotonicNow: clock.now });
    await second.server.restore();
    const room2 = second.server.rooms.get(l.code)!;
    expect(room2.match!.clock.gameTimeMs).toBe(timeAtCrash); // o país não andou offline
    expect(room2.match!.clock.paused).toBe(true);
    expect(room2.match!.events.length).toBe(eventsBefore + 1); // só o aviso de reinício

    // Reenvio da ação já confirmada devolve o mesmo recibo e não duplica nada.
    const c = await connect(second.url);
    clients.push(c);
    await c.emit("room.join", { code: l.code, reconnectToken: l.sessions[1]!.reconnectToken });
    const replay = await c.emit("game.command", confirmed);
    expect(replay.stateVersion).toBe(r1.stateVersion);
    const sequences = room2.match!.events.map((e) => e.sequence);
    expect(sequences).toEqual(Array.from({ length: sequences.length }, (_, i) => i + 1));
  });

  it("desligamento limpo grava o relógio até o último instante", async () => {
    const { pool } = newPool();
    const repo = new PostgresRoomRepository(pool);
    await repo.migrate();
    const clock = fakeClock();
    const s = await boot({ repo, monotonicNow: clock.now });
    const l = await lobby(s.url, 4);
    clients.push(...l.clients);
    const room = s.server.rooms.get(l.code)!;
    clock.advance(2.5 * 120_000);
    await s.server.shutdown();
    servers.splice(servers.indexOf(s.server), 1);
    const [saved] = await new PostgresRoomRepository(pool).readAll();
    expect(saved!.match!.clock.gameTimeMs).toBeGreaterThanOrEqual(Math.floor(2.5 * GAME_MONTH_MS) - 1);
    expect(saved!.match!.clock.gameTimeMs).toBe(room.match!.clock.gameTimeMs);
  });

  it("fencing: o processo antigo para de simular a sala quando outro assume", async () => {
    const { pool } = newPool();
    const repoA = new PostgresRoomRepository(pool);
    await repoA.migrate();
    const clock = fakeClock();
    const a = await boot({ repo: repoA, monotonicNow: clock.now });
    const l = await lobby(a.url, 4);
    clients.push(...l.clients);
    const roomA = a.server.rooms.get(l.code)!;

    const b = await boot({ repo: new PostgresRoomRepository(pool), monotonicNow: clock.now });
    await b.server.restore(); // assume as salas

    const r = await l.clients[0]!.emit("game.command", cmd(roomA, "pause.vote", { pause: true }));
    expect(r.error.code).toBe("SERVER_UNAVAILABLE");
    expect(roomA.isFenced).toBe(true);
    const t0 = roomA.match!.clock.gameTimeMs;
    clock.advance(5 * 120_000);
    await roomA.tick();
    expect(roomA.match!.clock.gameTimeMs).toBe(t0); // não simula mais
    expect(a.server.metrics.counter("persist_fenced")).toBeGreaterThan(0);
  });
});

describe("agentes virtuais pela rede", () => {
  it("assumem o cargo de quem some por mais de 60 s com o jogo andando e devolvem na volta", async () => {
    const clock = fakeClock();
    const { clients: cs, sessions, code, url, room } = await game(6, { monotonicNow: clock.now });
    const pid = sessions[2]!.participantId;
    cs[2]!.close();
    await sleep(100);
    expect(room.match!.clock.paused).toBe(false); // os outros continuam conectados

    clock.advance((AGENTS.takeoverAfterRealSeconds - 5) * 1000);
    await room.tick();
    expect(room.match!.agents[pid]).toBeUndefined();

    clock.advance(10_000);
    await room.tick();
    expect(room.match!.agents[pid]).toBe(true);
    await sleep(100);
    for (const i of [0, 1, 3]) {
      const flat = (cs[i]!.received["game.update"] ?? []).flatMap((m) => m.events);
      expect(flat.some((e: any) => e.type === "agent.took_over" && e.payload.participantId === pid)).toBe(true);
    }

    const back = await connect(url);
    clients.push(back);
    await back.emit("room.join", { code, reconnectToken: sessions[2]!.reconnectToken });
    expect(room.match!.agents[pid]).toBeUndefined();
    await sleep(100);
    const flat = (cs[0]!.received["game.update"] ?? []).flatMap((m) => m.events);
    expect(flat.some((e: any) => e.type === "agent.released")).toBe(true);
    expect(room.metrics.counter("agent_takeovers")).toBe(1);
  });
});

describe("autorização", () => {
  it("participante de uma sala não age em outra, nem usa carta de outro gabinete", async () => {
    const clock = fakeClock();
    const s = await boot({ monotonicNow: clock.now });
    const l1 = await lobby(s.url, 4);
    const l2 = await lobby(s.url, 4);
    clients.push(...l1.clients, ...l2.clients);
    const room1 = s.server.rooms.get(l1.code)!;
    const room2 = s.server.rooms.get(l2.code)!;

    // Comando com o identificador da partida da outra sala.
    const cross = await l1.clients[0]!.emit("game.command", cmd(room2, "pause.vote", { pause: true }));
    expect(cross.accepted).toBe(false);
    expect(cross.error.code).toBe("FORBIDDEN");
    expect(room2.match!.pauseVotes).toEqual({});

    // Carta que não é do gabinete do jogador: quem não é o destinatário não pode responder.
    const card = Object.values<any>(room1.match!.world.cards)[0]!;
    const intruderIdx = l1.sessions.findIndex((x) => x.participantId !== card.recipientParticipantId);
    const r = await l1.clients[intruderIdx]!.emit("game.command", cmd(room1, "card.respond", { cardId: card.id, optionId: "build" }));
    expect(r.accepted).toBe(false);
    expect(r.error.code).toBe("FORBIDDEN");
    expect(room1.match!.world.cards[card.id]!.status).toBe("PENDING");
    expect(Object.keys(room1.match!.world.projects)).toHaveLength(0);
  });

  it("token de reconexão de outra sala não autentica", async () => {
    const s = await boot();
    const l1 = await lobby(s.url, 4, false);
    const l2 = await lobby(s.url, 4, false);
    clients.push(...l1.clients, ...l2.clients);
    const c = await connect(s.url);
    clients.push(c);
    const r = await c.emit("room.join", { code: l2.code, reconnectToken: l1.sessions[0]!.reconnectToken });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("UNAUTHENTICATED");
  });

  it("token expirado não autentica", async () => {
    let wall = 1_000;
    const s = await boot({ wallNow: () => wall, tokenTtlMs: 1000 });
    const l = await lobby(s.url, 4, false);
    clients.push(...l.clients);
    wall += 5_000;
    const c = await connect(s.url);
    clients.push(c);
    const r = await c.emit("room.join", { code: l.code, reconnectToken: l.sessions[1]!.reconnectToken });
    expect(r.error.code).toBe("UNAUTHENTICATED");
  });
});

describe("limpeza de salas abandonadas", () => {
  it("remove lobby parado e partida encerrada antiga, nunca sala com gente conectada", async () => {
    let wall = 1_000_000;
    const repo = new InMemoryRoomRepository();
    const s = await boot({ repo, wallNow: () => wall, lobbyTtlMs: 60_000, endedTtlMs: 120_000 });
    const abandoned = await lobby(s.url, 4, false);
    abandoned.clients.forEach((c) => c.close());
    const active = await lobby(s.url, 4, false);
    clients.push(...active.clients);
    await sleep(100);

    wall += 30_000;
    expect(await s.server.sweep()).toBe(0); // ainda dentro do prazo
    wall += 60_000;
    expect(await s.server.sweep()).toBe(1); // só o lobby abandonado
    expect(s.server.rooms.has(abandoned.code)).toBe(false);
    expect(s.server.rooms.has(active.code)).toBe(true);
    expect((await repo.readAll()).map((r) => r.code)).toEqual([active.code]);

    // Partida encerrada e sem ninguém: some depois do prazo longo.
    const ended = s.server.rooms.get(active.code)!;
    ended.record.status = "ENDED";
    active.clients.forEach((c) => c.close());
    await sleep(100);
    wall += 200_000;
    expect(await s.server.sweep()).toBe(1);
  });
});

describe("backup", () => {
  it("exporta de PostgreSQL e restaura em outro banco, idêntico, sem sobrescrever", async () => {
    const { pool } = newPool();
    const repo = new PostgresRoomRepository(pool);
    await repo.migrate();
    const clock = fakeClock();
    const s = await boot({ repo, monotonicNow: clock.now });
    const l = await lobby(s.url, 4);
    clients.push(...l.clients);
    clock.advance(3 * 120_000);
    await s.server.rooms.get(l.code)!.tick();
    await l.clients[0]!.emit("game.command", cmd(s.server.rooms.get(l.code), "pause.vote", { pause: true }));

    const backup = await exportBackup(repo, () => new Date("2026-01-01T00:00:00Z"));
    expect(backup).toMatchObject({ format: "republica-backup", version: 1, exportedAt: "2026-01-01T00:00:00.000Z" });
    const text = JSON.stringify(backup);

    const target = new InMemoryRoomRepository();
    expect(await importBackup(target, parseBackup(text))).toBe(1);
    expect(JSON.parse(JSON.stringify(await target.readAll()))).toEqual(JSON.parse(JSON.stringify(await repo.readAll())));
    await expect(importBackup(target, parseBackup(text))).rejects.toThrow("já existem");
  });

  it("recusa arquivos que não são backup ou estão inconsistentes", () => {
    expect(() => parseBackup("não é json")).toThrow("JSON");
    expect(() => parseBackup(JSON.stringify({ format: "outro", version: 1, rooms: [] }))).toThrow("não é um backup");
    const bad = { format: "republica-backup", version: 1, exportedAt: "x", rooms: [{ code: "A", participants: [], match: { nextEventSequence: 9, events: [] } }] };
    expect(() => parseBackup(JSON.stringify(bad))).toThrow("inconsistente");
  });
});
