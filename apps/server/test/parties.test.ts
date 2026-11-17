import { afterEach, describe, expect, it } from "vitest";
import { partyOf } from "@republica/engine";
import { PostgresRoomRepository } from "../src/postgres";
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
