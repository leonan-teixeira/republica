import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG } from "@republica/config";
import { defaultCommands, defaultScheduledHandlers, processCommand, startMatch, tick, type MatchState } from "@republica/engine";
import { CorruptStateError, FencedOutError, PostgresRoomRepository, type PgPoolLike } from "../src/postgres";
import { newPool } from "./pgmem";
import { InMemoryRoomRepository, type RoomRecord, type RoomRepository } from "../src/repository";

const ids = ["p1", "p2", "p3", "p4"];
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

async function pgRepo(pool = newPool().pool): Promise<PostgresRoomRepository> {
  const repo = new PostgresRoomRepository(pool);
  await repo.migrate();
  return repo;
}

/** Sala com partida em andamento: eventos, recibos e agendador de verdade. */
function playingRoom(code = "ROOM1", seed = 7): RoomRecord {
  let match: MatchState = startMatch({ matchId: `match-${code}`, seed, participantIds: ids, config: DEFAULT_MATCH_CONFIG }).state;
  match = tick(match, 5 * 120_000, defaultScheduledHandlers);
  const president = (match.world.offices.PRESIDENT.holder as { participantId: string }).participantId;
  match = processCommand(match, president, { commandId: "cmd-00000001", matchId: match.matchId, type: "pause.vote", payload: { pause: true } }, defaultCommands).state;
  return {
    code,
    ownerParticipantId: "p1",
    status: "ACTIVE",
    config: DEFAULT_MATCH_CONFIG,
    participants: ids.map((id) => ({ id, displayName: `Jogador ${id}`, tokenHash: `hash-${id}`, tokenExpiresAt: 9_999_999_999_999 })),
    match,
  };
}
const lobbyRoom = (code = "LOBBY"): RoomRecord => ({
  code,
  ownerParticipantId: "p1",
  status: "LOBBY",
  config: DEFAULT_MATCH_CONFIG,
  participants: [{ id: "p1", displayName: "Anfitriã", tokenHash: "h", tokenExpiresAt: 123 }],
  match: null,
});

const factories: [string, () => Promise<RoomRepository>][] = [
  ["memória", async () => new InMemoryRoomRepository()],
  ["PostgreSQL (pg-mem)", async () => pgRepo()],
];

describe.each(factories)("contrato do repositório: %s", (_name, make) => {
  it("guarda e recupera uma sala em lobby", async () => {
    const repo = await make();
    await repo.save(lobbyRoom());
    expect(clone(await repo.loadAll())).toEqual([clone(lobbyRoom())]);
  });

  it("guarda e recupera a marca de bot", async () => {
    const repo = await make();
    const room = lobbyRoom("BOTS1");
    room.participants.push({ id: "p2", displayName: "Bruno (bot)", tokenHash: "x", tokenExpiresAt: 0, bot: true });
    await repo.save(room);
    const [loaded] = await repo.loadAll();
    expect(loaded!.participants.map((p) => p.bot === true)).toEqual([false, true]);
    expect(clone(loaded)).toEqual(clone(room));
  });

  it("recupera uma partida inteira: snapshot, eventos, agendador e recibos, idênticos", async () => {
    const repo = await make();
    const room = playingRoom();
    await repo.save(room);
    const [loaded] = await repo.loadAll();
    expect(clone(loaded)).toEqual(clone(room));
    expect(loaded!.match!.events.length).toBeGreaterThan(5);
    expect(Object.keys(loaded!.match!.receipts)).toHaveLength(1);
  });

  it("salvar de novo depois de avançar acrescenta, não reescreve", async () => {
    const repo = await make();
    const room = playingRoom();
    await repo.save(room);
    const next = tick(room.match!, 3 * 120_000, defaultScheduledHandlers);
    await repo.save({ ...room, match: next });
    const [loaded] = await repo.loadAll();
    expect(clone(loaded!.match)).toEqual(clone(next));
    const sequences = loaded!.match!.events.map((e) => e.sequence);
    expect(sequences).toEqual(Array.from({ length: sequences.length }, (_, i) => i + 1));
  });

  it("remove a sala e tudo que é dela", async () => {
    const repo = await make();
    await repo.save(playingRoom("A1"));
    await repo.save(lobbyRoom("B2"));
    await repo.remove("A1");
    expect((await repo.readAll()).map((r) => r.code)).toEqual(["B2"]);
  });

  it("readAll lê sem alterar nada", async () => {
    const repo = await make();
    await repo.save(playingRoom());
    expect(clone(await repo.readAll())).toEqual(clone(await repo.readAll()));
  });
});

