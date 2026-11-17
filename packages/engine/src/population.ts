import { COMMUNICATION, GAME_MONTH_MS, POPULATION } from "@republica/config";
import {
  FeedPublishPayloadSchema,
  OFFICE_LABELS,
  PROFILE_LABELS,
  PROFILES,
  REGION_IDS,
  REGION_LABELS,
  type FeedPublishPayload,
  type Indicator,
  type Profile,
  type RegionId,
} from "@republica/contracts";
import { scheduleAt } from "./game";
import { news } from "./news";
import type { CommandHandler, EventDraft, MatchState, ScheduledHandler } from "./pipeline";
import { taxConditionsPenalty } from "./taxes";
import { clampIndicator, officeOf, type Bill, type Character, type PromiseRecord, type WorldState } from "./world";

interface Out {
  state: MatchState;
  events: EventDraft[];
}

const withWorld = (state: MatchState, world: WorldState): MatchState => ({ ...state, world });
const round2 = (n: number): number => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const months = (n: number): string => `${n} ${n === 1 ? "mês" : "meses"}`;

/** Depois de tudo o que acontece no mesmo instante. */
export const POPULATION_PRIORITY = 6;

// ---------------------------------------------------------------- indicadores nacionais

type NationalIndicator = Indicator;

export function readIndicator(w: WorldState, indicator: NationalIndicator): number {
  return indicator === "economicActivity" ? w.economicActivity : w.indicators[indicator];
}

export function changeIndicator(
  state: MatchState,
  indicator: NationalIndicator,
  delta: number,
  cause: { type: string; id: string },
): { state: MatchState; events: EventDraft[] } {
  const w = state.world;
  const before = readIndicator(w, indicator);
  const after = clampIndicator(before + delta);
  if (after === before) return { state, events: [] };
  const world: WorldState =
    indicator === "economicActivity" ? { ...w, economicActivity: after } : { ...w, indicators: { ...w.indicators, [indicator]: after } };
  return {
    state: withWorld(state, world),
    events: [{ type: "indicator.updated", visibility: "PUBLIC", payload: { indicator, before, after, delta: after - before, cause } }],
  };
}

// ---------------------------------------------------------------- crédito de leis

/**
 * Distribuição de crédito (02-SISTEMAS, seção 10): autor 35%, executor 35%,
 * apoiadores 30% divididos. Falta categoria: redistribui proporcionalmente.
 * Quem acumula funções soma participações.
 */
export function creditShares(bill: Pick<Bill, "authorParticipantId" | "executorParticipantId" | "supporters">): { participantId: string; share: number }[] {
  const parts: { who: string[]; weight: number }[] = [
    { who: [bill.authorParticipantId], weight: POPULATION.credit.author },
    { who: bill.executorParticipantId ? [bill.executorParticipantId] : [], weight: POPULATION.credit.executor },
    { who: bill.supporters, weight: POPULATION.credit.supporters },
  ].filter((p) => p.who.length > 0);
  const total = parts.reduce((s, p) => s + p.weight, 0);
  const out = new Map<string, number>();
  for (const p of parts) {
    for (const id of p.who) out.set(id, (out.get(id) ?? 0) + p.weight / total / p.who.length);
  }
  return [...out].map(([participantId, share]) => ({ participantId, share }));
}

// ---------------------------------------------------------------- avaliação

/** Nota 0 a 100 de cada perfil numa região. Serviços misturam a região e a média nacional. */
export function profileScores(w: WorldState, region: RegionId): Record<Profile, number> {
  const nationalServices = REGION_IDS.reduce((s, r) => s + w.regions[r].publicServices, 0) / REGION_IDS.length;
  const services = POPULATION.regionalShare * w.regions[region].publicServices + (1 - POPULATION.regionalShare) * nationalServices;
  return {
    WORK_INCOME: (w.indicators.employment + (100 - w.indicators.costOfLiving)) / 2,
    BUSINESS: w.economicActivity,
    SERVICES: services,
    INTEGRITY: w.indicators.stability,
  };
}

export function regionConditions(w: WorldState, region: RegionId): number {
  const scores = profileScores(w, region);
  const weights = POPULATION.profileWeights[region] as readonly number[];
  return PROFILES.reduce((sum, p, i) => sum + (weights[i] as number) * scores[p], 0);
}

