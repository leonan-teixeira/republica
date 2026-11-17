import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { GOVERNOR_OFFICES } from "@republica/contracts";
import { InMemoryRoomRepository } from "../src/repository";
import { cmdId, connect, fakeClock, lobby, startServer, type TestClient } from "./helpers";
import type { GameServer } from "../src/server";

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

describe("bots no lobby", () => {
  it("o anfitrião completa a sala com bots, que viram agentes ao iniciar", async () => {
    const { url, server } = await boot();
    const host = await connect(url);
    clients.push(host);
    const created = await host.emit("room.create", { displayName: "Anfitriã" });
    for (let i = 0; i < 3; i++) expect((await host.emit("room.addBot")).ok).toBe(true);
    const room = server.rooms.get(created.code)!;
    const view = room.view();
    expect(view.participants.filter((p) => p.bot).map((p) => p.displayName)).toEqual(["Bruno (bot)", "Carla (bot)", "Davi (bot)"]);

    // Ninguém entra pela vaga de um bot.
    expect(room.record.participants.filter((p) => p.bot).every((p) => p.tokenExpiresAt === 0)).toBe(true);

    expect((await host.socket.timeout(2_000).emitWithAck("room.start")).ok).toBe(true);
    const m = room.match!;
    const botIds = view.participants.filter((p) => p.bot).map((p) => p.id);
    expect(Object.keys(m.agents).sort()).toEqual([...botIds].sort());
    expect(m.clock.paused).toBe(false);
  });

  it("só o anfitrião mexe nos bots, só no lobby, e respeita o máximo", async () => {
    const { url } = await boot();
    const l = await lobby(url, 2, false);
    clients.push(...l.clients);
    const [host, guest] = l.clients as [TestClient, TestClient];
    expect((await guest.emit("room.addBot")).error.code).toBe("FORBIDDEN");

    const added = await host.emit("room.addBot");
    expect((await guest.emit("room.removeBot", { participantId: added.participantId })).error.code).toBe("FORBIDDEN");
    // Não remove gente pelo comando de bot.
    expect((await host.emit("room.removeBot", { participantId: l.sessions[1]!.participantId })).error.code).toBe("FORBIDDEN");
    expect((await host.emit("room.removeBot", { participantId: added.participantId })).ok).toBe(true);
    expect((await host.emit("room.removeBot", {})).error.code).toBe("INVALID_PAYLOAD");

    for (let i = 0; i < 4; i++) expect((await host.emit("room.addBot")).ok).toBe(true);
    expect((await host.emit("room.addBot")).error.code).toBe("FORBIDDEN");

    expect((await host.emit("room.start")).ok).toBe(true);
    expect((await host.emit("room.addBot")).error.code).toBe("FORBIDDEN");
  });
});

const officesOf =(events: readonly any[]) =>
  events
    .filter((e) => e.type === "office.assigned")
    .map((e) => `${e.payload.office}:${e.payload.occupant.participantId ?? "virtual"}`)
    .sort();

