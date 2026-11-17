import { createHash } from "node:crypto";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  log(level: LogLevel, event: string, fields?: LogFields): void;
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/**
 * Campos que nunca entram em log: segredos de sessão, semente, texto de jogador e conteúdo de
 * cartas e comandos (03-ARQUITETURA, seções 12 e 14). A lista é uma segunda barreira: os pontos de
 * chamada já só passam identificadores, códigos e números.
 */
const FORBIDDEN_KEYS = /token|secret|seed|password|payload|text|message|card|scheme|evidence|conduct|authorization/i;

export function sanitize(fields: LogFields = {}): LogFields {
  const out: LogFields = {};
  for (const [k, v] of Object.entries(fields)) {
    if (FORBIDDEN_KEYS.test(k)) continue;
    out[k] = typeof v === "string" && v.length > 120 ? `${v.slice(0, 120)}…` : v;
  }
  return out;
}

/** Linha JSON por evento, em stdout (stderr para erros), pronta para qualquer coletor. */
export function consoleLogger(minLevel: LogLevel = "info", now: () => number = () => Date.now()): Logger {
  return {
    log(level, event, fields) {
      if (LEVEL_ORDER[level] < LEVEL_ORDER[minLevel]) return;
      const line = JSON.stringify({ t: new Date(now()).toISOString(), level, event, ...sanitize(fields) });
      (level === "error" || level === "warn" ? console.error : console.log)(line);
    },
  };
}

export const silentLogger: Logger = { log() {} };

/** Identificador curto e estável de uma sala para logs. O código da sala é um segredo de entrada. */
export const roomRef = (code: string): string => createHash("sha256").update(`room:${code}`).digest("hex").slice(0, 8);

interface Timing {
  count: number;
  totalMs: number;
  maxMs: number;
  lastMs: number;
}

/** Contadores e tempos em memória, sem dado de jogo: latência, erros, reconexões, filas e persistência. */
export class Metrics {
  private readonly counters = new Map<string, number>();
  private readonly timings = new Map<string, Timing>();
  private readonly gauges = new Map<string, () => number>();

  inc(name: string, by = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  time(name: string, ms: number): void {
    const t = this.timings.get(name) ?? { count: 0, totalMs: 0, maxMs: 0, lastMs: 0 };
    t.count++;
    t.totalMs += ms;
    t.maxMs = Math.max(t.maxMs, ms);
    t.lastMs = ms;
    this.timings.set(name, t);
  }

  gauge(name: string, read: () => number): void {
    this.gauges.set(name, read);
  }

  counter(name: string): number {
    return this.counters.get(name) ?? 0;
  }

  snapshot() {
    return {
      counters: Object.fromEntries([...this.counters].sort()),
      timings: Object.fromEntries(
        [...this.timings].sort().map(([k, t]) => [k, { count: t.count, avgMs: t.count ? Math.round((t.totalMs / t.count) * 100) / 100 : 0, maxMs: t.maxMs, lastMs: t.lastMs }]),
      ),
      gauges: Object.fromEntries([...this.gauges].sort().map(([k, read]) => [k, read()])),
    };
  }
}
