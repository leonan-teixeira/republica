import { GAME_MONTH_MS, TAXES, toCents } from "@republica/config";
import {
  FEDERAL_TAXES,
  TAX_LABELS,
  TAX_LEVEL_LABELS,
  TaxSetPayloadSchema,
  type FederalTax,
  type RegionId,
  type TaxSetPayload,
} from "@republica/contracts";
import { news } from "./news";
import type { CommandHandler, EventDraft, MatchState } from "./pipeline";
import { changeIndicator } from "./population";
import type { WorldState } from "./world";

/**
 * Impostos federais (02-SISTEMAS, seção 3.2). A Presidência escolhe o nível de cada um.
 * Nível 1 é neutro (é o jogo de antes); cada passo acima rende mais e cobra um efeito
 * contínuo; cada passo abaixo rende menos e alivia.
 */

export interface TaxState {
  levels: Record<FederalTax, number>;
  /** Última mudança de cada imposto, em tempo de jogo. */
  changedAtMs: Partial<Record<FederalTax, number>>;
}

export const defaultTaxes = (): TaxState => ({
  levels: { INCOME: TAXES.defaultLevel, CONSUMPTION: TAXES.defaultLevel, CORPORATE: TAXES.defaultLevel },
  changedAtMs: {},
});

/** Partidas anteriores aos impostos não têm o campo: valem os níveis neutros. */
export const taxesOf = (w: WorldState): TaxState => w.taxes ?? defaultTaxes();
const step = (w: WorldState, tax: FederalTax): number => taxesOf(w).levels[tax] - TAXES.defaultLevel;

/** Receita extra (ou a menos) dos impostos federais no mês, em centésimos. */
export function federalTaxRevenue(w: WorldState): number {
  return (
    toCents(TAXES.income.revenuePerLevelCredits) * step(w, "INCOME") +
    toCents(TAXES.consumption.revenuePerLevelCredits) * step(w, "CONSUMPTION") +
    toCents(TAXES.corporate.revenuePerLevelCredits) * step(w, "CORPORATE")
  );
}

/** Pontos a menos na avaliação das condições por causa dos impostos (renda nacional; estadual na região). */
export function taxConditionsPenalty(w: WorldState, region: RegionId): number {
  const state = w.regionalTaxes?.[region];
  const stateStep = state ? state.level - TAXES.defaultLevel : 0;
  return TAXES.income.conditionsPerLevel * step(w, "INCOME") + TAXES.state.conditionsPerLevel * stateStep;
}

/** Efeitos contínuos do mês: consumo pressiona o custo de vida; empresas freiam atividade e emprego. */
export function taxMonthlyEffects(state: MatchState, month: number): { state: MatchState; events: EventDraft[] } {
  const w = state.world;
  const cause = { type: "taxes", id: `month-${month}` };
  const events: EventDraft[] = [];
  let next = state;
  const apply = (indicator: Parameters<typeof changeIndicator>[1], delta: number) => {
    if (delta === 0) return;
    const r = changeIndicator(next, indicator, delta, cause);
    next = r.state;
    events.push(...r.events);
  };
  // Imposto estadual também pesa no custo de vida (soma das regiões, pequena por região).
  const stateSteps = Object.values(w.regionalTaxes ?? {}).reduce((s, t) => s + (t.level - TAXES.defaultLevel), 0);
  apply("costOfLiving", TAXES.consumption.costOfLivingPerLevelPerMonth * step(w, "CONSUMPTION") + TAXES.state.costOfLivingPerLevelPerMonth * stateSteps);
  apply("economicActivity", -TAXES.corporate.activityPerLevelPerMonth * step(w, "CORPORATE"));
  apply("employment", -TAXES.corporate.employmentPerLevelPerMonth * step(w, "CORPORATE"));
  return { state: next, events };
}

export const taxSetHandler: CommandHandler<TaxSetPayload> = {
  schema: TaxSetPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const president = w.offices.PRESIDENT.holder;
    if (president.kind !== "HUMAN" || president.participantId !== actorParticipantId) {
      return { accepted: false, code: "FORBIDDEN", message: "Só a Presidência da República define os impostos federais." };
    }
    const taxes = taxesOf(w);
    const current = taxes.levels[payload.tax];
    if (current === payload.level) {
      return { accepted: false, code: "INVALID_TRANSITION", message: `O ${TAX_LABELS[payload.tax].toLowerCase()} já está nesse nível.` };
    }
    const now = state.clock.gameTimeMs;
    const last = taxes.changedAtMs[payload.tax];
    const wait = TAXES.changeCooldownMonths * GAME_MONTH_MS;
    if (last !== undefined && now - last < wait) {
      const left = Math.ceil((last + wait - now) / GAME_MONTH_MS);
      return {
        accepted: false,
        code: "INVALID_TRANSITION",
        message: `Este imposto mudou há pouco. Espere mais ${left} ${left === 1 ? "mês" : "meses"} para mexer de novo.`,
      };
    }
    const next: TaxState = { levels: { ...taxes.levels, [payload.tax]: payload.level }, changedAtMs: { ...taxes.changedAtMs, [payload.tax]: now } };
    const up = payload.level > current;
    return {
      accepted: true,
      state: { ...state, world: { ...w, taxes: next } },
      events: [
        { type: "tax.changed", visibility: "PUBLIC", payload: { tax: payload.tax, from: current, to: payload.level, byParticipantId: actorParticipantId } },
        news(
          up ? "CRITICISM" : "ANNOUNCEMENT",
          `A Presidência ${up ? "aumentou" : "reduziu"} o ${TAX_LABELS[payload.tax].toLowerCase()}: de ${TAX_LEVEL_LABELS[current]!.toLowerCase()} para ${TAX_LEVEL_LABELS[payload.level]!.toLowerCase()}.`,
          { type: "tax", id: payload.tax },
        ),
      ],
    };
  },
};

export const taxCommands = { "tax.set": taxSetHandler } as const;
export { FEDERAL_TAXES };
