import { describe, expect, it } from "vitest";
import { CABINET, DEFAULT_MATCH_CONFIG, toCents } from "@republica/config";
import {
  cabinetBancadaBonus,
  cabinetOf,
  defaultCommands,
  defaultScheduledHandlers,
  effectiveOpposition,
  fazendaRevenue,
  processCommand,
  rewardLawSanctioned,
  sectorProgramBonus,
  startMatch,
  tick,
  type MatchState,
} from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const parties = [
  { id: "base", sigla: "BASE", opposition: false, memberIds: ["p1", "p2", "p3"] },
  { id: "opos", sigla: "OPOS", opposition: true, memberIds: ["p4", "p5", "p6"] },
];
const start = (): MatchState => startMatch({ matchId: "m", seed: 1, participantIds: ids, config: QUIET, parties }).state;
const advance = (s: MatchState, months: number) => tick(s, Math.round(months * MONTH_REAL_MS), defaultScheduledHandlers);
let n = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++n).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);
const president = (s: MatchState) => (s.world.offices.PRESIDENT.holder as { participantId: string }).participantId;
const inf = (s: MatchState, id: string) => s.world.characters[id]!.influence;
const rich = (s: MatchState): MatchState => ({
  ...s,
  world: { ...s.world, characters: { ...s.world.characters, [president(s)]: { ...s.world.characters[president(s)]!, influence: 60 } } },
});

describe("indicações dos partidos", () => {
  it("só quem tem partido indica; a nova indicação do partido substitui a anterior; tudo é público", () => {
    let s = start();
    const noParty = { ...s, world: { ...s.world, characters: { ...s.world.characters, p6: { ...s.world.characters.p6!, partyId: null } } } };
    expect(run(noParty, "p6", "minister.nominate", { ministry: "SAUDE", name: "Ana Souza" }).result.error!.code).toBe("FORBIDDEN");
    s = run(s, "p4", "minister.nominate", { ministry: "SAUDE", name: "  Ana   Souza " }).state;
    s = run(s, "p5", "minister.nominate", { ministry: "SAUDE", name: "Beto Lima" }).state;
    const noms = cabinetOf(s.world).nominations;
    expect(noms).toHaveLength(1);
    expect(noms[0]).toMatchObject({ ministry: "SAUDE", partyId: "opos", name: "Beto Lima" });
    expect(s.events.filter((e) => e.type === "minister.nominated").every((e) => e.visibility === "PUBLIC")).toBe(true);
    expect(run(s, "p1", "minister.nominate", { ministry: "SAUDE", name: "AB" }).result.error!.code).toBe("INVALID_PAYLOAD");
  });
});

describe("nomear, trocar e demitir", () => {
  it("só a Presidência nomeia; custa influência; indicado é médio, técnico é forte e mais caro", () => {
    let s = rich(start());
    const pres = president(s);
    s = run(s, "p4", "minister.nominate", { ministry: "SAUDE", name: "Beto Lima" }).state;
    const nomId = cabinetOf(s.world).nominations[0]!.id;
    expect(run(s, "p4", "minister.appoint", { ministry: "SAUDE", nominationId: nomId }).result.error!.code).toBe("FORBIDDEN");
    const a = run(s, pres, "minister.appoint", { ministry: "SAUDE", nominationId: nomId });
    expect(a.result.error).toBeUndefined();
    expect(cabinetOf(a.state.world).ministers.SAUDE).toMatchObject({ name: "Beto Lima", partyId: "opos", competence: "MEDIA" });
    expect(inf(s, pres) - inf(a.state, pres)).toBe(CABINET.appointCost.party);
    expect(cabinetOf(a.state.world).nominations).toHaveLength(0);

    const t = run(s, pres, "minister.appoint", { ministry: "FAZENDA", nominationId: "TECH" });
    expect(cabinetOf(t.state.world).ministers.FAZENDA).toMatchObject({ partyId: null, competence: "FORTE" });
    expect(inf(s, pres) - inf(t.state, pres)).toBe(CABINET.appointCost.tech);
  });

  it("sem influência suficiente, não nomeia", () => {
    let s = start();
    const pres = president(s);
    s = { ...s, world: { ...s.world, characters: { ...s.world.characters, [pres]: { ...s.world.characters[pres]!, influence: 2 } } } };
    expect(run(s, pres, "minister.appoint", { ministry: "FAZENDA", nominationId: "TECH" }).result.error!.code).toBe("INSUFFICIENT_FUNDS");
  });

  it("demitir custa à Presidência, irrita o partido do demitido e respeita o intervalo", () => {
    let s = rich(start());
    const pres = president(s);
    s = run(s, "p4", "minister.nominate", { ministry: "JUSTICA", name: "Clara Dias" }).state;
    s = run(s, pres, "minister.appoint", { ministry: "JUSTICA", nominationId: cabinetOf(s.world).nominations[0]!.id }).state;
    expect(run(s, pres, "minister.dismiss", { ministry: "JUSTICA" }).result.error!.message).toContain("Espere mais 3 meses");
    s = advance(s, CABINET.changeCooldownMonths + 0.01);
    const before = s;
    const d = run(s, pres, "minister.dismiss", { ministry: "JUSTICA" });
    expect(d.result.error).toBeUndefined();
    expect(cabinetOf(d.state.world).ministers.JUSTICA).toBeNull();
    expect(inf(before, pres) - inf(d.state, pres)).toBe(CABINET.dismissCost);
    for (const id of ["p4", "p5", "p6"]) expect(inf(before, id) - inf(d.state, id)).toBe(CABINET.dismissPartyPenalty);
    expect(inf(d.state, "p1")).toBe(inf(before, "p1"));
    expect(run(d.state, pres, "minister.dismiss", { ministry: "JUSTICA" }).result.error!.code).toBe("INVALID_TRANSITION");
  });

  it("trocar ministro ocupado cobra demissão mais nomeação", () => {
    let s = rich(start());
    const pres = president(s);
    s = run(s, pres, "minister.appoint", { ministry: "CASA_CIVIL", nominationId: "TECH" }).state;
    s = advance(s, CABINET.changeCooldownMonths + 0.01);
    s = run(s, "p1", "minister.nominate", { ministry: "CASA_CIVIL", name: "Davi Rocha" }).state;
    const before = inf(s, pres);
    const r = run(s, pres, "minister.appoint", { ministry: "CASA_CIVIL", nominationId: cabinetOf(s.world).nominations[0]!.id });
    expect(r.result.error).toBeUndefined();
    expect(before - inf(r.state, pres)).toBe(CABINET.dismissCost + CABINET.appointCost.party);
    expect(r.state.events.some((e) => e.type === "minister.dismissed")).toBe(true);
  });
});