export function evaluation(w: WorldState, c: Character, region: RegionId): number {
  const results = clamp(50 + c.attributed[region] * POPULATION.attributedScale, 0, 100);
  const k = POPULATION.weights;
  // Impostos acima do neutro pesam nas condições percebidas (renda em todo o país; estadual na região).
  const conditions = clamp(regionConditions(w, region) - taxConditionsPenalty(w, region), 0, 100);
  return k.conditions * conditions + k.trust * c.trust + k.attributed * results;
}

export const overallApproval = (c: Character): number =>
  round2(REGION_IDS.reduce((s, r) => s + c.approval[r], 0) / REGION_IDS.length);

/** Perfil que mais pesa na nota de uma região, para as reações em modelo de texto. */
function dominantProfile(region: RegionId): Profile {
  const weights = POPULATION.profileWeights[region] as readonly number[];
  let best = 0;
  weights.forEach((w, i) => {
    if (w > (weights[best] as number)) best = i;
  });
  return PROFILES[best] as Profile;
}

// ---------------------------------------------------------------- atualização mensal

export const populationUpdate: ScheduledHandler = (state, event) => {
  const w = state.world;
  const month = Math.round(event.dueAtGameTimeMs / GAME_MONTH_MS);
  const characters: Record<string, Character> = {};
  const events: EventDraft[] = [];
  const nameOf = (id: string) => {
    const office = officeOf(w, id);
    return office ? `o ${OFFICE_LABELS[office]}` : "o jogador";
  };

  const conditions = Object.fromEntries(REGION_IDS.map((r) => [r, round2(regionConditions(w, r))])) as Record<RegionId, number>;
  const summaries: unknown[] = [];
  const reactions: EventDraft[] = [];

  for (const [id, c] of Object.entries(w.characters)) {
    const approval = { ...c.approval };
    const attributed = { ...c.attributed };
    for (const r of REGION_IDS) {
      approval[r] = round2(POPULATION.approvalRetention * c.approval[r] + (1 - POPULATION.approvalRetention) * evaluation(w, c, r));
      attributed[r] = round2(c.attributed[r] * POPULATION.attributedDecay);
    }
    let next: Character = { ...c, approval, attributed };
    const overall = overallApproval(next);
    const swing = round2(overall - c.lastReactedApproval);
    if (Math.abs(swing) >= COMMUNICATION.reactionThreshold) {
      const cause = c.lastCause;
      // Reação por modelo, sempre apontando para um fato que existe e para a pesquisa do mês.
      const best = REGION_IDS.reduce((a, r) => (Math.abs(approval[r] - c.approval[r]) > Math.abs(approval[a] - c.approval[a]) ? r : a), REGION_IDS[0] as RegionId);
      const profile = PROFILE_LABELS[dominantProfile(best)];
      reactions.push(
        news(
          swing > 0 ? "PRAISE" : "CRITICISM",
          `Pesquisa do ${month}º mês: a aprovação d${nameOf(id)} ${swing > 0 ? "subiu" : "caiu"} para ${overall}%${
            cause ? `, após "${cause.title}"` : ""
          }. A mudança foi mais forte entre quem prioriza ${profile} na região ${REGION_LABELS[best]}.`,
          { type: "population", id: `month-${month}` },
        ),
      );
      next = { ...next, lastReactedApproval: overall };
    }
    characters[id] = next;
    summaries.push({
      participantId: id,
      trust: next.trust,
      approval: overall,
      approvalByRegion: next.approval,
      promisesKept: next.promisesKept,
      promisesBroken: next.promisesBroken,
    });
  }

  events.push({
    type: "population.updated",
    visibility: "PUBLIC",
    payload: {
      month,
      indicators: { economicActivity: w.economicActivity, ...w.indicators },
      conditions,
      characters: summaries,
    },
  });
  events.push(...reactions);

  let next = withWorld(state, { ...w, characters });
  if (month < w.termMonths) {
    next = scheduleAt(next, event.dueAtGameTimeMs + GAME_MONTH_MS, "population.update", null, POPULATION_PRIORITY)[1];
  }
  return { state: next, events };
};

// ---------------------------------------------------------------- comunicados e promessas

type Subject =
  | { type: "bill"; id: string; title: string; involved: boolean; outcome: "GOOD" | "BAD"; open: boolean }
  | { type: "project"; id: string; title: string; involved: boolean; outcome: "GOOD" | "BAD"; open: boolean };

