import { describe, expect, it } from "vitest";
import type { GameEvent } from "@republica/contracts";
import { selectBills } from "../src/lib/legislation";
import { mySubjects, selectPopulation } from "../src/lib/population";
import type { WorldView } from "../src/lib/world";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown>): GameEvent => ({
  id: `m:${++seq}`,
  matchId: "m",
  sequence: seq,
  gameTimeMs: 1000,
  type,
  visibility: "PUBLIC",
  audienceIds: [],
  payload,
});

const char = (id: string, approval: number) => ({ participantId: id, trust: 50, approval, approvalByRegion: {}, promisesKept: 0, promisesBroken: 0 });
const month = (m: number, approval: number) =>
  ev("population.updated", { month: m, indicators: { economicActivity: 50, employment: 50, costOfLiving: 50, stability: 70 }, conditions: {}, characters: [char("p1", approval)] });

describe("selectPopulation", () => {
  it("guarda o histórico mensal e a pesquisa mais recente", () => {
    const s = selectPopulation([month(1, 50.5), month(2, 51)]);
    expect(s.history.map((h) => h.month)).toEqual([1, 2]);
    expect(s.latest!.characters[0]!.approval).toBe(51);
  });

  it("promessa muda de estado conforme os eventos", () => {
    const made = ev("promise.made", { promiseId: "promise-1", authorParticipantId: "p1", title: "Obra", kind: "PROJECT_DONE", deadlineAtGameTimeMs: 9 });
    expect(selectPopulation([made]).promises[0]!.status).toBe("PENDING");
    expect(selectPopulation([made, ev("promise.kept", { promiseId: "promise-1" })]).promises[0]!.status).toBe("KEPT");
    expect(selectPopulation([made, ev("promise.broken", { promiseId: "promise-1" })]).promises[0]!.status).toBe("BROKEN");
  });
});

describe("mySubjects", () => {
  const proposed = ev("bill.proposed", {
    billId: "bill-1", title: "Programa de Saúde", sector: "HEALTH", region: "NORTE", investment: 500, durationMonths: 3,
    authorParticipantId: "p1", authorOffice: "ECONOMY", version: 1, stage: "CHAMBER_AGENDA", deadlineAtGameTimeMs: 9,
  });
  const world = {
    projects: [
      { projectId: "project-1", title: "Hospital", executorParticipantId: "p2", status: "ACTIVE" },
      { projectId: "project-2", title: "Outra obra", executorParticipantId: "p3", status: "ACTIVE" },
    ],
  } as unknown as WorldView;

  it("só lista fatos públicos em que o participante teve papel", () => {
    const events = [proposed, ev("vote.recorded", { billId: "bill-1", byParticipantId: "p4", tendencies: [] }), ev("bill.sanctioned", { billId: "bill-1", executorParticipantId: "p5", auto: false, funded: true })];
    const bills = selectBills(events, (i) => i);
    const state = selectPopulation(events);
    expect(mySubjects("p1", bills, world, state).map((s) => s.id)).toEqual(["bill-1"]); // autor
    expect(mySubjects("p4", bills, world, state).map((s) => s.id)).toEqual(["bill-1"]); // apoiador
    expect(mySubjects("p5", bills, world, state).map((s) => s.id)).toEqual(["bill-1"]); // executor
    expect(mySubjects("p2", bills, world, state).map((s) => s.id)).toEqual(["project-1"]);
    expect(mySubjects("p6", bills, world, state)).toEqual([]);
  });

  it("projeto de lei concluído não aceita promessa (open = false)", () => {
    const bills = selectBills([proposed, ev("bill.sanctioned", { billId: "bill-1", executorParticipantId: "p5", auto: false, funded: true })], (i) => i);
    expect(mySubjects("p1", bills, world, selectPopulation([])).find((s) => s.id === "bill-1")!.open).toBe(false);
  });
});
