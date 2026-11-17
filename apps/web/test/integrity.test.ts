import { describe, expect, it } from "vitest";
import type { GameEvent } from "@republica/contracts";
import { selectCases } from "../src/lib/integrity";
import { selectWorld } from "../src/lib/world";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown>, visibility: GameEvent["visibility"] = "PUBLIC"): GameEvent => ({
  id: `m:${++seq}`, matchId: "m", sequence: seq, gameTimeMs: 1000, type, visibility, audienceIds: [], payload,
});

const suspicion = ev("suspicion.raised", { caseId: "case-1", targetParticipantId: "p1", targetOffice: "ECONOMY", autoOpenAtGameTimeMs: 99 });

describe("selectCases", () => {
  it("suspeita não é condenação: cada etapa vem do seu evento", () => {
    const s = selectCases([suspicion])[0]!;
    expect(s).toMatchObject({ stage: "SUSPICION", decision: null, exposed: null });
    const inv = selectCases([suspicion, ev("investigation.opened", { caseId: "case-1", byParticipantId: null, exOfficio: true, closesAtGameTimeMs: 500 }), ev("evidence.revealed", { caseId: "case-1", count: 2 })])[0]!;
    expect(inv).toMatchObject({ stage: "INVESTIGATION", exOfficio: true, evidenceCount: 2, decision: null });
  });

  it("decisão traz votos e consequências; o esquema só aparece se exposto", () => {
    const decided = selectCases([
      suspicion,
      ev("investigation.concluded", { caseId: "case-1", decision: "GUILTY", votes: [{ member: "Membro virtual 1", vote: "CONDEMN" }], evidenceCount: 2, consequences: { trustLoss: 15, influenceLoss: 15, fine: 200, restrictedUntilGameTimeMs: 7 } }),
      ev("scheme.exposed", { caseId: "case-1", title: "Oferta", advantage: 400 }),
    ])[0]!;
    expect(decided).toMatchObject({ stage: "DECIDED", decision: "GUILTY", exposed: { advantage: 400 } });
    const acquitted = selectCases([suspicion, ev("investigation.concluded", { caseId: "case-1", decision: "ACQUITTED", votes: [], evidenceCount: 0, consequences: { trustLoss: 0, influenceLoss: 0, fine: 0, restrictedUntilGameTimeMs: null } })])[0]!;
    expect(acquitted.exposed).toBeNull();
  });

  it("voto reservado do STF aparece só para quem o recebeu", () => {
    const c = selectCases([suspicion, ev("court.vote_recorded", { caseId: "case-1", vote: "CONDEMN" }, "PARTICIPANT")])[0]!;
    expect(c.myVote).toBe("CONDEMN");
    expect(selectCases([suspicion])[0]!.myVote).toBeNull();
  });
});

describe("recursos pessoais", () => {
  it("só existem se o evento privado chegou", () => {
    expect(selectWorld([]).resources).toBeNull();
    const w = selectWorld([
      ev("resources.updated", { influence: 33, personalFunds: 400, candidacyRestrictedUntilMs: null }, "PARTICIPANT"),
      ev("scheme.accepted", { schemeId: "scheme-1", title: "Oferta", conduct: "x", advantage: 400 }, "PARTICIPANT"),
    ]);
    expect(w.resources).toEqual({ influence: 33, personalFundsCents: 400, restrictedUntilGameTimeMs: null });
    expect(w.mySchemes).toHaveLength(1);
  });
});
