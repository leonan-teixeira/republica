import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, ECONOMY, GAME_MONTH_MS, TAXES, toCents } from "@republica/config";
import { GOVERNOR_OFFICES, GOVERNOR_REGION, type GovernorOffice } from "@republica/contracts";
import {
  defaultCommands,
  defaultScheduledHandlers,
  evaluation,
  federalTaxRevenue,
  processCommand,
  regionalTaxesOf,
  startMatch,
  taxesOf,
  tick,
  type MatchState,
} from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const start = (seed = 1): MatchState => startMatch({ matchId: "m", seed, participantIds: ids, config: QUIET }).state;
const advance = (s: MatchState, months: number) => tick(s, Math.round(months * MONTH_REAL_MS), defaultScheduledHandlers);
let n = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++n).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);
const holder = (s: MatchState, office: Parameters<typeof processCommand>[0]["world"]["offices"] extends Record<infer K, unknown> ? K : never) => {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
};
const humanGovernor = (s: MatchState): GovernorOffice => GOVERNOR_OFFICES.find((o) => s.world.offices[o].holder.kind === "HUMAN")!;

describe("impostos federais", () => {
  it("começam no nível neutro e não mudam a economia de antes", () => {
    const s = start();
    expect(taxesOf(s.world).levels).toEqual({ INCOME: 1, CONSUMPTION: 1, CORPORATE: 1 });
    expect(federalTaxRevenue(s.world)).toBe(0);
    const after = advance(s, 1.01);
    expect(after.world.treasury - s.world.treasury).toBe(toCents(ECONOMY.incomeBaseCredits + 50 / ECONOMY.incomeActivityDivisor - ECONOMY.baseMonthlyCostCredits));
  });

  it("só a Presidência muda; aumento rende mais por mês e vira notícia pública", () => {
    const s = start();
    expect(run(s, holder(s, "CHAMBER"), "tax.set", { tax: "INCOME", level: 3 }).result.error!.code).toBe("FORBIDDEN");
    const r = run(s, holder(s, "PRESIDENT"), "tax.set", { tax: "INCOME", level: 3 });
    expect(r.result.error).toBeUndefined();
    expect(taxesOf(r.state.world).levels.INCOME).toBe(3);
    expect(federalTaxRevenue(r.state.world)).toBe(toCents(2 * TAXES.income.revenuePerLevelCredits));
    expect(r.state.events.find((e) => e.type === "tax.changed")).toMatchObject({ visibility: "PUBLIC", payload: { tax: "INCOME", from: 1, to: 3 } });
    const month = advance(r.state, 1.01).events.find((e) => e.type === "economy.monthly")!;
    expect((month.payload as { taxRevenue: number }).taxRevenue).toBe(toCents(4));
  });

  it("não deixa mexer no mesmo imposto antes do intervalo, nem repetir o nível", () => {
    let s = start();
    const pres = holder(s, "PRESIDENT");
    s = run(s, pres, "tax.set", { tax: "CONSUMPTION", level: 2 }).state;
    expect(run(s, pres, "tax.set", { tax: "CONSUMPTION", level: 0 }).result.error!.message).toContain("Espere mais 3 meses");
    expect(run(s, pres, "tax.set", { tax: "CORPORATE", level: 0 }).result.error).toBeUndefined(); // outro imposto pode
    s = advance(s, TAXES.changeCooldownMonths + 0.01);
    expect(run(s, pres, "tax.set", { tax: "CONSUMPTION", level: 2 }).result.error!.code).toBe("INVALID_TRANSITION");
    expect(run(s, pres, "tax.set", { tax: "CONSUMPTION", level: 0 }).result.error).toBeUndefined();
  });

  it("efeitos contínuos: consumo pressiona custo de vida; empresas freiam atividade; renda pesa na avaliação", () => {
    let s = start();
    const pres = holder(s, "PRESIDENT");
    const base = advance(s, 6.01);
    s = run(s, pres, "tax.set", { tax: "CONSUMPTION", level: 3 }).state;
    s = run(s, pres, "tax.set", { tax: "CORPORATE", level: 3 }).state;
    s = advance(s, 6.01);
    expect(s.world.indicators.costOfLiving).toBeGreaterThan(base.world.indicators.costOfLiving);
    expect(s.world.economicActivity).toBeLessThan(base.world.economicActivity);
    expect(s.world.indicators.employment).toBeLessThan(base.world.indicators.employment);

    const ch = base.world.characters[pres]!;
    const high = run(base, pres, "tax.set", { tax: "INCOME", level: 3 }).state;
    expect(evaluation(high.world, ch, "SUL")).toBeLessThan(evaluation(base.world, ch, "SUL"));
  });
});

