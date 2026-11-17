import { DECK, ELECTION, GAME_MONTH_MS, INFLUENCE, INTEGRITY } from "@republica/config";
import {
  CampaignActPayloadSchema,
  ElectionRegisterPayloadSchema,
  OFFICES,
  PLAYABLE_OFFICES,
  OFFICE_LABELS,
  REGION_IDS,
  type CampaignActPayload,
  type ElectionRegisterPayload,
  type Office,
  type RegionId,
} from "@republica/contracts";
import { cardView, PRIORITY, scheduleAt } from "./game";
import { DECK_PRIORITY } from "./deck";
import { gainInfluence, INTEGRITY_AUDIT_PRIORITY, INTEGRITY_OFFER_PRIORITY } from "./integrity";
import { news } from "./news";
import { nextFloat, nextInt, type RngState } from "./rng";
import type { CommandHandler, EventDraft, HandlerOutcome, MatchState, ScheduledHandler } from "./pipeline";
import { POPULATION_PRIORITY } from "./population";
import { openContinuation, termSummaryEvent, SESSION_CHECK_PRIORITY } from "./summary";
import { deliveriesScore, officeOf, type CandidateKey, type Character, type ElectionState, type Race, type WorldState } from "./world";

interface Out {
  state: MatchState;
  events: EventDraft[];
}

/** Depois de economia (0), população (6) e auditoria (7) no mesmo instante. */
export const ELECTION_PRIORITY = 8;
export const ELECTION_END_PRIORITY = 9;

const withWorld = (state: MatchState, world: WorldState): MatchState => ({ ...state, world });
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round1 = (n: number): number => Math.round(n * 10) / 10;
const reject = (code: Extract<HandlerOutcome, { accepted: false }>["code"], message: string): HandlerOutcome => ({ accepted: false, code, message });
const keyOf = (c: CandidateKey): string => (c.kind === "HUMAN" ? c.participantId : c.id);
const noPoints = (): Record<RegionId, number> => Object.fromEntries(REGION_IDS.map((r) => [r, 0])) as Record<RegionId, number>;

// ---------------------------------------------------------------- calendário

/** Agenda abertura e fechamento das candidaturas e a apuração de um mandato que termina no mês `endMonth`. */
export function scheduleElectionCalendar(state: MatchState, endMonth: number): MatchState {
  let next = state;
  next = scheduleAt(next, (endMonth - ELECTION.candidacyOpensBeforeEndMonths) * GAME_MONTH_MS, "election.open", null, ELECTION_PRIORITY)[1];
  next = scheduleAt(next, (endMonth - ELECTION.candidacyClosesBeforeEndMonths) * GAME_MONTH_MS, "election.close_candidacy", null, ELECTION_PRIORITY)[1];
  next = scheduleAt(next, endMonth * GAME_MONTH_MS, "election.close", null, ELECTION_END_PRIORITY)[1];
  return next;
}

// ---------------------------------------------------------------- nota dos candidatos

interface Components {
  approval: number;
  trust: number;
  deliveries: number;
  campaign: number;
}

export function candidateComponents(w: WorldState, race: Race, c: CandidateKey, region: RegionId): Components {
  if (c.kind === "VIRTUAL") {
    return {
      approval: race.virtualApproval[region],
      trust: ELECTION.virtual.trust,
      deliveries: ELECTION.virtual.deliveries,
      campaign: ELECTION.virtual.campaign,
    };
  }
  const ch = w.characters[c.participantId] as Character;
  return {
    approval: ch.approval[region],
    trust: ch.trust,
    deliveries: deliveriesScore(ch, region),
    campaign: w.election.campaign[c.participantId]?.points[region] ?? 0,
  };
}

/** Nota 0 a 100: 40% aprovação regional, 25% confiança, 25% entregas e promessas, 10% campanha. */
export function candidateScore(w: WorldState, race: Race, c: CandidateKey, region: RegionId): number {
  const x = candidateComponents(w, race, c, region);
  const k = ELECTION.weights;
  return k.approval * x.approval + k.trust * x.trust + k.deliveries * x.deliveries + k.campaign * x.campaign;
}

