import { GAME_MONTH_MS, TAXES, toCents } from "@republica/config";
import {
  GOVERNOR_REGION,
  GovernorInvestPayloadSchema,
  GovernorTaxPayloadSchema,
  OFFICE_LABELS,
  REGION_IDS,
  REGION_LABELS,
  TAX_LEVEL_LABELS,
  governorOf,
  isGovernor,
  type RegionId,
} from "@republica/contracts";
import { changeRegionServices } from "./game";
import { news } from "./news";
import type { CommandHandler, EventDraft, HandlerOutcome, MatchState } from "./pipeline";
import { formatCredits, officeOf, type RegionalTax, type WorldState } from "./world";

/**
 * Governadores (um por região). Cada um define o imposto estadual sobre circulação de mercadorias
 * da região e investe o caixa dela em serviços públicos. Sem jogador, um agente do governo investe
 * o caixa todo mês, no nível neutro.
 */

const reject = (code: "FORBIDDEN" | "INVALID_TRANSITION" | "INSUFFICIENT_FUNDS", message: string): HandlerOutcome => ({ accepted: false, code, message });

export const defaultRegionalTax = (): RegionalTax => ({ level: TAXES.defaultLevel, treasury: 0, changedAtMs: null });

export function regionalTaxesOf(w: WorldState): Record<RegionId, RegionalTax> {
  return Object.fromEntries(REGION_IDS.map((r) => [r, w.regionalTaxes?.[r] ?? defaultRegionalTax()])) as Record<RegionId, RegionalTax>;
}

/** Receita mensal da região, em centésimos (nunca negativa). */
export const regionalRevenue = (level: number): number =>
  Math.max(0, toCents(TAXES.state.baseRevenueCredits + TAXES.state.revenuePerLevelCredits * (level - TAXES.defaultLevel)));

const withRegion = (state: MatchState, region: RegionId, patch: Partial<RegionalTax>): MatchState => {
  const all = regionalTaxesOf(state.world);
  return { ...state, world: { ...state.world, regionalTaxes: { ...all, [region]: { ...all[region], ...patch } } } };
};

/** Aplica um investimento do caixa da região em serviços, com crédito para quem investiu. */
function invest(state: MatchState, region: RegionId, cents: number, authorParticipantId: string | null): { state: MatchState; events: EventDraft[]; points: number } {
  const points = Math.round((cents / 100) * TAXES.state.servicesPerCredit * 100) / 100;
  let next = withRegion(state, region, { treasury: regionalTaxesOf(state.world)[region].treasury - cents });
  const r = changeRegionServices(next, region, points, {
    regionId: region,
    crisisId: null,
    cause: { type: "governor", id: governorOf(region) },
    authorParticipantId,
    causeTitle: `Investimento do governo da região ${REGION_LABELS[region]}`,
  });
  next = r.state;
  return { state: next, events: r.events, points: r.applied };
}

/** Fechamento do mês: cada região arrecada; regiões sem governador jogador investem tudo. */
export function regionalTaxMonthly(state: MatchState, month: number): { state: MatchState; events: EventDraft[] } {
  let next = state;
  const events: EventDraft[] = [];
  const summary: { region: RegionId; level: number; revenue: number; treasury: number }[] = [];
  for (const region of REGION_IDS) {
    const tax = regionalTaxesOf(next.world)[region];
    const revenue = regionalRevenue(tax.level);
    next = withRegion(next, region, { treasury: tax.treasury + revenue });
    const holder = next.world.offices[governorOf(region)].holder;
    if (holder.kind === "VIRTUAL") {
      // Agente do governo regional: investe em lote quando o caixa junta o bastante, e avisa.
      const cash = regionalTaxesOf(next.world)[region].treasury;
      if (cash >= toCents(TAXES.state.virtualInvestAtCredits)) {
        const r = invest(next, region, cash, null);
        next = r.state;
        events.push(
          { type: "regional.invested", visibility: "PUBLIC", payload: { region, credits: cash / 100, points: r.points, byParticipantId: null } },
          ...r.events,
          news("RESULT", `O governo da região ${REGION_LABELS[region]} investiu ${formatCredits(cash)} créditos do caixa regional em serviços públicos (+${r.points} pontos).`, {
            type: "region",
            id: region,
          }),
        );
      }
    }
    summary.push({ region, level: tax.level, revenue, treasury: regionalTaxesOf(next.world)[region].treasury });
  }
  events.unshift({ type: "regions.monthly", visibility: "PUBLIC", payload: { month, regions: summary } });
  return { state: next, events };
}

function myRegion(state: MatchState, actor: string): RegionId | null {
  const office = officeOf(state.world, actor);
  return isGovernor(office) ? GOVERNOR_REGION[office] : null;
}

export const governorTaxHandler: CommandHandler<{ level: number }> = {
  schema: GovernorTaxPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const region = myRegion(state, actorParticipantId);
    if (!region) return reject("FORBIDDEN", "Só o Governador define o imposto estadual da própria região.");
    const tax = regionalTaxesOf(state.world)[region];
    if (tax.level === payload.level) return reject("INVALID_TRANSITION", "O imposto estadual já está nesse nível.");
    const now = state.clock.gameTimeMs;
    const wait = TAXES.changeCooldownMonths * GAME_MONTH_MS;
    if (tax.changedAtMs !== null && now - tax.changedAtMs < wait) {
      const left = Math.ceil((tax.changedAtMs + wait - now) / GAME_MONTH_MS);
      return reject("INVALID_TRANSITION", `O imposto estadual mudou há pouco. Espere mais ${left} ${left === 1 ? "mês" : "meses"}.`);
    }
    const up = payload.level > tax.level;
    return {
      accepted: true,
      state: withRegion(state, region, { level: payload.level, changedAtMs: now }),
      events: [
        { type: "regional_tax.changed", visibility: "PUBLIC", payload: { region, from: tax.level, to: payload.level, byParticipantId: actorParticipantId } },
        news(
          up ? "CRITICISM" : "ANNOUNCEMENT",
          `O ${OFFICE_LABELS[governorOf(region)]} ${up ? "aumentou" : "reduziu"} o imposto estadual: de ${TAX_LEVEL_LABELS[tax.level]!.toLowerCase()} para ${TAX_LEVEL_LABELS[payload.level]!.toLowerCase()}.`,
          { type: "region", id: region },
        ),
      ],
    };
  },
};

export const governorInvestHandler: CommandHandler<{ credits: number }> = {
  schema: GovernorInvestPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const region = myRegion(state, actorParticipantId);
    if (!region) return reject("FORBIDDEN", "Só o Governador investe o caixa da própria região.");
    const cents = toCents(payload.credits);
    const cash = regionalTaxesOf(state.world)[region].treasury;
    if (cents > cash) return reject("INSUFFICIENT_FUNDS", `O caixa da região tem ${formatCredits(cash)} créditos; o investimento pede ${payload.credits}.`);
    const r = invest(state, region, cents, actorParticipantId);
    return {
      accepted: true,
      state: r.state,
      events: [
        { type: "regional.invested", visibility: "PUBLIC", payload: { region, credits: payload.credits, points: r.points, byParticipantId: actorParticipantId } },
        ...r.events,
        news("RESULT", `O ${OFFICE_LABELS[governorOf(region)]} investiu ${payload.credits} créditos do caixa da região em serviços públicos (+${r.points} pontos).`, {
          type: "region",
          id: region,
        }),
      ],
    };
  },
};

export const governorCommands = { "governor.tax": governorTaxHandler, "governor.invest": governorInvestHandler } as const;
