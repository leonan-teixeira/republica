import type { Indicator } from "@republica/contracts";

export type Level = "good" | "warn" | "critical";

export interface Rating {
  level: Level;
  label: string;
}

/** Leitura em palavras de um indicador, para a cor nunca ser o único sinal. Menor é melhor no custo de vida. */
export function rateIndicator(indicator: Indicator | "services", value: number): Rating {
  const inverted = indicator === "costOfLiving";
  const score = inverted ? 100 - value : value;
  if (indicator === "stability" ? score < 40 : score < 30) return { level: "critical", label: "Crítico" };
  if (score < 50) return { level: "warn", label: "Atenção" };
  return { level: "good", label: score >= 65 ? "Bom" : "Regular" };
}

export type Trend = "up" | "down" | "flat";

/** Para o custo de vida, subir é piora; a seta mostra o sentido do número, e `better` diz se é bom. */
export function trendOf(previous: number | undefined, current: number): { trend: Trend; delta: number } {
  if (previous === undefined) return { trend: "flat", delta: 0 };
  const delta = Math.round((current - previous) * 10) / 10;
  return { trend: Math.abs(delta) < 0.2 ? "flat" : delta > 0 ? "up" : "down", delta };
}

export const TREND_ARROW: Record<Trend, string> = { up: "▲", down: "▼", flat: "▬" };

export function trendIsBetter(indicator: Indicator | "services", trend: Trend): boolean | null {
  if (trend === "flat") return null;
  const upIsGood = indicator !== "costOfLiving";
  return (trend === "up") === upIsGood;
}
