import type { GameEvent, Indicator, Office, RegionId } from "@republica/contracts";

export type Verdict = "GOOD" | "REGULAR" | "FRAGILE" | "COLLAPSE";

export interface NationalSummary {
  indicators: Record<Indicator, number>;
  servicesAverage: number;
  regions: Record<RegionId, number>;
  treasury: number;
  reserved: number;
  lawsEnacted: number;
  programsCompleted: number;
  projectsCompleted: number;
  crisesResolved: number;
  casesGuilty: number;
  casesAcquitted: number;
  promisesKept: number;
  promisesBroken: number;
  index: number;
  verdict: "GOOD" | "REGULAR" | "FRAGILE";
}

export interface RankingEntry {
  participantId: string;
  office: Office | null;
  contribution: number;
  trust: number;
  trajectory: number;
  score: number;
  objective: { id: string; label: string; secret: boolean; progress: number } | null;
  elections: { ran: number; won: number };
  promisesKept: number;
  promisesBroken: number;
}

export interface SessionView {
  /** Resumo parcial do último mandato, sem o objetivo pessoal. */
  termSummary: { term: number; national: NationalSummary; ranking: RankingEntry[] } | null;
  continuation: { term: number; closesAtGameTimeMs: number; votes: Record<string, boolean> } | null;
  ended: { reason: "VOTE" | "COLLAPSE"; verdict: Verdict; term: number; national: NationalSummary; ranking: RankingEntry[] } | null;
  /** Último aviso de colapso por indicador. */
  collapseRisks: { indicator: "stability" | "services"; months: number; limit: number }[];
  /** Objetivo que o jogador pode ver: os públicos de todos e o secreto, só o próprio. */
  objectives: Record<string, { id: string; label: string; description: string; secret: boolean }>;
}

export function selectSession(events: readonly GameEvent[]): SessionView {
  const v: SessionView = { termSummary: null, continuation: null, ended: null, collapseRisks: [], objectives: {} };
  const risks = new Map<string, SessionView["collapseRisks"][number]>();
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.type) {
      case "objective.assigned":
        v.objectives[p["participantId"]] = p["objective"];
        break;
      case "term.summary":
        v.termSummary = { term: p["term"], national: p["national"], ranking: p["ranking"] };
        break;
      case "continuation.opened":
        v.continuation = { term: p["term"], closesAtGameTimeMs: p["closesAtGameTimeMs"], votes: {} };
        break;
      case "continuation.voted":
        if (v.continuation) v.continuation = { ...v.continuation, votes: { ...v.continuation.votes, [p["participantId"]]: p["end"] } };
        break;
      case "continuation.decided":
        v.continuation = null;
        break;
      case "collapse.risk":
        risks.set(p["indicator"], { indicator: p["indicator"], months: p["months"], limit: p["limit"] });
        break;
      case "match.ended":
        v.ended = { reason: p["reason"], verdict: p["verdict"], term: p["term"], national: p["national"], ranking: p["ranking"] };
        v.continuation = null;
        break;
    }
  }
  v.collapseRisks = [...risks.values()];
  return v;
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  GOOD: "Um país em boa situação",
  REGULAR: "Um país em situação regular",
  FRAGILE: "Um país frágil",
  COLLAPSE: "Colapso",
};