/** Conversão probabilística (softmax) das notas em chance de voto. */
export function voteShares(w: WorldState, race: Race, region: RegionId): number[] {
  const scores = race.candidates.map((c) => candidateScore(w, race, c, region));
  const max = Math.max(...scores);
  const exp = scores.map((s) => Math.exp((s - max) / ELECTION.temperature));
  const sum = exp.reduce((a, b) => a + b, 0);
  return exp.map((e) => e / sum);
}

// ---------------------------------------------------------------- abertura e inscrição

const electionOpen: ScheduledHandler = (state, event) => {
  const w = state.world;
  const closesAt = (w.termMonths - ELECTION.candidacyClosesBeforeEndMonths) * GAME_MONTH_MS;
  const next = withWorld(state, { ...w, election: { ...w.election, phase: "CANDIDACY", candidacies: {} } });
  return {
    state: next,
    events: [
      { type: "election.opened", visibility: "PUBLIC", payload: { term: w.election.term, candidacyClosesAtGameTimeMs: closesAt, endsAtGameTimeMs: w.termMonths * GAME_MONTH_MS } },
      news(
        "ANNOUNCEMENT",
        `Abriu o prazo de candidaturas do mandato ${w.election.term}. Cada personagem escolhe um cargo disputável; o governo segue funcionando normalmente.`,
        { type: "election", id: `term-${w.election.term}` },
      ),
    ],
  };
};

export const electionRegisterHandler: CommandHandler<ElectionRegisterPayload> = {
  schema: ElectionRegisterPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const me = w.characters[actorParticipantId];
    if (!me) return reject("FORBIDDEN", "Só jogadores com personagem se candidatam.");
    if (w.election.phase !== "CANDIDACY") return reject("INVALID_TRANSITION", "Não há prazo de candidaturas aberto agora.");
    if (!PLAYABLE_OFFICES.includes(payload.office)) return reject("FORBIDDEN", "Ministros são nomeados, não eleitos. Escolha outro cargo.");
    const until = me.candidacyRestrictedUntilMs;
    if (until !== null && until > state.clock.gameTimeMs) {
      const left = Math.ceil((until - state.clock.gameTimeMs) / GAME_MONTH_MS);
      return reject("FORBIDDEN", `Sua candidatura está restrita por mais ${left} ${left === 1 ? "mês" : "meses"}, após uma decisão do colegiado.`);
    }
    const next = withWorld(state, {
      ...w,
      election: { ...w.election, candidacies: { ...w.election.candidacies, [actorParticipantId]: payload.office } },
    });
    return {
      accepted: true,
      state: next,
      events: [
        { type: "candidacy.registered", visibility: "PUBLIC", payload: { participantId: actorParticipantId, office: payload.office, term: w.election.term } },
        news("ANNOUNCEMENT", `Candidatura registrada para ${OFFICE_LABELS[payload.office]}.`, { type: "election", id: `term-${w.election.term}` }),
      ],
    };
  },
};

// ---------------------------------------------------------------- fechamento das candidaturas

