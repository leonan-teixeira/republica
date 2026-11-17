import { afterEach, describe, expect, it } from "vitest";
import { FEEDBACK_QUESTIONS } from "@republica/contracts";
import { exportBackup, importBackup, parseBackup } from "../src/backup";
import { PostgresRoomRepository } from "../src/postgres";
import { formatFeedback } from "../src/report";
import { InMemoryRoomRepository, type FeedbackRecord, type RoomRepository } from "../src/repository";
import type { GameServer } from "../src/server";
import { connect, lobby, startServer, type TestClient } from "./helpers";
import { newPool } from "./pgmem";

const servers: GameServer[] = [];
const clients: TestClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const s of servers.splice(0)) await s.close();
});

async function game(n: number, start = true, repo: RoomRepository = new InMemoryRoomRepository()) {
  const s = await startServer({ repo });
  servers.push(s.server);
  const l = await lobby(s.url, n, start);
  clients.push(...l.clients);
  return { ...s, ...l, repo };
}

const full = Object.fromEntries(FEEDBACK_QUESTIONS.map((q) => [q.id, q.options.length - 1]));

describe("questionário do teste", () => {
  it("cada jogador envia, relê e corrige a própria resposta; não vê a dos outros", async () => {
    const { clients: [a, b], repo, code } = await game(4);
    expect((await a!.emit("feedback.get")).feedback).toBeNull();
    expect((await a!.emit("feedback.submit", { answers: { understood: 1 }, comment: "  confuso no começo  " })).ok).toBe(true);
    expect((await a!.emit("feedback.get")).feedback).toEqual({ answers: { understood: 1 }, comment: "confuso no começo" });
    // Reenviar substitui.
    expect((await a!.emit("feedback.submit", { answers: full })).ok).toBe(true);
    expect((await a!.emit("feedback.get")).feedback).toEqual({ answers: full, comment: "" });
    expect((await b!.emit("feedback.get")).feedback).toBeNull();

    const saved = await repo.readFeedback();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ roomCode: code, displayName: "Anfitriã", answers: full });
    expect(saved[0]!.office).not.toBeNull();
  });

  it("recusa resposta fora das opções, pergunta desconhecida, comentário longo e lobby", async () => {
    const { clients: [a] } = await game(4);
    for (const bad of [
      { answers: { understood: 5 } },
      { answers: { negotiated: 3 } },
      { answers: { inventada: 1 } },
      { answers: {}, comment: "x".repeat(501) },
      { answers: {}, extra: true },
    ]) {
      expect((await a!.emit("feedback.submit", bad)).error.code).toBe("INVALID_PAYLOAD");
    }
    const lob = await game(2, false);
    expect((await lob.clients[0]!.emit("feedback.submit", { answers: full })).error.code).toBe("MATCH_NOT_ACTIVE");
    const stranger = await connect(lob.url);
    clients.push(stranger);
    expect((await stranger.emit("feedback.submit", { answers: full })).error.code).toBe("UNAUTHENTICATED");
  });

  it("fica guardado no PostgreSQL mesmo depois que a sala é removida, e entra no backup", async () => {
    const pool = newPool().pool;
    const repo = new PostgresRoomRepository(pool);
    await repo.migrate();
    const { clients: [a], code } = await game(4, true, repo);
    expect((await a!.emit("feedback.submit", { answers: full, comment: "bom" })).ok).toBe(true);
    await repo.remove(code);
    const [f] = await new PostgresRoomRepository(pool).readFeedback();
    expect(f).toMatchObject({ roomCode: code, comment: "bom", answers: full });

    const backup = parseBackup(JSON.stringify(await exportBackup(repo)));
    expect(backup.feedback).toHaveLength(1);
    const target = new InMemoryRoomRepository();
    await importBackup(target, backup);
    expect(await target.readFeedback()).toEqual(backup.feedback);
  });
});

describe("questionário no relatório", () => {
  const f = (over: Partial<FeedbackRecord>): FeedbackRecord => ({
    roomCode: "ABCDE",
    matchId: "m",
    participantId: "p1",
    displayName: "Ana",
    office: "PRESIDENT",
    gameMonth: 12.5,
    answers: {},
    comment: "",
    submittedAt: 1,
    ...over,
  });

  it("conta as opções por pergunta e lista os comentários com nome, cargo e mês", () => {
    const text = formatFeedback([
      f({ answers: { understood: 4, again: 2 }, comment: "muito bom" }),
      f({ participantId: "p2", displayName: "Bia", office: null, answers: { understood: 4, again: 1 } }),
    ]);
    expect(text).toContain("QUESTIONÁRIO (2 respostas)");
    expect(text).toContain("Você entendeu o que podia fazer? Nada 0 · Pouco 0 · Mais ou menos 0 · Bastante 0 · Totalmente 2");
    expect(text).toContain("Jogaria de novo com outro cargo? Não 0 · Talvez 1 · Sim 1");
    expect(text).toContain("Precisou negociar com outros jogadores? sem respostas");
    expect(text).toContain('"muito bom" — Ana (Presidente, mês 12.5)');
    expect(formatFeedback([])).toContain("nenhuma resposta");
  });
});