describe("sala e início", () => {
  it("4 navegadores recebem os mesmos cargos e o mesmo relógio", async () => {
    const { clients: cs } = await game(4);
    const updates = await Promise.all(cs.map((c) => c.waitFor("game.update", (u) => u.events.some((e: any) => e.type === "match.started"))));
    const sets = updates.map((u) => officesOf(u.events));
    expect(sets[0]).toHaveLength(11);
    for (const s of sets) expect(s).toEqual(sets[0]);

    const clocks = await Promise.all(cs.map((c) => c.waitFor("game.clock")));
    for (const c of clocks) expect(c.gameTimeMs).toBe(clocks[0].gameTimeMs);
  });

  it("regras de lobby: só o dono inicia, mínimo de 4, máximo de 6, só em lobby", async () => {
    const { url } = await boot();
    const l = await lobby(url, 3, false);
    clients.push(...l.clients);
    expect((await l.clients[0]!.emit("room.start")).error.code).toBe("INVALID_TRANSITION");

    const extra = await connect(url);
    clients.push(extra);
    await extra.emit("room.join", { code: l.code, displayName: "Quarto" });
    expect((await extra.emit("room.start")).error.code).toBe("FORBIDDEN");
    // Como o navegador faz: sem payload, só o ack.
    expect((await l.clients[0]!.socket.timeout(2_000).emitWithAck("room.start")).ok).toBe(true);
    expect((await l.clients[1]!.socket.timeout(2_000).emitWithAck("game.resync")).ok).toBe(true);

    const late = await connect(url);
    clients.push(late);
    expect((await late.emit("room.join", { code: l.code, displayName: "Atrasado" })).error.code).toBe("FORBIDDEN");
  });

  it("sala cheia rejeita o sétimo jogador", async () => {
    const { url } = await boot();
    const l = await lobby(url, 6, false);
    clients.push(...l.clients);
    const c = await connect(url);
    clients.push(c);
    expect((await c.emit("room.join", { code: l.code, displayName: "Sétimo" })).error.code).toBe("FORBIDDEN");
  });

  it("valida payloads de entrada", async () => {
    const { url } = await boot();
    const c = await connect(url);
    clients.push(c);
    expect((await c.emit("room.create", { displayName: "" })).error.code).toBe("INVALID_PAYLOAD");
    expect((await c.emit("room.create", { displayName: "a", extra: 1 })).error.code).toBe("INVALID_PAYLOAD");
    expect((await c.emit("room.join", { code: "ZZZZZ", displayName: "x" })).error.code).toBe("FORBIDDEN");
  });
});

describe("comandos simultâneos", () => {
  it("todos enviam ao mesmo tempo, sem turnos", async () => {
    const { clients: cs, room } = await game(4);
    const results = await Promise.all(
      cs.map((c) => c.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "pause.vote", payload: { pause: true } })),
    );
    expect(results.every((r) => r.accepted)).toBe(true);
    expect(room.match!.clock.paused).toBe(true);
  });

  it("comando sem sessão é UNAUTHENTICATED", async () => {
    const { url } = await boot();
    const c = await connect(url);
    clients.push(c);
    expect((await c.emit("game.command", {})).error.code).toBe("UNAUTHENTICATED");
  });

  it("reenvio do mesmo commandId não reaplica", async () => {
    const { clients: cs, room } = await game(4);
    const cmd = { commandId: cmdId(), matchId: room.match!.matchId, type: "pause.vote", payload: { pause: true } };
    const a = await cs[0]!.emit("game.command", cmd);
    const b = await cs[0]!.emit("game.command", cmd);
    expect(b).toEqual(a);
    const conflict = await cs[0]!.emit("game.command", { ...cmd, payload: { pause: false } });
    expect(conflict.error.code).toBe("COMMAND_ID_CONFLICT");
  });

  it("limita a taxa de mensagens", async () => {
    const { url } = await boot({ rateLimit: { capacity: 3, refillPerSecond: 0.001 } });
    const c = await connect(url);
    clients.push(c);
    const codes: string[] = [];
    for (let i = 0; i < 5; i++) codes.push((await c.emit("game.command", {})).error.code);
    expect(codes.at(-1)).toBe("RATE_LIMITED");
  });
});

describe("relógio e pausa", () => {
  it("tempo avança com o relógio monotônico e congela na pausa", async () => {
    const clock = fakeClock();
    const { clients: cs, room } = await game(4, { monotonicNow: clock.now });
    clock.advance(120_000);
    await room.tick();
    const month = room.match!.clock.gameTimeMs;
    expect(month).toBe(30 * 24 * 3600 * 1000);

    for (const c of cs.slice(0, 3)) {
      await c.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "pause.vote", payload: { pause: true } });
    }
    clock.advance(500_000);
    await room.tick();
    expect(room.match!.clock.gameTimeMs).toBe(month);
  });

  it("sem humanos conectados, a sala pausa", async () => {
    const { clients: cs, room } = await game(4);
    cs.forEach((c) => c.close());
    await vi_waitUntil(() => room.match!.clock.paused);
    expect(room.match!.events.at(-1)?.type).toBe("clock.paused");
  });
});

