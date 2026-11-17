import { GAME_MONTH_MS, SESSION } from "@republica/config";
import {
  ContinuationVotePayloadSchema,
  OFFICES,
  REGION_IDS,
  type ContinuationVotePayload,
  type Office,
} from "@republica/contracts";
import { scheduleAt } from "./game";
import { news } from "./news";
import { nextInt } from "./rng";
import type { CommandHandler, EventDraft, HandlerOutcome, MatchState, ScheduledHandler } from "./pipeline";
import { deliveriesScore, officeOf, type Character, type WorldState } from "./world";

interface Out {
  state: MatchState;
  events: EventDraft[];
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round1 = (n: number): number => Math.round(n * 10) / 10;
const withWorld = (state: MatchState, world: WorldState): MatchState => ({ ...state, world });
const reject = (code: Extract<HandlerOutcome, { accepted: false }>["code"], message: string): HandlerOutcome => ({ accepted: false, code, message });

/** Depois de população (6) e antes da auditoria (7). */
export const SESSION_CHECK_PRIORITY = 6.5;
export const CONTINUATION_PRIORITY = 9.5;

// ---------------------------------------------------------------- objetivos pessoais

export interface ObjectiveDef {
  id: string;
  label: string;
  description: string;
  secret: boolean;
}

/** Cada objetivo é viável em mais de um cargo, por ações do próprio personagem (02-SISTEMAS, seção 15). */
export const OBJECTIVES: readonly ObjectiveDef[] = [
  { id: "SERVICES", label: "Melhorar os serviços públicos", description: "Levar a média dos serviços públicos do país a 85 pontos, com leis, obras, investimentos regionais e respostas a crises.", secret: false },
  { id: "INFRASTRUCTURE", label: "Entregar infraestrutura", description: "Concluir 2 programas de infraestrutura que você propôs, sancionou ou apoiou.", secret: false },
  { id: "ELECTION", label: "Vencer uma eleição", description: "Ganhar a disputa pelo cargo que você escolher ao fim de um mandato.", secret: false },
  { id: "INFLUENCE", label: "Aumentar a influência", description: "Chegar a 78 de influência, com leis sancionadas, obras entregues, crises resolvidas, eleições, denúncias e ministérios do seu partido.", secret: true },
  { id: "CLANDESTINE", label: "Acumular recursos clandestinos", description: "Juntar 8 créditos de recursos pessoais reservados. Isso envolve riscos.", secret: true },
];

export const objectiveOf = (id: string): ObjectiveDef => OBJECTIVES.find((o) => o.id === id) as ObjectiveDef;

/** Progresso de 0 a 100. */
export function objectiveProgress(w: WorldState, participantId: string): number {
  const ch = w.characters[participantId];
  if (!ch || !ch.objective) return 0;
  const k = SESSION.objectives;
  switch (ch.objective) {
    case "SERVICES":
      return clamp(((servicesAverage(w) - 50) / (k.servicesTarget - 50)) * 100, 0, 100);
    case "INFRASTRUCTURE": {
      const done = Object.values(w.bills).filter(
        (b) =>
          b.sector === "INFRASTRUCTURE" &&
          b.program?.status === "DONE" &&
          (b.authorParticipantId === participantId || b.executorParticipantId === participantId || b.supporters.includes(participantId)),
      ).length;
      return clamp((done / k.infrastructureTarget) * 100, 0, 100);
    }
    case "ELECTION":
      return ch.elections.ran === 0 ? 0 : ch.elections.won > 0 ? 100 : 40;
    case "INFLUENCE":
      return clamp(((ch.influence - 30) / (k.influenceTarget - 30)) * 100, 0, 100);
    case "CLANDESTINE":
      return clamp((ch.personalFunds / 100 / k.clandestineTargetCredits) * 100, 0, 100);
    default:
      return 0;
  }
}

/** Sorteia o objetivo de cada humano (RNG persistido). Públicos são anunciados a todos; secretos, só ao dono. */
export function assignObjectives(start: MatchState): Out {
  let state = start;
  const events: EventDraft[] = [];
  for (const id of Object.keys(start.world.characters).sort()) {
    const [i, rng] = nextInt(state.rng, OBJECTIVES.length);
    const def = OBJECTIVES[i] as ObjectiveDef;
    const ch = state.world.characters[id] as Character;
    state = withWorld({ ...state, rng }, { ...state.world, characters: { ...state.world.characters, [id]: { ...ch, objective: def.id } } });
    events.push(
      def.secret
        ? { type: "objective.assigned", visibility: "PARTICIPANT", audienceIds: [id], payload: { participantId: id, objective: def } }
        : { type: "objective.assigned", visibility: "PUBLIC", payload: { participantId: id, objective: def } },
    );
  }
  return { state, events };
}

// ---------------------------------------------------------------- pontuação

export const servicesAverage = (w: WorldState): number => REGION_IDS.reduce((s, r) => s + w.regions[r].publicServices, 0) / REGION_IDS.length;

export function contributionScore(ch: Character): number {
  return REGION_IDS.reduce((s, r) => s + deliveriesScore(ch, r), 0) / REGION_IDS.length;
}

export const trajectoryScore = (ch: Character): number => (ch.elections.ran > 0 ? clamp((ch.elections.won / ch.elections.ran) * 100, 0, 100) : 50);

/** 40% contribuição, 25% confiança, 20% objetivo, 15% trajetória. Sem o objetivo (parcial), renormaliza. */
export function scoreOf(w: WorldState, participantId: string, withObjective: boolean) {
  const ch = w.characters[participantId] as Character;
  const k = SESSION.score;
  const contribution = round1(contributionScore(ch));
  const trajectory = round1(trajectoryScore(ch));
  const objective = round1(objectiveProgress(w, participantId));
  const full = k.contribution * contribution + k.trust * ch.trust + k.objective * objective + k.trajectory * trajectory;
  const partial = (k.contribution * contribution + k.trust * ch.trust + k.trajectory * trajectory) / (1 - k.objective);
  return { contribution, trust: round1(ch.trust), trajectory, objective, score: round1(withObjective ? full : partial) };
}

export function nationalSummary(w: WorldState) {
  const servicesAvg = round1(servicesAverage(w));
  const indicators = { economicActivity: w.economicActivity, ...w.indicators };
  const index = (indicators.economicActivity + indicators.employment + (100 - indicators.costOfLiving) + indicators.stability + servicesAvg) / 5;
  const bills = Object.values(w.bills);
  const cases = Object.values(w.cases);
  const characters = Object.values(w.characters);
  return {
    indicators,
    servicesAverage: servicesAvg,
    regions: Object.fromEntries(REGION_IDS.map((r) => [r, w.regions[r].publicServices])),
    treasury: w.treasury,
    reserved: w.reserved,
    lawsEnacted: bills.filter((b) => b.stage === "ENACTED").length,
    programsCompleted: bills.filter((b) => b.program?.status === "DONE").length,
    projectsCompleted: Object.values(w.projects).filter((p) => p.status === "COMPLETED").length,
    crisesResolved: Object.values(w.crises).filter((c) => c.status === "ENDED").length,
    casesGuilty: cases.filter((c) => c.decision === "GUILTY").length,
    casesAcquitted: cases.filter((c) => c.decision === "ACQUITTED").length,
    promisesKept: characters.reduce((s, c) => s + c.promisesKept, 0),
    promisesBroken: characters.reduce((s, c) => s + c.promisesBroken, 0),
    index: round1(index),
    verdict: index >= 65 ? "GOOD" : index >= 50 ? "REGULAR" : "FRAGILE",
  } as const;
}

function ranking(w: WorldState, withObjective: boolean) {
  return Object.keys(w.characters)
    .sort()
    .map((id) => {
      const s = scoreOf(w, id, withObjective);
      const ch = w.characters[id] as Character;
      const def = ch.objective ? objectiveOf(ch.objective) : null;
      return {
        participantId: id,
        office: officeOf(w, id) as Office | null,
        contribution: s.contribution,
        trust: s.trust,
        trajectory: s.trajectory,
        score: s.score,
        // Objetivos secretos só são revelados no fim da partida.
        objective: withObjective && def ? { id: def.id, label: def.label, secret: def.secret, progress: s.objective } : null,
        elections: ch.elections,
        promisesKept: ch.promisesKept,
        promisesBroken: ch.promisesBroken,
      };
    })
    .sort((a, b) => b.score - a.score);
}

/** Resumo do mandato: parcial, sem o objetivo pessoal, para a partida poder continuar sem revelar segredos. */
export function termSummaryEvent(w: WorldState, term: number): EventDraft {
  return { type: "term.summary", visibility: "PUBLIC", payload: { term, national: nationalSummary(w), ranking: ranking(w, false) } };
}

// ---------------------------------------------------------------- fim da partida

export function endMatch(state: MatchState, reason: "VOTE" | "COLLAPSE", now: number): Out {
  const w = state.world;
  const national = nationalSummary(w);
  const verdict = reason === "COLLAPSE" ? "COLLAPSE" : national.verdict;
  const events: EventDraft[] = [
    {
      type: "match.ended",
      visibility: "PUBLIC",
      payload: { reason, verdict, endedAtGameTimeMs: now, term: w.election.term, national, ranking: ranking(w, true) },
    },
    news(
      reason === "COLLAPSE" ? "CRITICISM" : "RESULT",
      reason === "COLLAPSE"
        ? "A sessão terminou em colapso: um indicador crítico ficou abaixo do limite por meses seguidos. Veja as contribuições de cada personagem."
        : "A sala decidiu encerrar a sessão. Veja o resumo final.",
      { type: "match", id: "ended" },
    ),
  ];
  return { state: { ...state, status: "ENDED" }, events };
}

/** Colapso coletivo: estabilidade ou serviços abaixo de 10 por três meses seguidos. */
const sessionCheck: ScheduledHandler = (state, event) => {
  const w = state.world;
  const now = event.dueAtGameTimeMs;
  const month = Math.round(now / GAME_MONTH_MS);
  const stabLow = w.indicators.stability < SESSION.collapseBelow;
  const servLow = servicesAverage(w) < SESSION.collapseBelow;
  const collapse = { stability: stabLow ? w.collapse.stability + 1 : 0, services: servLow ? w.collapse.services + 1 : 0 };
  let next = withWorld(state, { ...w, collapse });
  const events: EventDraft[] = [];

  for (const [key, label] of [["stability", "estabilidade institucional"], ["services", "serviços públicos"]] as const) {
    if (collapse[key] > 0 && collapse[key] < SESSION.collapseMonths) {
      events.push(
        { type: "collapse.risk", visibility: "PUBLIC", payload: { indicator: key, months: collapse[key], limit: SESSION.collapseMonths } },
        news("CRITICISM", `Alerta: ${label} abaixo de ${SESSION.collapseBelow} há ${collapse[key]} mês(es). Com ${SESSION.collapseMonths} meses seguidos, a sessão termina em colapso.`, { type: "session", id: `month-${month}` }),
      );
    }
  }
  if (collapse.stability >= SESSION.collapseMonths || collapse.services >= SESSION.collapseMonths) {
    const ended = endMatch(next, "COLLAPSE", now);
    return { state: ended.state, events: [...events, ...ended.events] };
  }
  if (month < w.termMonths) next = scheduleAt(next, now + GAME_MONTH_MS, "session.check", null, SESSION_CHECK_PRIORITY)[1];
  return { state: next, events };
};

// ---------------------------------------------------------------- votação da sala

/** Abre a votação de continuidade ao fim de um mandato. */
export function openContinuation(state: MatchState, term: number, now: number): Out {
  const closesAtMs = now + SESSION.continuationVoteMonths * GAME_MONTH_MS;
  let next = withWorld(state, { ...state.world, continuation: { term, closesAtMs, votes: {} } });
  next = scheduleAt(next, closesAtMs, "continuation.resolve", { term }, CONTINUATION_PRIORITY)[1];
  return {
    state: next,
    events: [
      { type: "continuation.opened", visibility: "PUBLIC", payload: { term, closesAtGameTimeMs: closesAtMs } },
      news("ANNOUNCEMENT", `Fim do mandato ${term}. A sala decide se continua ou encerra: o jogo segue enquanto isso, e sem maioria por encerrar ele continua.`, { type: "session", id: `term-${term}` }),
    ],
  };
}

function decide(state: MatchState, now: number, atDeadline: boolean): Out {
  const c = state.world.continuation;
  if (!c) return { state, events: [] };
  // Bots não votam: a maioria é contada só entre as pessoas.
  const humans = Object.keys(state.world.characters).filter((id) => !state.bots?.[id]).length;
  const votes = Object.values(c.votes);
  const end = votes.filter((v) => v).length;
  const keep = votes.filter((v) => !v).length;
  const majorityEnd = end * 2 > humans;
  const majorityKeep = keep * 2 > humans;
  if (!majorityEnd && !majorityKeep && !atDeadline) return { state, events: [] };

  const closed = withWorld(state, { ...state.world, continuation: null });
  if (majorityEnd) {
    const ended = endMatch(closed, "VOTE", now);
    return { state: ended.state, events: [{ type: "continuation.decided", visibility: "PUBLIC", payload: { decision: "END" } }, ...ended.events] };
  }
  return {
    state: closed,
    events: [
      { type: "continuation.decided", visibility: "PUBLIC", payload: { decision: "CONTINUE" } },
      news("ANNOUNCEMENT", "A sala decidiu continuar: leis, obras, dívidas, investigações e reputações seguem no novo mandato.", { type: "session", id: `term-${c.term}` }),
    ],
  };
}

export const continuationVoteHandler: CommandHandler<ContinuationVotePayload> = {
  schema: ContinuationVotePayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    if (!w.characters[actorParticipantId]) return reject("FORBIDDEN", "Só jogadores votam.");
    if (!w.continuation) return reject("INVALID_TRANSITION", "Não há votação de continuidade aberta.");
    const withVote = withWorld(state, {
      ...w,
      continuation: { ...w.continuation, votes: { ...w.continuation.votes, [actorParticipantId]: payload.end } },
    });
    const early = decide(withVote, state.clock.gameTimeMs, false);
    return {
      accepted: true,
      state: early.state,
      events: [{ type: "continuation.voted", visibility: "PUBLIC", payload: { participantId: actorParticipantId, end: payload.end } }, ...early.events],
    };
  },
};

const continuationResolve: ScheduledHandler = (state, event) => {
  const { term } = event.payload as { term: number };
  if (!state.world.continuation || state.world.continuation.term !== term) return { state, events: [] };
  return decide(state, event.dueAtGameTimeMs, true);
};

export const sessionCommands = { "continuation.vote": continuationVoteHandler } as const;
export const sessionScheduled = { "session.check": sessionCheck, "continuation.resolve": continuationResolve } as const;

void OFFICES;