const candidacyClose: ScheduledHandler = (state, event) => {
  const w = state.world;
  const now = event.dueAtGameTimeMs;
  const events: EventDraft[] = [];
  let rng: RngState = state.rng;

  const humans = Object.keys(w.characters).sort();
  const restricted = humans.filter((id) => {
    const until = (w.characters[id] as Character).candidacyRestrictedUntilMs;
    return until !== null && until > now;
  });
  const autoRegistered: string[] = [];
  const candidacies: Record<string, Office> = {};
  for (const id of humans) {
    if (restricted.includes(id)) continue;
    const chosen = w.election.candidacies[id];
    if (chosen) candidacies[id] = chosen;
    else {
      // Quem não escolheu tenta continuar no cargo atual.
      const current = officeOf(w, id);
      if (current && PLAYABLE_OFFICES.includes(current)) {
        candidacies[id] = current;
        autoRegistered.push(id);
      }
    }
  }

  // Só cargos de jogador vão a voto; ministérios seguem nomeados (agentes do governo).
  const races: Race[] = PLAYABLE_OFFICES.map((office) => {
    const virtualApproval = {} as Record<RegionId, number>;
    // Força do adversário na disputa toda (a variação por região se anula na média).
    const v = ELECTION.virtual;
    const [swingDraw, afterSwing] = nextInt(rng, 2 * v.raceSwing + 1);
    rng = afterSwing;
    const base = v.approvalBase + swingDraw - v.raceSwing;
    for (const r of REGION_IDS) {
      const [draw, next] = nextInt(rng, 2 * v.approvalSpread + 1);
      rng = next;
      virtualApproval[r] = clamp(base + draw - v.approvalSpread, 0, 100);
    }
    const candidates: CandidateKey[] = humans
      .filter((id) => candidacies[id] === office)
      .map((id) => ({ kind: "HUMAN", participantId: id }) as CandidateKey);
    // Todo cargo tem ao menos um candidato virtual: o candidato humano pode perder.
    candidates.push({ kind: "VIRTUAL", id: `virtual:${office}:${w.election.term}` });
    return { office, candidates, virtualApproval };
  });

  const campaign: ElectionState["campaign"] = {};
  for (const id of Object.keys(candidacies)) campaign[id] = { points: noPoints(), units: ELECTION.initialCampaignUnits };

  let next = withWorld({ ...state, rng }, { ...w, election: { ...w.election, phase: "CAMPAIGN", candidacies, races, campaign } });
  for (const [i, offset] of ELECTION.pollsBeforeEndMonths.entries()) {
    next = scheduleAt(next, (w.termMonths - offset) * GAME_MONTH_MS, "election.poll", { index: i }, ELECTION_PRIORITY)[1];
  }

  events.push({
    type: "election.candidacies_closed",
    visibility: "PUBLIC",
    payload: {
      term: w.election.term,
      races: races.map((r) => ({
        office: r.office,
        candidates: r.candidates.map((c) => (c.kind === "HUMAN" ? { kind: "HUMAN", participantId: c.participantId } : { kind: "VIRTUAL", id: c.id })),
      })),
      autoRegistered,
      restricted,
    },
  });
  events.push(
    news(
      "ANNOUNCEMENT",
      `Candidaturas encerradas. Começa a campanha: cada cargo tem ao menos um candidato virtual, e pesquisas com margem de erro saem todo mês.${
        restricted.length > 0 ? ` ${restricted.length} personagem(ns) com candidatura restrita não concorrem e receberão outro cargo.` : ""
      }`,
      { type: "election", id: `term-${w.election.term}` },
    ),
  );
  for (const id of Object.keys(campaign)) events.push(unitsEvent(id, ELECTION.initialCampaignUnits));
  return { state: next, events };
};

const unitsEvent = (participantId: string, units: number): EventDraft => ({
  type: "campaign.units",
  visibility: "PARTICIPANT",
  audienceIds: [participantId],
  payload: { units },
});

// ---------------------------------------------------------------- campanha

export const campaignActHandler: CommandHandler<CampaignActPayload> = {
  schema: CampaignActPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    if (w.election.phase !== "CAMPAIGN") return reject("INVALID_TRANSITION", "A campanha ainda não começou ou já terminou.");
    const mine = w.election.campaign[actorParticipantId];
    if (!mine) return reject("FORBIDDEN", "Só quem concorre faz campanha.");
    const c = ELECTION.campaign;
    const cost = payload.action === "RALLY" ? c.rallyCost : c.mediaCost;
    if (payload.action === "RALLY" && !payload.region) return reject("INVALID_PAYLOAD", "Escolha a região do ato de campanha.");
    if (payload.action === "MEDIA" && payload.region) return reject("INVALID_PAYLOAD", "A campanha na mídia é nacional: não escolha região.");
    if (mine.units < cost) {
      return reject("INSUFFICIENT_FUNDS", `Recursos de campanha insuficientes: a ação custa ${cost} e você tem ${mine.units}. Chegam mais a cada mês de campanha.`);
    }
    const points = { ...mine.points };
    if (payload.action === "RALLY") {
      const r = payload.region as RegionId;
      points[r] = clamp(points[r] + c.rallyPoints, 0, 100);
    } else {
      for (const r of REGION_IDS) points[r] = clamp(points[r] + c.mediaPoints, 0, 100);
    }
    const units = mine.units - cost;
    const next = withWorld(state, {
      ...w,
      election: { ...w.election, campaign: { ...w.election.campaign, [actorParticipantId]: { points, units } } },
    });
    return {
      accepted: true,
      state: next,
      events: [
        { type: "campaign.acted", visibility: "PUBLIC", payload: { participantId: actorParticipantId, action: payload.action, region: payload.region ?? null } },
        unitsEvent(actorParticipantId, units),
      ],
    };
  },
};