describe("reconexão e recuperação", () => {
  it("reconectar com o token preserva personagem e cargo", async () => {
    const { url, code, clients: cs, sessions } = await game(4);
    const before = await cs[1]!.waitFor("game.update", (u) => u.events.some((e: any) => e.type === "match.started"));
    cs[1]!.close();
    await new Promise((r) => setTimeout(r, 50));

    const again = await connect(url);
    clients.push(again);
    const r = await again.emit("room.join", { code, reconnectToken: sessions[1]!.reconnectToken });
    expect(r.ok).toBe(true);
    expect(r.participantId).toBe(sessions[1]!.participantId);
    const snap = await again.waitFor("game.snapshot");
    expect(officesOf(snap.events)).toEqual(officesOf(before.events));
  });

  it("token inválido não autentica", async () => {
    const { url, code } = await game(4);
    const c = await connect(url);
    clients.push(c);
    const r = await c.emit("room.join", { code, reconnectToken: "x".repeat(43) });
    expect(r.error.code).toBe("UNAUTHENTICATED");
  });

  it("nova conexão do mesmo participante substitui a anterior", async () => {
    const { url, code, clients: cs, sessions, room } = await game(4);
    const again = await connect(url);
    clients.push(again);
    await again.emit("room.join", { code, reconnectToken: sessions[0]!.reconnectToken });
    await vi_waitUntil(() => !cs[0]!.socket.connected);
    expect(room.isConnected(sessions[0]!.participantId)).toBe(true);
  });

  it("reinício recupera o último estado confirmado, pausado", async () => {
    const repo = new InMemoryRoomRepository();
    const first = await boot({ repo });
    const l = await lobby(first.url, 4);
    clients.push(...l.clients);
    const room = first.server.rooms.get(l.code)!;
    const matchId = room.match!.matchId;
    await l.clients[0]!.emit("game.command", { commandId: "cmd-aaaaaaaa", matchId, type: "pause.vote", payload: { pause: false } });
    const version = room.match!.version;
    const offices = officesOf(room.match!.events);

    l.clients.forEach((c) => c.close());
    await first.server.close();
    servers.splice(servers.indexOf(first.server), 1);

    const second = await boot({ repo });
    await second.server.restore();
    const restored = second.server.rooms.get(l.code)!;
    expect(restored.match!.matchId).toBe(matchId);
    expect(restored.match!.clock.paused).toBe(true);
    expect(restored.match!.version).toBeGreaterThanOrEqual(version);
    expect(officesOf(restored.match!.events)).toEqual(offices);

    const c = await connect(second.url);
    clients.push(c);
    const r = await c.emit("room.join", { code: l.code, reconnectToken: l.sessions[0]!.reconnectToken });
    expect(r.ok).toBe(true);
    // Reenviar o comando já processado não duplica efeitos.
    const replay = await c.emit("game.command", { commandId: "cmd-aaaaaaaa", matchId, type: "pause.vote", payload: { pause: false } });
    expect(replay.accepted).toBe(true);
    expect(restored.match!.version).toBe(version + 1 /* evento de pausa por reinício */);
  });
});

