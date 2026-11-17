import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, MONTHS_PER_YEAR } from "@republica/config";

export const MONTH_NAMES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

const DAY_MS = GAME_MONTH_MS / 30;

export interface GameDate {
  /** Ano da partida, a partir de 1. */
  year: number;
  /** Mandato em curso, a partir de 1. */
  term: number;
  monthIndex: number;
  monthName: string;
  /** Dia do mês, 1 a 30. */
  day: number;
  /** Meses completos desde o início. */
  elapsedMonths: number;
  monthsRemaining: number;
  /** 0 a 1. */
  termProgress: number;
  label: string;
}

export function describeGameTime(gameTimeMs: number, monthsPerTerm = DEFAULT_MATCH_CONFIG.monthsPerTerm): GameDate {
  const ms = Math.max(0, gameTimeMs);
  const elapsedMonths = Math.floor(ms / GAME_MONTH_MS);
  const monthIndex = elapsedMonths % MONTHS_PER_YEAR;
  const day = Math.min(30, Math.floor((ms - elapsedMonths * GAME_MONTH_MS) / DAY_MS) + 1);
  const year = Math.floor(elapsedMonths / MONTHS_PER_YEAR) + 1;
  const term = Math.floor(elapsedMonths / monthsPerTerm) + 1;
  const intoTerm = elapsedMonths % monthsPerTerm;
  const monthName = MONTH_NAMES[monthIndex] as string;
  return {
    year,
    term,
    monthIndex,
    monthName,
    day,
    elapsedMonths,
    monthsRemaining: monthsPerTerm - intoTerm,
    termProgress: (ms % (monthsPerTerm * GAME_MONTH_MS)) / (monthsPerTerm * GAME_MONTH_MS),
    label: `${day} de ${monthName}, ano ${year}`,
  };
}

export interface ClockAnchor {
  gameTimeMs: number;
  paused: boolean;
  speedMultiplier: number;
}

/**
 * Interpolação só para exibição. Não autoriza ações nem encerra prazos:
 * quem decide é o servidor (03-ARQUITETURA, seção 3).
 */
export function interpolateGameTime(anchor: ClockAnchor, receivedAtMs: number, nowMs: number): number {
  if (anchor.paused) return anchor.gameTimeMs;
  return anchor.gameTimeMs + Math.max(0, nowMs - receivedAtMs) * anchor.speedMultiplier;
}