// ---------------------------------------------------------------- pesquisas

const electionPoll: ScheduledHandler = (state) => {
  const w = state.world;
  if (w.election.phase !== "CAMPAIGN") return { state, events: [] };
  let rng = state.rng;
  const margin = ELECTION.pollMarginPoints;

  const races = w.election.races.map((race) => {
    // Média das chances regionais, com ruído dentro da margem divulgada. Não usa nada privado.
    const avg = race.candidates.map(() => 0);
    for (const r of REGION_IDS) voteShares(w, race, r).forEach((s, i) => (avg[i] = (avg[i] as number) + s / REGION_IDS.length));
    const noisy = avg.map((s) => {
      const [draw, next] = nextInt(rng, margin * 20 + 1);
      rng = next;
      return Math.max(0.1, s * 100 + (draw - margin * 10) / 10);
    });
    const total = noisy.reduce((a, b) => a + b, 0);
    return {
      office: race.office,
      estimates: race.candidates.map((c, i) => ({ candidate: c, estimate: round1(((noisy[i] as number) / total) * 100) })),
    };
  });

  // Mais recursos de campanha a cada mês.
  const campaign = { ...w.election.campaign };
  const unitEvents: EventDraft[] = [];
  for (const [id, c] of Object.entries(campaign)) {
    campaign[id] = { ...c, units: c.units + ELECTION.monthlyCampaignUnits };
    unitEvents.push(unitsEvent(id, c.units + ELECTION.monthlyCampaignUnits));
  }
  const next = withWorld({ ...state, rng }, { ...w, election: { ...w.election, campaign } });
  return {
    state: next,
    events: [
      { type: "election.poll", visibility: "PUBLIC", payload: { term: w.election.term, races, marginPoints: margin } },
      news(
        "ANNOUNCEMENT",
        `Pesquisa eleitoral publicada. São estimativas com margem de erro de ${margin} pontos, não o resultado: a apuração é ao fim do mandato.`,
        { type: "election", id: `term-${w.election.term}` },
      ),
      ...unitEvents,
    ],
  };
};

// ---------------------------------------------------------------- apuração

interface RaceResult {
  office: Office;
  totals: { candidate: CandidateKey; votes: number; byRegion: Record<RegionId, number> }[];
  winner: CandidateKey;
  tieBreak: null | "TRUST" | "DELIVERIES" | "DRAW";
}

function countRace(state: MatchState, race: Race): { result: RaceResult; rng: RngState } {
  const w = state.world;
  let rng = state.rng;
  const totals = race.candidates.map((candidate) => ({
    candidate,
    votes: 0,
    byRegion: Object.fromEntries(REGION_IDS.map((r) => [r, 0])) as Record<RegionId, number>,
  }));
  for (const region of REGION_IDS) {
    const shares = voteShares(w, race, region);
    for (let v = 0; v < ELECTION.votersPerRegion; v++) {
      const [f, next] = nextFloat(rng);
      rng = next;
      let acc = 0;
      let pick = shares.length - 1;
      for (let i = 0; i < shares.length; i++) {
        acc += shares[i] as number;
        if (f < acc) {
          pick = i;
          break;
        }
      }
      const t = totals[pick]!;
      t.votes++;
      t.byRegion[region]++;
    }
  }

  const top = Math.max(...totals.map((t) => t.votes));
  const trustOf = (c: CandidateKey) => (c.kind === "HUMAN" ? (w.characters[c.participantId] as Character).trust : ELECTION.virtual.trust);
  const delOf = (c: CandidateKey) =>
    c.kind === "HUMAN"
      ? REGION_IDS.reduce((s, r) => s + deliveriesScore(w.characters[c.participantId] as Character, r), 0) / REGION_IDS.length
      : ELECTION.virtual.deliveries;
  const broken = breakTie(
    totals.filter((t) => t.votes === top).map((t) => t.candidate),
    trustOf,
    delOf,
    rng,
  );
  return { result: { office: race.office, totals, winner: broken.winner, tieBreak: broken.tieBreak }, rng: broken.rng };
}