describe("marco 2: decisão completa pela rede", () => {
  const myCard = (room: any, participantId: string, definitionId: string) =>
    Object.values<any>(room.match!.world.cards).find(
      (c) => c.recipientParticipantId === participantId && c.definitionId === definitionId,
    );
  const holderOf = (room: any, office: string): string => room.match!.world.offices[office].holder.participantId;

  it("dois pedidos simultâneos: só um cabe no orçamento e todos veem o mesmo resultado", async () => {
    const clock = fakeClock();
    const { clients: cs, sessions, room } = await game(6, { monotonicNow: clock.now });
    // Tesouro justo para uma obra de 12 créditos.
    room.record.match = { ...room.match!, world: { ...room.match!.world, treasury: 1_500 } };

    const idx = (office: string) => sessions.findIndex((s) => s.participantId === holderOf(room, office));
    const a = idx("PRESIDENT");
    const gov = GOVERNOR_OFFICES.find((o) => room.match!.world.offices[o].holder.kind === "HUMAN")!;
    const b = idx(gov);
    const send = (i: number, office: string) =>
      cs[i]!.emit("game.command", {
        commandId: cmdId(),
        matchId: room.match!.matchId,
        type: "card.respond",
        payload: { cardId: myCard(room, holderOf(room, office), "project_regional_hospital_v1").id, optionId: "build" },
      });

    const results = await Promise.all([send(a, "PRESIDENT"), send(b, gov)]);
    const accepted = results.filter((r) => r.accepted);
    const rejected = results.filter((r) => !r.accepted);
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].error.code).toBe("INSUFFICIENT_FUNDS");
    expect(rejected[0].error.message).toContain("Verba insuficiente");

    const w = room.match!.world;
    expect(w.treasury).toBe(300);
    expect(w.reserved).toBe(1_200);
    expect(Object.keys(w.projects)).toHaveLength(1);

    // Todos os 6 clientes recebem a mesma reserva pública e a notícia.
    for (const c of cs) {
      const u = await c.waitFor("game.update", (m) => m.events.some((e: any) => e.type === "budget.reserved"));
      const reserved = u.events.find((e: any) => e.type === "budget.reserved");
      expect(reserved.payload).toMatchObject({ amount: 1_200, treasury: 300, reserved: 1_200 });
      const flat = (c.received["game.update"] ?? []).flatMap((m) => m.events);
      expect(flat.some((e: any) => e.type === "feed.created")).toBe(true);
    }
  });

  it("a obra conclui pelo relógio do servidor e a consequência chega a todos, uma vez", async () => {
    const clock = fakeClock();
    const { clients: cs, sessions, room } = await game(6, { monotonicNow: clock.now });
    const pres = holderOf(room, "PRESIDENT");
    const i = sessions.findIndex((s) => s.participantId === pres);
    const r = await cs[i]!.emit("game.command", {
      commandId: cmdId(),
      matchId: room.match!.matchId,
      type: "card.respond",
      payload: { cardId: myCard(room, pres, "project_regional_hospital_v1").id, optionId: "build" },
    });
    expect(r.accepted).toBe(true);

    clock.advance(8 * 120_000);
    await room.tick();
    clock.advance(10 * 120_000);
    await room.tick();

    for (const c of cs) {
      await c.waitFor("game.update", (m) => m.events.some((e: any) => e.type === "project.completed"));
      const flat = (c.received["game.update"] ?? []).flatMap((m) => m.events);
      expect(flat.filter((e: any) => e.type === "project.completed")).toHaveLength(1);
    }
    expect(room.match!.world.reserved).toBe(0);
  });

  it("o cursor de sequência dos clientes acompanha o do servidor (sem lacunas)", async () => {
    const clock = fakeClock();
    const { clients: cs, room } = await game(6, { monotonicNow: clock.now });
    clock.advance(3 * 120_000);
    await room.tick();
    for (const c of cs) {
      const last = await c.waitFor("game.update", (m) => m.lastSequence === room.match!.nextEventSequence - 1);
      expect(last.lastSequence).toBe(room.match!.nextEventSequence - 1);
      // Cada lote começa onde o anterior terminou.
      let cursor = 0;
      for (const m of c.received["game.update"] ?? []) {
        expect(m.fromSequence).toBeLessThanOrEqual(cursor);
        cursor = m.lastSequence;
      }
    }
  });
});