function findSubject(w: WorldState, actor: string, p: FeedPublishPayload): Subject | null {
  if (p.subjectType === "bill") {
    const b = w.bills[p.subjectId];
    if (!b) return null;
    const involved = b.authorParticipantId === actor || b.executorParticipantId === actor || b.supporters.includes(actor);
    const bad = b.stage === "VETOED" || b.stage === "REJECTED" || b.stage === "ARCHIVED";
    const open = !["ENACTED", "VETOED", "REJECTED", "ARCHIVED"].includes(b.stage);
    return { type: "bill", id: b.id, title: b.title, involved, outcome: bad ? "BAD" : "GOOD", open };
  }
  const pr = w.projects[p.subjectId];
  if (!pr) return null;
  const bad = pr.status === "CANCELLED" || pr.status === "SUSPENDED";
  return {
    type: "project",
    id: pr.id,
    title: pr.title,
    involved: pr.executorParticipantId === actor,
    outcome: bad ? "BAD" : "GOOD",
    open: pr.status === "ACTIVE",
  };
}

export const feedPublishHandler: CommandHandler<FeedPublishPayload> = {
  schema: FeedPublishPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const me = w.characters[actorParticipantId];
    if (!me) return { accepted: false, code: "FORBIDDEN", message: "Só jogadores com personagem publicam comunicados." };
    const subject = findSubject(w, actorParticipantId, payload);
    if (!subject) return { accepted: false, code: "INVALID_PAYLOAD", message: "Esse fato não existe ou não é público." };
    if (!subject.involved) {
      return { accepted: false, code: "FORBIDDEN", message: "Você não participou deste fato, então não pode falar por ele." };
    }

    const now = state.clock.gameTimeMs;
    const cooldownMs = COMMUNICATION.cooldownRealSeconds * 1000 * state.clock.speedMultiplier;
    const last = me.communications.at(-1);
    if (last && now - last.atMs < cooldownMs) {
      const wait = Math.ceil((cooldownMs - (now - last.atMs)) / state.clock.speedMultiplier / 1000);
      return { accepted: false, code: "RATE_LIMITED", message: `Espere cerca de ${wait} segundos para o próximo comunicado.` };
    }
    const monthIndex = Math.floor(now / GAME_MONTH_MS);
    if (me.communications.filter((c) => Math.floor(c.atMs / GAME_MONTH_MS) === monthIndex).length >= COMMUNICATION.perMonth) {
      return { accepted: false, code: "RATE_LIMITED", message: `Limite de ${COMMUNICATION.perMonth} comunicados por mês do jogo atingido.` };
    }

    const subjectKey = `${payload.template}:${subject.type}:${subject.id}`;
    let next = state;
    const events: EventDraft[] = [];
    let trustDelta = 0;
    let text: string;

    if (payload.template === "EXPLAIN") {
      const repeats = me.communications.filter((c) => c.subjectKey === subjectKey).length;
      const factor = Math.pow(COMMUNICATION.repeatFactor, repeats);
      // Explicar não anula resultado ruim: só fato favorável rende confiança.
      trustDelta = subject.outcome === "GOOD" ? round2(COMMUNICATION.explainTrust * factor) : 0;
      text =
        subject.outcome === "GOOD"
          ? `Comunicado: o responsável explica "${subject.title}" e presta contas à população.`
          : `Comunicado: o responsável se pronuncia sobre "${subject.title}". O resultado, porém, não mudou.`;
    } else {
      if (!payload.deadlineMonths) {
        return { accepted: false, code: "INVALID_PAYLOAD", message: "Escolha o prazo da promessa." };
      }
      if (!subject.open) {
        return { accepted: false, code: "INVALID_TRANSITION", message: "Só dá para prometer algo que ainda está em andamento." };
      }
      const pending = Object.values(w.promises).filter((p) => p.authorParticipantId === actorParticipantId && p.status === "PENDING");
      if (pending.length >= COMMUNICATION.maxPendingPromises) {
        return { accepted: false, code: "INVALID_TRANSITION", message: `Você já tem ${pending.length} promessas em aberto (limite: ${COMMUNICATION.maxPendingPromises}).` };
      }
      if (pending.some((p) => p.subjectId === subject.id)) {
        return { accepted: false, code: "INVALID_TRANSITION", message: "Você já prometeu isto e a promessa ainda está em aberto." };
      }
      const n = w.counters.promise + 1;
      const id = `promise-${n}`;
      const deadlineMs = now + payload.deadlineMonths * GAME_MONTH_MS;
      const record: PromiseRecord = {
        id,
        authorParticipantId: actorParticipantId,
        kind: subject.type === "bill" ? "BILL_ENACTED" : "PROJECT_DONE",
        subjectId: subject.id,
        title: subject.title,
        madeAtMs: now,
        deadlineMs,
        status: "PENDING",
      };
      next = withWorld(next, { ...next.world, counters: { ...w.counters, promise: n }, promises: { ...w.promises, [id]: record } });
      next = scheduleAt(next, deadlineMs, "promise.deadline", { promiseId: id }, POPULATION_PRIORITY)[1];
      events.push({
        type: "promise.made",
        visibility: "PUBLIC",
        payload: { promiseId: id, authorParticipantId: actorParticipantId, kind: record.kind, subjectId: subject.id, title: subject.title, deadlineAtGameTimeMs: deadlineMs },
      });
      text =
        subject.type === "bill"
          ? `Promessa: o responsável se compromete a ver "${subject.title}" em vigor em até ${months(payload.deadlineMonths)}.`
          : `Promessa: o responsável se compromete a concluir "${subject.title}" em até ${months(payload.deadlineMonths)}.`;
    }

    const c = next.world.characters[actorParticipantId] as Character;
    next = withWorld(next, {
      ...next.world,
      characters: {
        ...next.world.characters,
        [actorParticipantId]: {
          ...c,
          trust: clamp(round2(c.trust + trustDelta), 0, 100),
          communications: [...c.communications, { atMs: now, subjectKey }],
        },
      },
    });
    events.unshift({
      type: "communication.published",
      visibility: "PUBLIC",
      payload: { authorParticipantId: actorParticipantId, template: payload.template, subjectType: subject.type, subjectId: subject.id, trustDelta },
    });
    events.push(news("ANNOUNCEMENT", text, { type: subject.type, id: subject.id }));
    return { accepted: true, state: next, events };
  },
};

