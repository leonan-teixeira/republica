import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, INFLUENCE, INTEGRITY } from "@republica/config";
import { SiglaSchema } from "@republica/contracts";
import { defaultCommands, oppositionReportBonus, partyOf, processCommand, rewardGovernmentBillDefeated, rewardLawSanctioned, startMatch, type MatchState } from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const parties = [
  { id: "a", sigla: "PRF", opposition: false, memberIds: ["p1", "p2", "p3"] },
  { id: "b", sigla: "MUDA", opposition: true, memberIds: ["p4", "p5", "intruso"] },
];
const start = (withParties = true): MatchState =>
  startMatch({ matchId: "m", seed: 1, participantIds: ids, config: QUIET, ...(withParties ? { parties } : {}) }).state;
const inf = (s: MatchState, id: string) => s.world.characters[id]!.influence;

describe("partidos na partida", () => {
  it("o lobby vira partidos públicos; sem partido fica sem; intruso é ignorado", () => {
    const s = start();
    expect(partyOf(s.world, "p1")).toEqual({ id: "a", sigla: "PRF", opposition: false });
    expect(partyOf(s.world, "p5")?.opposition).toBe(true);
    expect(partyOf(s.world, "p6")).toBeNull();
    const formed = s.events.find((e) => e.type === "parties.formed")!;
    expect(formed.visibility).toBe("PUBLIC");
    expect((formed.payload as { parties: { memberIds: string[] }[] }).parties[1]!.memberIds).toEqual(["p4", "p5"]);
  });

  it("sem partidos, a partida é igual à de antes", () => {
    expect(start(false).events.some((e) => e.type === "parties.formed")).toBe(false);
    expect(start(false).world.parties).toBeUndefined();
  });

  it("lei sancionada: cada governista ganha; oposição e sem partido não", () => {
    const s = start();
    const r = rewardLawSanctioned(s);
    for (const id of ["p1", "p2", "p3"]) expect(inf(r.state, id) - inf(s, id)).toBe(INFLUENCE.party.governingLawSanctioned);
    for (const id of ["p4", "p5", "p6"]) expect(inf(r.state, id)).toBe(inf(s, id));
  });

  it("projeto de governista derrubado: a oposição ganha; projeto da oposição derrubado: ninguém", () => {
    const s = start();
    const gov = rewardGovernmentBillDefeated(s, "p1");
    for (const id of ["p4", "p5"]) expect(inf(gov.state, id) - inf(s, id)).toBe(INFLUENCE.party.oppositionGovernmentBillDefeated);
    expect(inf(gov.state, "p1")).toBe(inf(s, "p1"));
    expect(rewardGovernmentBillDefeated(s, "p4").state).toBe(s);
    expect(rewardGovernmentBillDefeated(s, "p6").state).toBe(s);
  });

  it("denúncia da oposição rende bônus; governista e sem partido, não", () => {
    const s = start();
    expect(oppositionReportBonus(s.world, "p4")).toBe(INFLUENCE.party.oppositionReportBonus);
    expect(oppositionReportBonus(s.world, "p1")).toBe(0);
    expect(oppositionReportBonus(s.world, "p6")).toBe(0);
  });

  it("veto de projeto governista paga a oposição na hora", () => {
    // Coloca um projeto de p1 aguardando sanção e veta como Presidente.
    let s = start();
    const president = s.world.offices.PRESIDENT.holder;
    if (president.kind !== "HUMAN") throw new Error("presidente virtual");
    s = {
      ...s,
      world: {
        ...s.world,
        bills: {
          "bill-1": {
            id: "bill-1", title: "Programa", sector: "HEALTH", regionId: "NORTE", investment: 500, durationMonths: 6, justification: "",
            authorParticipantId: "p1", authorOffice: "CHAMBER", version: 1, returns: 0, stage: "AWAITING_SANCTION", stageSerial: 1,
            supporters: [], executorParticipantId: null, deadlineEventId: null, vote: null, program: null,
          },
        },
      },
    };
    const r = processCommand(s, president.participantId, { commandId: "cmd-00000001", matchId: "m", type: "bill.veto", payload: { billId: "bill-1" } }, defaultCommands);
    expect(r.result.error).toBeUndefined();
    expect(inf(r.state, "p4") - inf(s, "p4")).toBe(INFLUENCE.party.oppositionGovernmentBillDefeated);
    expect(INTEGRITY.initialInfluence).toBeGreaterThan(0);
  });
});

describe("sigla", () => {
  it("normaliza, valida tamanho e recusa partido real", () => {
    expect(SiglaSchema.parse(" prf ")).toBe("PRF");
    expect(SiglaSchema.safeParse("A").success).toBe(false);
    expect(SiglaSchema.safeParse("ABCDEFG").success).toBe(false);
    expect(SiglaSchema.safeParse("P T").success).toBe(false);
    expect(SiglaSchema.safeParse("pt").success).toBe(false);
    expect(SiglaSchema.safeParse("psdb").success).toBe(false);
    expect(SiglaSchema.safeParse("NOVA2").success).toBe(true);
  });
});