describe("marco 3: tramitação pela rede", () => {
  const holderOf = (room: any, office: string): string => room.match!.world.offices[office].holder.participantId;
  const bill = { sector: "HEALTH", region: "CENTRO_OESTE", investment: 5, durationMonths: 6, justification: "Mais leitos." };

  it("três protocolos simultâneos do mesmo autor: só dois cabem no limite, e todos veem a autoria", async () => {
    const clock = fakeClock();
    const { clients: cs, sessions, room } = await game(6, { monotonicNow: clock.now });
    const eco = holderOf(room, "PRESIDENT");
    const i = sessions.findIndex((s) => s.participantId === eco);
    const send = () =>
      cs[i]!.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "bill.propose", payload: bill });
    const results = await Promise.all([send(), send(), send()]);
    expect(results.filter((r) => r.accepted)).toHaveLength(2);
    expect(results.find((r) => !r.accepted).error.code).toBe("INVALID_TRANSITION");
    expect(Object.keys(room.match!.world.bills)).toHaveLength(2);

    for (const c of cs) {
      await c.waitFor("game.update", (m) => m.events.filter((e: any) => e.type === "bill.proposed").length > 0);
      const proposed = (c.received["game.update"] ?? []).flatMap((m) => m.events).filter((e: any) => e.type === "bill.proposed");
      expect(proposed).toHaveLength(2);
      expect(proposed[0].payload.authorParticipantId).toBe(eco);
      expect(proposed[0].visibility).toBe("PUBLIC");
    }
  });

  it("pauta, votação e prazo seguem o relógio do servidor; ninguém além da Câmara pauta", async () => {
    const clock = fakeClock();
    const { clients: cs, sessions, room } = await game(6, { monotonicNow: clock.now });
    const as = (office: string) => cs[sessions.findIndex((s) => s.participantId === holderOf(room, office))]!;
    const cmd = (c: TestClient, type: string, payload: unknown) =>
      c.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type, payload });

    expect((await cmd(as("PRESIDENT"), "bill.propose", bill)).accepted).toBe(true);
    expect((await cmd(as("SENATE"), "bill.schedule", { billId: "bill-1" })).error.code).toBe("FORBIDDEN");
    expect((await cmd(as("CHAMBER"), "bill.schedule", { billId: "bill-1" })).accepted).toBe(true);

    clock.advance(1 * 120_000); // além da janela de 0,75 mês
    await room.tick();
    for (const c of cs) {
      const closed = await c.waitFor("game.update", (m) => m.events.some((e: any) => e.type === "vote.closed"));
      const e = closed.events.find((x: any) => x.type === "vote.closed");
      expect(e.payload.results).toHaveLength(5);
    }
    // Sem a presidência da Câmara agir, o prazo do Senado e o arquivamento seguem a regra, se aprovado.
    expect(["SENATE_REVIEW", "REJECTED"]).toContain(room.match!.world.bills["bill-1"]!.stage);
  });
});

describe("marco 5: proposta clandestina pela rede", () => {
  it("só o destinatário recebe a proposta; aceitar não deixa rastro para os outros", async () => {
    const clock = fakeClock();
    const { clients: cs, sessions, room } = await game(6, { monotonicNow: clock.now });
    clock.advance(3.01 * 120_000);
    await room.tick();
    await new Promise((r) => setTimeout(r, 300)); // entrega pela rede

    const flat = (c: TestClient) => (c.received["game.update"] ?? []).flatMap((m) => m.events);
    const offered = cs.filter((c) => flat(c).some((e: any) => e.type === "card.delivered" && e.payload.category === "SCHEME"));
    expect(offered).toHaveLength(1);
    const i = cs.indexOf(offered[0]!);
    const pid = sessions[i]!.participantId;
    const card = Object.values<any>(room.match!.world.cards).find((c) => c.recipientParticipantId === pid && c.definitionId.startsWith("scheme_"))!;

    const r = await cs[i]!.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "card.respond", payload: { cardId: card.id, optionId: "accept" } });
    expect(r.accepted).toBe(true);
    expect(Object.keys(room.match!.world.schemes)).toHaveLength(1);

    await cs[i]!.waitFor("game.update", (m) => m.events.some((e: any) => e.type === "scheme.accepted"));
    for (const c of cs) {
      const types = flat(c).map((e: any) => e.type);
      if (c === cs[i]) expect(types).toContain("scheme.accepted");
      // resources.updated agora chega a todos (ganho passivo), mas só o do próprio jogador; o esquema não vaza.
      else for (const t of ["scheme.accepted", "evidence.created"]) expect(types).not.toContain(t);
      expect(types).not.toContain("evidence.created"); // nem o dono recebe a evidência oculta
    }
    // O snapshot do outro jogador também não revela nada.
    const other = cs.findIndex((c) => c !== cs[i]);
    await cs[other]!.emit("game.resync");
    const snap = await cs[other]!.waitFor("game.snapshot");
    expect(JSON.stringify(snap.events)).not.toContain("scheme.accepted");
  });
});