// ---------------------------------------------------------------- cumprimento de promessas

function verdict(w: WorldState, p: PromiseRecord, now: number): "KEPT" | "BROKEN" | null {
  if (p.kind === "PROJECT_DONE") {
    const pr = w.projects[p.subjectId];
    if (pr?.status === "COMPLETED") return "KEPT";
    if (!pr || pr.status === "CANCELLED" || pr.status === "SUSPENDED") return "BROKEN";
  } else {
    const b = w.bills[p.subjectId];
    if (b?.stage === "ENACTED") return "KEPT";
    if (!b || b.stage === "VETOED" || b.stage === "REJECTED" || b.stage === "ARCHIVED") return "BROKEN";
  }
  return now >= p.deadlineMs ? "BROKEN" : null;
}

/** Resolve promessas pendentes cujo fato já se decidiu ou cujo prazo passou. Idempotente. */
export function settlePromises(state: MatchState, now: number): Out {
  let next = state;
  const events: EventDraft[] = [];
  for (const p of Object.values(state.world.promises)) {
    if (p.status !== "PENDING") continue;
    const v = verdict(next.world, p, now);
    if (!v) continue;
    const c = next.world.characters[p.authorParticipantId];
    const kept = v === "KEPT";
    const trustDelta = kept ? COMMUNICATION.promiseKeptTrust : COMMUNICATION.promiseBrokenTrust;
    const characters = c
      ? {
          ...next.world.characters,
          [p.authorParticipantId]: {
            ...c,
            trust: clamp(round2(c.trust + trustDelta), 0, 100),
            promisesKept: c.promisesKept + (kept ? 1 : 0),
            promisesBroken: c.promisesBroken + (kept ? 0 : 1),
          },
        }
      : next.world.characters;
    next = withWorld(next, { ...next.world, characters, promises: { ...next.world.promises, [p.id]: { ...p, status: v } } });
    events.push(
      {
        type: kept ? "promise.kept" : "promise.broken",
        visibility: "PUBLIC",
        payload: { promiseId: p.id, authorParticipantId: p.authorParticipantId, title: p.title, trustDelta },
      },
      news(
        kept ? "PRAISE" : "CRITICISM",
        kept
          ? `Promessa cumprida: "${p.title}" saiu como combinado.`
          : `Promessa não cumprida: "${p.title}" não ficou pronto como foi prometido.`,
        { type: "promise", id: p.id },
      ),
    );
  }
  return { state: next, events };
}

const promiseDeadline: ScheduledHandler = (state) => ({ state, events: [] });

export const populationCommands = { "feed.publish": feedPublishHandler } as const;
export const populationScheduled = { "population.update": populationUpdate, "promise.deadline": promiseDeadline } as const;
