import type { ElectionPhase, GameEvent, Office, RegionId } from "@republica/contracts";

export type Candidate = { kind: "HUMAN"; participantId: string } | { kind: "VIRTUAL"; id: string };

export interface RaceView {
  office: Office;
  candidates: Candidate[];
}

export interface PollView {
  month: number;
  marginPoints: number;
  races: { office: Office; estimates: { candidate: Candidate; estimate: number }[] }[];
}

export interface RaceResultView {
  office: Office;
  totals: { candidate: Candidate; votes: number; byRegion: Record<RegionId, number> }[];
  winner: Candidate;
  tieBreak: null | "TRUST" | "DELIVERIES" | "DRAW";
}

export interface ElectionView {
  term: number;
  phase: ElectionPhase;
  candidacyClosesAtGameTimeMs: number | null;
  endsAtGameTimeMs: number | null;
  /** Inscrições públicas, a última de cada participante. */
  candidacies: Record<string, Office>;
  races: RaceView[];
  latestPoll: PollView | null;
  /** Resultado da última apuração. */
  lastResult: { term: number; races: RaceResultView[]; relaxedMatching: boolean } | null;
  /** Recursos de campanha do próprio jogador (evento privado). */
  myUnits: number | null;
  /** Atos de campanha públicos por participante neste mandato. */
  actsBy: Record<string, number>;
}

export const sameCandidate = (a: Candidate, b: Candidate): boolean =>
  a.kind === b.kind && (a.kind === "HUMAN" ? a.participantId === (b as typeof a).participantId : a.id === (b as typeof a).id);

export function selectElection(events: readonly GameEvent[]): ElectionView {
  const v: ElectionView = {
    term: 1,
    phase: "GOVERNMENT",
    candidacyClosesAtGameTimeMs: null,
    endsAtGameTimeMs: null,
    candidacies: {},
    races: [],
    latestPoll: null,
    lastResult: null,
    myUnits: null,
    actsBy: {},
  };
  let pollCount = 0;
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.type) {
      case "election.opened":
        Object.assign(v, {
          phase: "CANDIDACY",
          term: p["term"],
          candidacyClosesAtGameTimeMs: p["candidacyClosesAtGameTimeMs"],
          endsAtGameTimeMs: p["endsAtGameTimeMs"],
          candidacies: {},
          races: [],
          latestPoll: null,
          actsBy: {},
          myUnits: null,
        });
        pollCount = 0;
        break;
      case "candidacy.registered":
        v.candidacies[p["participantId"]] = p["office"];
        break;
      case "election.candidacies_closed":
        v.phase = "CAMPAIGN";
        v.races = p["races"];
        break;
      case "campaign.units":
        v.myUnits = p["units"];
        break;
      case "campaign.acted":
        v.actsBy[p["participantId"]] = (v.actsBy[p["participantId"]] ?? 0) + 1;
        break;
      case "election.poll":
        pollCount++;
        v.latestPoll = { month: pollCount, marginPoints: p["marginPoints"], races: p["races"] };
        break;
      case "election.closed":
        v.lastResult = { term: p["term"], races: p["races"], relaxedMatching: p["relaxedMatching"] };
        break;
      case "term.started":
        Object.assign(v, {
          phase: "GOVERNMENT",
          term: p["term"],
          candidacyClosesAtGameTimeMs: null,
          endsAtGameTimeMs: p["endsAtGameTimeMs"],
          races: [],
          candidacies: {},
          latestPoll: null,
          myUnits: null,
          actsBy: {},
        });
        break;
    }
  }
  return v;
}