/**
 * Desempate (02-SISTEMAS, seção 13): maior confiança pública, depois maior pontuação de
 * entregas, depois sorteio auditável com a semente. Só consome o RNG no sorteio.
 */
export function breakTie<T>(
  tied: readonly T[],
  trustOf: (t: T) => number,
  deliveriesOf: (t: T) => number,
  rng: RngState,
): { winner: T; tieBreak: null | "TRUST" | "DELIVERIES" | "DRAW"; rng: RngState } {
  let pool = [...tied];
  let tieBreak: null | "TRUST" | "DELIVERIES" | "DRAW" = null;
  if (pool.length > 1) {
    const best = Math.max(...pool.map(trustOf));
    const next = pool.filter((c) => trustOf(c) === best);
    if (next.length < pool.length) {
      pool = next;
      tieBreak = "TRUST";
    }
  }
  if (pool.length > 1) {
    const best = Math.max(...pool.map(deliveriesOf));
    const next = pool.filter((c) => deliveriesOf(c) === best);
    if (next.length < pool.length) {
      pool = next;
      tieBreak = "DELIVERIES";
    }
  }
  let out = rng;
  if (pool.length > 1) {
    const [i, nextRng] = nextInt(rng, pool.length);
    out = nextRng;
    pool = [pool[i] as T];
    tieBreak = "DRAW";
  }
  return { winner: pool[0] as T, tieBreak, rng: out };
}

/**
 * Redistribuição por matching bipartido (02-SISTEMAS, seção 14): enumera todas as
 * atribuições completas válidas e sorteia uma com a semente. Nunca é guloso, para
 * não deixar o último jogador sem opção. Sem atribuição válida, relaxa a exclusão.
 */
export function matchOffices(
  humans: { participantId: string; exclude: Office }[],
  remaining: readonly Office[],
  rng: RngState,
): { assignment: Map<string, Office>; rng: RngState; relaxed: boolean } {
  const enumerate = (respectExclusion: boolean): Map<string, Office>[] => {
    const out: Map<string, Office>[] = [];
    const used = new Set<Office>();
    const current: [string, Office][] = [];
    const go = (i: number) => {
      if (i === humans.length) {
        out.push(new Map(current));
        return;
      }
      const h = humans[i]!;
      for (const o of remaining) {
        if (used.has(o) || (respectExclusion && o === h.exclude)) continue;
        used.add(o);
        current.push([h.participantId, o]);
        go(i + 1);
        current.pop();
        used.delete(o);
      }
    };
    go(0);
    return out;
  };
  let options = enumerate(true);
  let relaxed = false;
  if (options.length === 0) {
    options = enumerate(false);
    relaxed = true;
  }
  if (options.length === 0) return { assignment: new Map(), rng, relaxed };
  const [i, next] = nextInt(rng, options.length);
  return { assignment: options[i] as Map<string, Office>, rng: next, relaxed };
}