describe("efeitos de coalizão", () => {
  const withMinister = (s: MatchState, ministry: string, partyId: string | null, competence = "MEDIA"): MatchState => {
    const c = cabinetOf(s.world);
    return { ...s, world: { ...s.world, cabinet: { ...c, ministers: { ...c.ministers, [ministry]: { name: "X", partyId, competence, appointedAtMs: 0 } } } } } as MatchState;
  };

  it("oposição que aceita ministério vira base: passa a ganhar com leis sancionadas", () => {
    const s = start();
    expect(effectiveOpposition(s.world, "opos")).toBe(true);
    const coalition = withMinister(s, "SAUDE", "opos");
    expect(effectiveOpposition(coalition.world, "opos")).toBe(false);
    const r = rewardLawSanctioned(coalition);
    for (const id of ids) expect(inf(r.state, id) - inf(coalition, id)).toBe(1);
  });

  it("partido com ministro: membros ganham influência periódica e apoio nas bancadas", () => {
    const s = withMinister(start(), "SAUDE", "opos");
    expect(cabinetBancadaBonus(s.world, "p4")).toBeCloseTo(CABINET.partyBancadaBonus);
    expect(cabinetBancadaBonus(s.world, "p1")).toBe(0);
    const later = advance(s, CABINET.partyInfluenceEveryMonths + 0.01);
    const plain = advance(start(), CABINET.partyInfluenceEveryMonths + 0.01);
    expect(inf(later, "p4") - inf(plain, "p4")).toBe(CABINET.partyInfluenceGain);
    expect(inf(later, "p1")).toBe(inf(plain, "p1"));
  });

  it("efeitos por ministério, proporcionais à competência", () => {
    const s = start();
    expect(fazendaRevenue(s.world)).toBe(0);
    expect(fazendaRevenue(withMinister(s, "FAZENDA", null, "FORTE").world)).toBe(toCents(CABINET.effects.fazendaIncomeCredits));
    expect(fazendaRevenue(withMinister(s, "FAZENDA", "base", "MEDIA").world)).toBe(Math.round(toCents(CABINET.effects.fazendaIncomeCredits) * CABINET.competence.MEDIA));
    expect(sectorProgramBonus(withMinister(s, "SAUDE", null, "FORTE").world, "HEALTH")).toBeCloseTo(CABINET.effects.sectorProgramBonus);
    expect(sectorProgramBonus(withMinister(s, "SAUDE", null, "FORTE").world, "EDUCATION")).toBe(0);
    // Casa Civil ajuda governistas, não a oposição.
    const casa = withMinister(s, "CASA_CIVIL", null, "FORTE");
    expect(cabinetBancadaBonus(casa.world, "p1")).toBeCloseTo(CABINET.effects.casaCivilBancadaBonus);
    expect(cabinetBancadaBonus(casa.world, "p4")).toBe(0);
    // Justiça sustenta a estabilidade.
    const j = advance(withMinister(s, "JUSTICA", null, "FORTE"), 3.01);
    expect(j.world.indicators.stability).toBeGreaterThan(advance(s, 3.01).world.indicators.stability);
  });
});
