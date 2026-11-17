import { afterEach, describe, expect, it } from "vitest";
import { GAME_MONTH_MS } from "@republica/config";
import { GOVERNOR_OFFICES } from "@republica/contracts";
import { defaultScheduledHandlers, partyOf, tick } from "@republica/engine";
import { PostgresRoomRepository } from "../src/postgres";
import { InMemoryRoomRepository } from "../src/repository";
import type { GameServer } from "../src/server";
import { lobby, startServer, type TestClient } from "./helpers";
import { newPool } from "./pgmem";

const servers: GameServer[] = [];
const clients: TestClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const s of servers.splice(0)) await s.close();
});

async function room(n: number, options = {}) {
  const s = await startServer(options);
  servers.push(s.server);
  const l = await lobby(s.url, n, false);
  clients.push(...l.clients);
  return { ...s, ...l, room: s.server.rooms.get(l.code)! };
}

describe("partida salva antes dos governadores", () => {
  it("ao restaurar, ganha os cargos novos com agentes e o mês fecha sem erro", async () => {
    const repo = new InMemoryRoomRepository();
    const { clients: [a], code, server } = await room(4, { repo });
    expect((await a!.emit("room.start")).ok).toBe(true);
    await server.rooms.get(code)!.idle();
    // Simula o estado antigo: sem os cargos de governador.
    const [saved] = await repo.readAll();
    const offices = { ...saved!.match!.world.offices } as Record<string, unknown>;
    for (const o of GOVERNOR_OFFICES) delete offices[o];
    await repo.save({ ...saved!, match: { ...saved!.match!, world: { ...saved!.match!.world, offices } as never } });

    const s2 = await startServer({ repo });
    servers.push(s2.server);
    await s2.server.restore();
    const restored = s2.server.rooms.get(code)!;
    for (const o of GOVERNOR_OFFICES) expect(restored.match!.world.offices[o]).toEqual({ holder: { kind: "VIRTUAL" }, busySlots: 0 });
    const m = restored.match!;
    // tick recebe tempo real: 2 meses de jogo na velocidade da partida.
    const twoMonthsReal = (2 * GAME_MONTH_MS) / m.clock.speedMultiplier;
    const after = tick({ ...m, clock: { ...m.clock, paused: false } }, twoMonthsReal, defaultScheduledHandlers);
    expect(after.events.some((e) => e.type === "regions.monthly")).toBe(true);
  });
});

describe("partidos no lobby", () => {
  it("criar, entrar, sair; partido vazio some; sigla repetida e real são recusadas", async () => {
    const { clients: [a, b], room: r } = await room(2);
    const created = await a!.emit("party.create", { sigla: "prf", opposition: true });
    expect(created.ok).toBe(true);
    expect(r.view().parties).toEqual([{ id: created.partyId, sigla: "PRF", opposition: true }]);
    expect((await b!.emit("party.create", { sigla: "PRF", opposition: false })).error.code).toBe("FORBIDDEN");
    const real = await b!.emit("party.create", { sigla: "PT", opposition: false });
    expect(real.error).toMatchObject({ code: "INVALID_PAYLOAD", message: expect.stringContaining("fictícia") });
    expect((await b!.emit("party.join", { partyId: created.partyId })).ok).toBe(true);
    expect(r.view().participants.every((p) => p.partyId === created.partyId)).toBe(true);
    expect((await a!.emit("party.leave")).ok).toBe(true);
    expect((await b!.emit("party.leave")).ok).toBe(true);
    expect(r.view().parties).toEqual([]);
    expect((await a!.emit("party.join", { partyId: "nenhum" })).error.code).toBe("FORBIDDEN");
  });

  it("ao iniciar, bots sem partido entram num partido e tudo vira estado da partida", async () => {
    const { clients: [a, b], room: r } = await room(2);
    const gov = await a!.emit("party.create", { sigla: "ALFA", opposition: false });
    await b!.emit("party.create", { sigla: "BETA", opposition: true });
    expect((await a!.emit("room.addBot")).ok).toBe(true);
    expect((await a!.emit("room.addBot")).ok).toBe(true);
    expect((await a!.emit("room.start")).ok).toBe(true);
    const m = r.match!;
    for (const p of r.record.participants) expect(partyOf(m.world, p.id)).not.toBeNull();
    expect(partyOf(m.world, r.record.ownerParticipantId)?.id).toBe(gov.partyId);
    // Depois de começar, partidos não mudam.
    expect((await a!.emit("party.leave")).error.code).toBe("FORBIDDEN");
  });

  it("com só um partido criado, os bots fundam o lado que falta e se dividem", async () => {
    const { clients: [a], room: r } = await room(1);
    const mine = await a!.emit("party.create", { sigla: "ALFA", opposition: false });
    for (let i = 0; i < 5; i++) expect((await a!.emit("room.addBot")).ok).toBe(true);
    expect((await a!.emit("room.start")).ok).toBe(true);
    const parties = r.view().parties;
    expect(parties.some((p) => p.opposition)).toBe(true);
    const sizes = parties.map((p) => r.record.participants.filter((x) => x.partyId === p.id).length);
    // 6 pessoas em 2 partidos: 3 e 3, e ninguém fica sem partido.
    expect(sizes.sort()).toEqual([3, 3]);
    expect(r.record.participants.every((p) => p.partyId)).toBe(true);
    expect(r.record.participants.find((p) => !p.bot)!.partyId).toBe(mine.partyId);
    // As siglas dos bots também são fictícias e entram na partida.
    for (const p of r.record.participants) expect(partyOf(r.match!.world, p.id)).not.toBeNull();
  });

  it("partidos e filiações sobrevivem no PostgreSQL", async () => {
    const pool = newPool().pool;
    const repo = new PostgresRoomRepository(pool);
    await repo.migrate();
    const { clients: [a], code } = await room(1, { repo });
    const created = await a!.emit("party.create", { sigla: "GAMA", opposition: true });
    const [saved] = await new PostgresRoomRepository(pool).readAll();
    expect(saved!.code).toBe(code);
    expect(saved!.parties).toEqual([{ id: created.partyId, sigla: "GAMA", opposition: true }]);
    expect(saved!.participants[0]!.partyId).toBe(created.partyId);
  });
});