const electionClose: ScheduledHandler = (state, event) => {
  const w = state.world;
  const now = event.dueAtGameTimeMs;
  if (w.election.phase !== "CAMPAIGN") return { state, events: [] };
  const events: EventDraft[] = [];

  // 1. Apurar cada cargo.
  let next = state;
  const results: RaceResult[] = [];
  for (const race of w.election.races) {
    const r = countRace(next, race);
    next = { ...next, rng: r.rng };
    results.push(r.result);
  }

  // 2. Vencedores humanos ficam nos cargos que ganharam.
  const humans = Object.keys(w.characters).sort();
  const fixed = new Map<string, Office>();
  for (const r of results) if (r.winner.kind === "HUMAN") fixed.set(r.winner.participantId, r.office);

  // 3-5. Derrotados e quem não concorreu entram no matching, sem o cargo que disputaram.
  const taken = new Set<Office>(fixed.values());
  const remaining = PLAYABLE_OFFICES.filter((o) => !taken.has(o));
  const pool = humans
    .filter((id) => !fixed.has(id))
    .map((id) => ({ participantId: id, exclude: (w.election.candidacies[id] ?? officeOf(w, id) ?? "PRESIDENT") as Office }));
  const matched = matchOffices(pool, remaining, next.rng);
  next = { ...next, rng: matched.rng };

  // 6. Novos ocupantes: humanos vencedores, humanos sorteados e vencedores virtuais nos demais.
  const holders = {} as Record<Office, { kind: "HUMAN"; participantId: string } | { kind: "VIRTUAL" }>;
  for (const o of OFFICES) holders[o] = { kind: "VIRTUAL" };
  for (const [id, o] of fixed) holders[o] = { kind: "HUMAN", participantId: id };
  for (const [id, o] of matched.assignment) holders[o] = { kind: "HUMAN", participantId: id };

  const before = w.offices;
  const offices = { ...w.offices };
  for (const o of OFFICES) offices[o] = { ...before[o], holder: holders[o] };

  // 7. Obras e cartas pertencem ao cargo e ao país: continuam com o novo ocupante.
  const projects = { ...w.projects };
  for (const p of Object.values(projects)) {
    if (p.status !== "ACTIVE") continue;
    const h = holders[p.executorOffice];
    projects[p.id] = { ...p, executorParticipantId: h.kind === "HUMAN" ? h.participantId : `virtual:${p.executorOffice}` };
  }
  let world: WorldState = { ...w, offices, projects };
  const handoff = transferCards(withWorld(next, world), before, holders, now);
  next = handoff.state;

  // Trajetória eleitoral: quem concorreu e quem venceu.
  const characters = { ...next.world.characters };
  for (const id of Object.keys(w.election.campaign)) {
    const ch = characters[id];
    if (!ch) continue;
    characters[id] = { ...ch, elections: { ran: ch.elections.ran + 1, won: ch.elections.won + (fixed.has(id) ? 1 : 0) } };
  }
  next = withWorld(next, { ...next.world, characters });
  // Vencer a eleição dá capital político.
  for (const id of [...fixed.keys()].sort()) {
    const g = gainInfluence(next, id, INFLUENCE.electionWon);
    next = g.state;
    events.push(...g.events);
  }

  // 8. Novo mandato.
  const length = w.termMonths - Math.round(w.election.termStartMs / GAME_MONTH_MS);
  const newEnd = w.termMonths + length;
  const term = w.election.term + 1;
  next = withWorld(next, {
    ...next.world,
    termMonths: newEnd,
    election: { term, phase: "GOVERNMENT", candidacies: {}, races: [], campaign: {}, termStartMs: now },
  });
  next = scheduleNextTerm(next, w.termMonths, newEnd, term);

  // Eventos públicos.
  const winnersText = results
    .map((r) => `${OFFICE_LABELS[r.office]}: ${r.winner.kind === "HUMAN" ? "um jogador" : "candidato virtual"}`)
    .join("; ");
  events.push({
    type: "election.closed",
    visibility: "PUBLIC",
    payload: {
      term: w.election.term,
      races: results.map((r) => ({ office: r.office, totals: r.totals, winner: r.winner, tieBreak: r.tieBreak })),
      relaxedMatching: matched.relaxed,
    },
  });
  for (const o of OFFICES) {
    const h = holders[o];
    events.push({
      type: "office.assigned",
      visibility: "PUBLIC",
      payload: {
        office: o,
        occupant: h.kind === "HUMAN" ? { kind: "HUMAN", participantId: h.participantId, characterId: `character:${h.participantId}` } : { kind: "VIRTUAL", characterId: `character:virtual:${o}` },
      },
    });
  }
  events.push({ type: "term.started", visibility: "PUBLIC", payload: { term, startedAtGameTimeMs: now, endsAtGameTimeMs: newEnd * GAME_MONTH_MS } });
  events.push(
    news(
      "RESULT",
      `Apuração do mandato ${w.election.term} concluída. Vencedores: ${winnersText}. Quem perdeu continua no jogo em outro cargo; obras, leis e investigações seguem com o país.${
        matched.relaxed ? " Um personagem ficou no cargo que disputou por falta de outra opção." : ""
      }`,
      { type: "election", id: `term-${w.election.term}` },
    ),
  );
  events.push(...handoff.events);
  // Resumo do mandato (parcial, sem o objetivo pessoal) e votação da sala para continuar ou encerrar.
  events.push(termSummaryEvent(next.world, w.election.term));
  const cont = openContinuation(next, w.election.term, now);
  next = cont.state;
  events.push(...cont.events);
  return { state: next, events };
};