describe("marco 7: fim da partida pela rede", () => {
  it("colapso encerra a sala: todos recebem o resumo final e a sala passa a ENDED", async () => {
    const clock = fakeClock();
    const { clients: cs, room } = await game(4, { monotonicNow: clock.now });
    // Estabilidade crítica desde o início.
    room.record.match = { ...room.match!, world: { ...room.match!.world, indicators: { ...room.match!.world.indicators, stability: 5 } } };
    clock.advance(3.01 * 120_000);
    await room.tick();
    await new Promise((r) => setTimeout(r, 300));

    expect(room.record.status).toBe("ENDED");
    expect(room.match!.status).toBe("ENDED");
    for (const c of cs) {
      const ended = (c.received["game.update"] ?? []).flatMap((m) => m.events).find((e: any) => e.type === "match.ended");
      expect(ended.payload.reason).toBe("COLLAPSE");
      expect(ended.payload.ranking).toHaveLength(4);
      const snap = c.received["room.snapshot"]!.at(-1);
      expect(snap.status).toBe("ENDED");
    }
    // Depois do fim, o tempo não anda e comandos são recusados.
    const t0 = room.match!.clock.gameTimeMs;
    clock.advance(10 * 120_000);
    await room.tick();
    expect(room.match!.clock.gameTimeMs).toBe(t0);
    const r = await cs[0]!.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "pause.vote", payload: { pause: true } });
    expect(r.error.code).toBe("MATCH_NOT_ACTIVE");
  });
});

describe("chat", () => {
  it("chega a todos, é limpo no servidor e funciona com o jogo pausado", async () => {
    const { clients: cs, room } = await game(4);
    for (const c of cs.slice(0, 3)) await c.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "pause.vote", payload: { pause: true } });
    expect(room.match!.clock.paused).toBe(true);
    const r = await cs[0]!.emit("chat.send", { text: "  Olá,\n  <b>pessoal</b>\u0000  " });
    expect(r.ok).toBe(true);
    for (const c of cs) {
      const m = await c.waitFor("chat.message");
      expect(m.text).toBe("Olá, <b>pessoal</b>"); // texto cru: o cliente escapa ao exibir
      expect(m.displayName).toBe("Anfitriã");
    }
  });

  it("rejeita vazio, longo demais, campos extras e quem não entrou na sala", async () => {
    const { clients: cs, url } = await game(4);
    expect((await cs[0]!.emit("chat.send", { text: "   " })).error.code).toBe("INVALID_PAYLOAD");
    expect((await cs[0]!.emit("chat.send", { text: "x".repeat(281) })).error.code).toBe("INVALID_PAYLOAD");
    expect((await cs[0]!.emit("chat.send", { text: "oi", extra: 1 })).error.code).toBe("INVALID_PAYLOAD");
    const stranger = await connect(url);
    clients.push(stranger);
    expect((await stranger.emit("chat.send", { text: "oi" })).error.code).toBe("UNAUTHENTICATED");
  });

  it("quem reconecta recebe o histórico recente", async () => {
    const { clients: cs, sessions, code, url } = await game(4);
    await cs[0]!.emit("chat.send", { text: "primeira" });
    const again = await connect(url);
    clients.push(again);
    await again.emit("room.join", { code, reconnectToken: sessions[1]!.reconnectToken });
    const h = await again.waitFor("chat.history");
    expect(h.map((m: any) => m.text)).toEqual(["primeira"]);
  });
});

describe("privacidade", () => {
  it("evento privado só chega ao destinatário, inclusive em snapshots", async () => {
    const secret = {
      "test.secret": {
        schema: z.strictObject({}),
        handle: ({ state, actorParticipantId }: any) => ({
          accepted: true as const,
          state,
          events: [{ type: "scheme.offered", visibility: "PARTICIPANT" as const, audienceIds: [actorParticipantId], payload: { secret: "x" } }],
        }),
      },
    };
    const { clients: cs, room, sessions } = await game(4, { extraCommands: secret });
    await cs[0]!.emit("game.command", { commandId: cmdId(), matchId: room.match!.matchId, type: "test.secret", payload: {} });

    await cs[0]!.waitFor("game.update", (u) => u.events.some((e: any) => e.type === "scheme.offered"));
    await new Promise((r) => setTimeout(r, 50));
    for (const c of cs.slice(1)) {
      const all = (c.received["game.update"] ?? []).flatMap((u) => u.events);
      expect(all.some((e: any) => e.type === "scheme.offered")).toBe(false);
    }
    await cs[1]!.emit("game.resync");
    const snap = await cs[1]!.waitFor("game.snapshot");
    expect(JSON.stringify(snap)).not.toContain("scheme.offered");
    expect(JSON.stringify(snap)).not.toContain("seed");
    void sessions;
  });
});

async function vi_waitUntil(fn: () => boolean, timeoutMs = 2_000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 10));
  }
}
