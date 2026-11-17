import { FEDERAL_TAXES, REGION_IDS, type FederalTax, type GameEvent, type RegionId } from "@republica/contracts";

/** Visão pública dos impostos, montada só a partir de eventos públicos. */
export interface TaxesView {
  federal: Record<FederalTax, { level: number; changedAtGameTimeMs: number | null }>;
  regions: Record<RegionId, { level: number; treasuryCents: number; changedAtGameTimeMs: number | null }>;
}

const NEUTRAL = 1;

export function selectTaxes(events: readonly GameEvent[]): TaxesView {
  const federal = Object.fromEntries(FEDERAL_TAXES.map((t) => [t, { level: NEUTRAL, changedAtGameTimeMs: null }])) as TaxesView["federal"];
  const regions = Object.fromEntries(REGION_IDS.map((r) => [r, { level: NEUTRAL, treasuryCents: 0, changedAtGameTimeMs: null }])) as TaxesView["regions"];
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.type) {
      case "tax.changed":
        federal[p.tax as FederalTax] = { level: p.to, changedAtGameTimeMs: e.gameTimeMs };
        break;
      case "regional_tax.changed": {
        const r = regions[p.region as RegionId];
        if (r) regions[p.region as RegionId] = { ...r, level: p.to, changedAtGameTimeMs: e.gameTimeMs };
        break;
      }
      case "regions.monthly":
        for (const x of (p.regions ?? []) as { region: RegionId; treasury: number }[]) {
          const r = regions[x.region];
          if (r) regions[x.region] = { ...r, treasuryCents: x.treasury };
        }
        break;
      case "regional.invested": {
        // Investimento do governador jogador acontece fora do fechamento mensal.
        const r = regions[p.region as RegionId];
        if (r && p.byParticipantId) regions[p.region as RegionId] = { ...r, treasuryCents: Math.max(0, r.treasuryCents - Math.round(p.credits * 100)) };
        break;
      }
    }
  }
  return { federal, regions };
}