/** Cartas pendentes seguem o cargo: o novo ocupante humano recebe a carta; sem humano, ela é encerrada. */
function transferCards(
  start: MatchState,
  before: WorldState["offices"],
  holders: Record<Office, { kind: "HUMAN"; participantId: string } | { kind: "VIRTUAL" }>,
  now: number,
): Out {
  let state = start;
  const events: EventDraft[] = [];
  for (const card of Object.values(start.world.cards)) {
    if (card.status !== "PENDING" && card.status !== "QUEUED") continue;
    const oldHolder = before[card.recipientOffice].holder;
    const newHolder = holders[card.recipientOffice];
    if (oldHolder.kind === "HUMAN" && newHolder.kind === "HUMAN" && oldHolder.participantId === newHolder.participantId) continue;

    const cards = { ...state.world.cards };
    if (card.status === "PENDING") {
      events.push({
        type: "card.voided",
        visibility: "PARTICIPANT",
        audienceIds: [card.recipientParticipantId],
        payload: { cardId: card.id, reason: "Mudança de cargo na sucessão." },
      });
    }
    if (newHolder.kind !== "HUMAN") {
      cards[card.id] = { ...card, status: "VOID" };
      state = withWorld(state, { ...state.world, cards });
    } else if (card.status === "QUEUED") {
      cards[card.id] = { ...card, recipientParticipantId: newHolder.participantId };
      state = withWorld(state, { ...state.world, cards });
    } else {
      // A carta do cargo passa ao novo ocupante, com o mesmo prazo.
      const n = state.world.counters.card + 1;
      const moved = { ...card, id: `card-${n}`, recipientParticipantId: newHolder.participantId };
      cards[card.id] = { ...card, status: "VOID" };
      cards[moved.id] = moved;
      state = withWorld(state, { ...state.world, cards, counters: { ...state.world.counters, card: n } });
      if (card.expiresAtMs > now) state = scheduleAt(state, card.expiresAtMs, "card.expire", { cardId: moved.id }, PRIORITY.expire)[1];
      events.push({ type: "card.delivered", visibility: "PARTICIPANT", audienceIds: [newHolder.participantId], gameTimeMs: now, payload: cardView(moved) });
    }
  }
  return { state, events };
}

/** Continua economia, população, fiscalização, propostas reservadas e a próxima eleição. */
function scheduleNextTerm(state: MatchState, oldEnd: number, newEnd: number, term: number): MatchState {
  let next = state;
  const first = (oldEnd + 1) * GAME_MONTH_MS;
  next = scheduleAt(next, first, "economy.monthly", null, PRIORITY.economy)[1];
  next = scheduleAt(next, first, "population.update", null, POPULATION_PRIORITY)[1];
  next = scheduleAt(next, first, "integrity.audit", null, INTEGRITY_AUDIT_PRIORITY)[1];
  next = scheduleAt(next, (oldEnd + INTEGRITY.offerEveryMonths) * GAME_MONTH_MS, "scheme.offer", { index: term }, INTEGRITY_OFFER_PRIORITY)[1];
  next = scheduleAt(next, first, "session.check", null, SESSION_CHECK_PRIORITY)[1];
  if (next.world.recurringCards) {
    next = scheduleAt(next, first, "deck.deal", null, DECK_PRIORITY)[1];
    next = scheduleAt(next, (oldEnd + DECK.crisisEveryMonths) * GAME_MONTH_MS, "crisis.wave", { index: term }, PRIORITY.crisis)[1];
  }
  return scheduleElectionCalendar(next, newEnd);
}

export const electionCommands = {
  "election.register": electionRegisterHandler,
  "campaign.act": campaignActHandler,
} as const;

export const electionScheduled = {
  "election.open": electionOpen,
  "election.close_candidacy": candidacyClose,
  "election.poll": electionPoll,
  "election.close": electionClose,
} as const;