describe("governadores e imposto estadual", () => {
  it("cada região arrecada todo mês; o agente do governo investe em lote e avisa", () => {
    let s = start();
    const virtualRegion = GOVERNOR_OFFICES.find((o) => s.world.offices[o].holder.kind === "VIRTUAL")!;
    const region = GOVERNOR_REGION[virtualRegion];
    const months = TAXES.state.virtualInvestAtCredits / TAXES.state.baseRevenueCredits;
    s = advance(s, months - 1 + 0.01);
    expect(regionalTaxesOf(s.world)[region].treasury).toBe(toCents(TAXES.state.virtualInvestAtCredits - TAXES.state.baseRevenueCredits));
    const before = s.world.regions[region].publicServices;
    s = advance(s, 1);
    expect(regionalTaxesOf(s.world)[region].treasury).toBe(0);
    expect(s.world.regions[region].publicServices).toBe(before + TAXES.state.virtualInvestAtCredits * TAXES.state.servicesPerCredit);
    expect(s.events.some((e) => e.type === "regional.invested" && (e.payload as { region: string }).region === region)).toBe(true);
  });

  it("governador com jogador guarda o caixa, investe quando quer e leva o crédito na região", () => {
    let s = start();
    const office = humanGovernor(s);
    const region = GOVERNOR_REGION[office];
    const gov = holder(s, office);
    s = advance(s, 4.01);
    expect(regionalTaxesOf(s.world)[region].treasury).toBe(toCents(4 * TAXES.state.baseRevenueCredits));
    expect(run(s, gov, "governor.invest", { credits: 3 }).result.error!.code).toBe("INSUFFICIENT_FUNDS");
    const before = s.world.regions[region].publicServices;
    const r = run(s, gov, "governor.invest", { credits: 2 });
    expect(r.result.error).toBeUndefined();
    expect(r.state.world.regions[region].publicServices).toBe(before + 2 * TAXES.state.servicesPerCredit);
    expect(r.state.world.characters[gov]!.attributed[region]).toBeGreaterThan(s.world.characters[gov]!.attributed[region]);
    // Outro jogador não mexe no caixa nem no imposto desta região.
    expect(run(s, holder(s, "PRESIDENT"), "governor.invest", { credits: 1 }).result.error!.code).toBe("FORBIDDEN");
  });

  it("imposto estadual alto arrecada mais, pesa na avaliação local e respeita o intervalo", () => {
    let s = start();
    const office = humanGovernor(s);
    const region = GOVERNOR_REGION[office];
    const gov = holder(s, office);
    const ch = s.world.characters[gov]!;
    const r = run(s, gov, "governor.tax", { level: 3 });
    expect(r.result.error).toBeUndefined();
    expect(evaluation(r.state.world, ch, region)).toBeLessThan(evaluation(s.world, ch, region));
    const other = GOVERNOR_REGION[GOVERNOR_OFFICES.find((o) => o !== office)!];
    expect(evaluation(r.state.world, ch, other)).toBe(evaluation(s.world, ch, other));
    expect(run(r.state, gov, "governor.tax", { level: 0 }).result.error!.code).toBe("INVALID_TRANSITION");
    s = advance(r.state, 1.01);
    expect(regionalTaxesOf(s.world)[region].treasury).toBe(toCents(TAXES.state.baseRevenueCredits + 2 * TAXES.state.revenuePerLevelCredits));
    expect(s.clock.gameTimeMs).toBeGreaterThan(GAME_MONTH_MS);
  });

  it("ministros não vão a voto nem aceitam candidatura", () => {
    let s = advance(start(), 41.01);
    expect(s.world.election.phase).toBe("CANDIDACY");
    expect(run(s, holder(s, "PRESIDENT"), "election.register", { office: "ECONOMY" }).result.error!.code).toBe("FORBIDDEN");
    expect(run(s, holder(s, "PRESIDENT"), "election.register", { office: "GOVERNOR_SUL" }).result.error).toBeUndefined();
    s = advance(s, 2.1);
    expect(s.world.election.races.map((r) => r.office)).not.toContain("ECONOMY");
    expect(s.world.election.races.map((r) => r.office)).toContain("GOVERNOR_SUL");
  });
});