describe("PostgreSQL: garantias de transação, log e exclusividade", () => {
  it("tudo ou nada: falha ao gravar recibos desfaz também o snapshot e os eventos", async () => {
    const { pool } = newPool();
    const repo = await pgRepo(pool);
    const room = playingRoom();
    await repo.save({ ...room, match: { ...room.match!, receipts: {}, events: room.match!.events.slice(0, 3), nextEventSequence: 4 } });

    // A segunda gravação traz eventos novos e um recibo, mas o insert do recibo falha.
    const failing: PgPoolLike = {
      query: (t, p) => pool.query(t, p),
      end: () => pool.end(),
      connect: async () => {
        const c = await pool.connect();
        return { query: (t, p) => (/insert into command_receipts/.test(t) ? Promise.reject(new Error("disco cheio")) : c.query(t, p)), release: () => c.release() };
      },
    };
    const sick = new PostgresRoomRepository(failing);
    await sick.loadAll();
    await expect(sick.save(room)).rejects.toThrow("disco cheio");

    const [loaded] = await new PostgresRoomRepository(pool).readAll();
    expect(loaded!.match!.events).toHaveLength(3); // nada da segunda gravação ficou
    expect(loaded!.match!.nextEventSequence).toBe(4);
    expect(Object.keys(loaded!.match!.receipts)).toHaveLength(0);
  });

  it("o histórico é imutável: um evento já gravado não é reescrito", async () => {
    const { pool } = newPool();
    const repo = await pgRepo(pool);
    const room = playingRoom();
    await repo.save(room);
    const original = room.match!.events[2]!;
    const tampered = room.match!.events.map((e) => (e.sequence === original.sequence ? { ...e, type: "evento.adulterado" } : e));
    await repo.save({ ...room, match: { ...room.match!, events: tampered } });
    const [loaded] = await repo.readAll();
    expect(loaded!.match!.events[2]!.type).toBe(original.type);
  });

  it("fencing: outro processo que assume a sala impede o antigo de gravar", async () => {
    const { pool } = newPool();
    const first = await pgRepo(pool);
    const room = playingRoom();
    await first.save(room);

    const second = new PostgresRoomRepository(pool);
    await second.loadAll(); // novo processo assume as salas

    await expect(first.save(room)).rejects.toBeInstanceOf(FencedOutError);
    await expect(second.save({ ...room, status: "ACTIVE" })).resolves.toBeUndefined();
  });

  it("não deixa duas instâncias criarem a mesma sala", async () => {
    const { pool } = newPool();
    const a = await pgRepo(pool);
    const b = new PostgresRoomRepository(pool);
    await a.save(lobbyRoom("X1"));
    await expect(b.save(lobbyRoom("X1"))).rejects.toBeInstanceOf(FencedOutError);
  });

  it("recusa estado corrompido: o log não bate com o snapshot", async () => {
    const { pool } = newPool();
    const repo = await pgRepo(pool);
    const room = playingRoom();
    await repo.save(room);
    await pool.query(`delete from game_events where sequence = (select max(sequence) from game_events)`);
    await expect(new PostgresRoomRepository(pool).loadAll()).rejects.toBeInstanceOf(CorruptStateError);
  });

  it("tentativa fracassada de criar sala não deixa ficha falsa: a próxima gravação funciona", async () => {
    const { pool } = newPool();
    let failOnce = true;
    const flaky: PgPoolLike = {
      query: (t, p) => pool.query(t, p),
      end: () => pool.end(),
      connect: async () => {
        const c = await pool.connect();
        return {
          query: (t, p) => {
            if (failOnce && /insert into participants/.test(t)) {
              failOnce = false;
              return Promise.reject(new Error("falha momentânea"));
            }
            return c.query(t, p);
          },
          release: () => c.release(),
        };
      },
    };
    const repo = new PostgresRoomRepository(flaky);
    await repo.migrate();
    await expect(repo.save(lobbyRoom("Z9"))).rejects.toThrow("falha momentânea");
    await expect(repo.save(lobbyRoom("Z9"))).resolves.toBeUndefined();
    expect((await repo.readAll()).map((r) => r.code)).toEqual(["Z9"]);
  });
});
