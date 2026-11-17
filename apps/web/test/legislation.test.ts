import { describe, expect, it } from "vitest";
import type { GameEvent } from "@republica/contracts";
import { availableActions, isOpen, selectBills } from "../src/lib/legislation";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown>, gameTimeMs = 1000): GameEvent => ({
  id: `m:${++seq}`,
  matchId: "m",
  sequence: seq,
  gameTimeMs,
  type,
  visibility: "PUBLIC",
  audienceIds: [],
  payload,
});
const name = (id: string) => id.toUpperCase();

const proposed = ev("bill.proposed", {
  billId: "bill-1",
  title: "Programa de Saúde na região Norte",
  sector: "HEALTH",
  region: "NORTE",
  investment: 500,
  durationMonths: 6,
  justification: "Mais leitos",
  authorParticipantId: "p1",
  authorOffice: "ECONOMY",
  version: 1,
  stage: "CHAMBER_AGENDA",
  deadlineAtGameTimeMs: 9000,
});
const tend = [{ bancadaId: "a", name: "A", tendency: "FAVORAVEL" }];

describe("selectBills", () => {
  it("reconstrói a tramitação a partir dos eventos, com autoria", () => {
    const [b] = selectBills(
      [
        proposed,
        ev("vote.opened", { billId: "bill-1", house: "CHAMBER", version: 1, stage: "CHAMBER_VOTE", deadlineAtGameTimeMs: 5000, byParticipantId: "p2", tendencies: tend }),
      ],
      name,
    );
    expect(b).toMatchObject({ stage: "CHAMBER_VOTE", authorOffice: "ECONOMY", deadlineAtGameTimeMs: 5000 });
    expect(b!.vote!.tendencies).toEqual(tend);
    expect(b!.history.map((h) => h.text)).toEqual(["Protocolado por P1.", "Câmara abriu a votação (pauta de P2)."]);
  });

  it("rejeição encerra a versão; emenda devolve à Câmara com novos termos", () => {
    const rejected = selectBills(
      [proposed, ev("vote.closed", { billId: "bill-1", house: "CHAMBER", version: 1, results: [], yes: 1, no: 4, approved: false, stage: "REJECTED", deadlineAtGameTimeMs: null })],
      name,
    )[0]!;
    expect(rejected.stage).toBe("REJECTED");
    expect(isOpen(rejected)).toBe(false);

    const amended = selectBills(
      [
        proposed,
        ev("vote.closed", { billId: "bill-1", house: "CHAMBER", version: 1, results: [], yes: 3, no: 2, approved: true, stage: "SENATE_REVIEW", deadlineAtGameTimeMs: 7000 }),
        ev("bill.amended", {
          billId: "bill-1",
          title: "Programa de Saúde na região Sul",
          byParticipantId: "p3",
          after: { sector: "HEALTH", region: "SUL", investment: 1000, durationMonths: 6 },
          version: 2,
          returns: 1,
          stage: "CHAMBER_AGENDA",
          deadlineAtGameTimeMs: 12000,
        }),
      ],
      name,
    )[0]!;
    expect(amended).toMatchObject({ stage: "CHAMBER_AGENDA", region: "SUL", investment: 1000, version: 2, returns: 1, vote: null });
  });

  it("ações disponíveis dependem do cargo e da etapa", () => {
    const base = selectBills([proposed], name)[0]!;
    expect(availableActions(base, "CHAMBER")).toEqual(["SCHEDULE"]);
    expect(availableActions(base, "SENATE")).toEqual([]);
    expect(availableActions(base, null)).toEqual([]);
    expect(availableActions({ ...base, stage: "SENATE_REVIEW" }, "SENATE")).toEqual(["SCHEDULE", "AMEND"]);
    expect(availableActions({ ...base, stage: "AWAITING_SANCTION" }, "PRESIDENT")).toEqual(["SANCTION", "VETO"]);
    const voting = { ...base, stage: "CHAMBER_VOTE" as const, vote: { house: "CHAMBER" as const, tendencies: [], supported: false } };
    expect(availableActions(voting, "CHAMBER")).toEqual(["SUPPORT"]);
    expect(availableActions({ ...voting, vote: { ...voting.vote, supported: true } }, "CHAMBER")).toEqual([]);
  });

  it("sanção automática sem verba aparece no histórico e marca o projeto", () => {
    const b = selectBills(
      [proposed, ev("bill.sanctioned", { billId: "bill-1", auto: true, funded: false, stage: "ENACTED", program: null })],
      name,
    )[0]!;
    expect(b).toMatchObject({ stage: "ENACTED", programFunded: false });
    expect(b.history.at(-1)!.text).toContain("automática");
  });
});
