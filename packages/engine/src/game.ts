import { ECONOMY, GAME_MONTH_MS, INFLUENCE, POPULATION, toCents } from "@republica/config";
import {
  CardRespondPayloadSchema,
  GOVERNOR_REGION,
  isGovernor,
  OFFICE_LABELS,
  ProjectCancelPayloadSchema,
  REGION_IDS,
  REGION_LABELS,
  type CardOption,
  type CardView,
  type Effect,
  type Indicator,
  type RegionId,
} from "@republica/contracts";
import { getCard } from "@republica/content";
import { gainInfluence, resolveScheme, resourcesEvent } from "./integrity";
import { changeIndicator } from "./population";
import { news } from "./news";
import type { CommandHandler, EventDraft, MatchState, ScheduledHandler } from "./pipeline";
import { nextInt, shuffle } from "./rng";
import { regionalTaxMonthly } from "./governors";
import { cabinetMonthly, fazendaRevenue } from "./cabinet";
import { federalTaxRevenue, taxMonthlyEffects } from "./taxes";
import { cancel as cancelScheduled, schedule } from "./scheduler";
import {
  clampIndicator,
  formatCredits,
  regionServicesSnapshot,
  type CardInstance,
  type Crisis,
  type Project,
  type WorldState,
} from "./world";

interface Out {
  state: MatchState;
  events: EventDraft[];
}

const PRIORITY = { economy: 0, complete: 1, crisis: 2, expire: 5 } as const;

const withWorld = (state: MatchState, world: WorldState): MatchState => ({ ...state, world });

function scheduleAt(
  state: MatchState,
  dueAtGameTimeMs: number,
  type: string,
  payload: unknown,
  priority: number,
): [string, MatchState] {
  const [event, scheduler] = schedule(state.scheduler, { dueAtGameTimeMs, type, payload, priority });
  return [event.id, { ...state, scheduler }];
}

const money = (w: WorldState) => ({ treasury: w.treasury, reserved: w.reserved });

// ---------------------------------------------------------------- efeitos

export interface EffectContext {
  regionId: RegionId;
  crisisId: string | null;
  cause: { type: string; id: string };
  authorParticipantId: string | null;
  /** Quem leva o crédito (ou a culpa) do efeito; padrão: o autor, com 100%. */
  credit?: { participantId: string; share: number }[];
  /** Título citado nas reações da população. */
  causeTitle?: string;
}

export function changeRegionServices(
  state: MatchState,
  regionId: RegionId,
  delta: number,
  ctx: EffectContext,
): { state: MatchState; applied: number; events: EventDraft[] } {
  const w = state.world;
  const before = w.regions[regionId].publicServices;
  const after = clampIndicator(before + delta);
  let world: WorldState = { ...w, regions: { ...w.regions, [regionId]: { publicServices: after } } };
  // Resultado atribuído (02-SISTEMAS, seção 10): cada ponto vira crédito ou culpa dos responsáveis.
  const credit = ctx.credit ?? (ctx.authorParticipantId ? [{ participantId: ctx.authorParticipantId, share: 1 }] : []);
  if (after !== before && credit.length > 0) {
    const characters = { ...world.characters };
    for (const c of credit) {
      const ch = characters[c.participantId];
      if (!ch) continue;
      characters[c.participantId] = {
        ...ch,
        attributed: { ...ch.attributed, [regionId]: ch.attributed[regionId] + (after - before) * c.share },
        deliveries: { ...ch.deliveries, [regionId]: ch.deliveries[regionId] + (after - before) * c.share },
        lastCause: { title: ctx.causeTitle ?? ctx.cause.id, sourceType: ctx.cause.type, sourceId: ctx.cause.id },
      };
    }
    world = { ...world, characters };
  }
  return {
    state: withWorld(state, world),
    applied: after - before,
    events: [
      {
        type: "region.updated",
        visibility: "PUBLIC",
        payload: {
          region: regionId,
          indicator: "publicServices",
          before,
          after,
          delta: after - before,
          cause: ctx.cause,
          authorParticipantId: ctx.authorParticipantId,
        },
      },
    ],
  };
}

function applyEffects(
  start: MatchState,
  effects: readonly Effect[],
  timing: "IMMEDIATE" | "ON_COMPLETION",
  ctx: EffectContext,
): Out {
  let state = start;
  const events: EventDraft[] = [];
  for (const effect of effects) {
    if (effect.timing !== timing) continue;
    switch (effect.type) {
      case "REGIONAL_SERVICES": {
        const r = changeRegionServices(state, ctx.regionId, effect.value, ctx);
        state = r.state;
        events.push(...r.events);
        break;
      }
      case "CRISIS_RELIEF": {
        if (!ctx.crisisId) break;
        const r = changeRegionServices(state, ctx.regionId, effect.value, ctx);
        state = r.state;
        events.push(...r.events);
        const crisis = state.world.crises[ctx.crisisId];
        if (crisis) {
          const updated: Crisis = { ...crisis, recovered: crisis.recovered + effect.value };
          state = withWorld(state, { ...state.world, crises: { ...state.world.crises, [crisis.id]: updated } });
        }
        break;
      }
      case "RESOLVE_CRISIS": {
        if (!ctx.crisisId) break;
        const out = endCrisis(state, ctx.crisisId, ctx.cause);
        state = out.state;
        events.push(...out.events);
        break;
      }
      case "NATIONAL_INDICATOR": {
        const r = changeIndicator(state, effect.indicator, effect.value, ctx.cause);
        state = r.state;
        events.push(...r.events);
        break;
      }
      case "TRUST":
      case "INFLUENCE": {
        const id = ctx.authorParticipantId;
        const ch = id ? state.world.characters[id] : undefined;
        if (!id || !ch) break;
        const patch =
          effect.type === "TRUST"
            ? {
                // Ganho por carta para no teto (sem baixar quem já está acima dele); perda sempre vale.
                trust: effect.value > 0 ? Math.max(ch.trust, Math.min(POPULATION.cardTrustCap, ch.trust + effect.value)) : Math.max(0, ch.trust + effect.value),
              }
            : { influence: Math.min(100, Math.max(0, ch.influence + effect.value)) };
        state = withWorld(state, { ...state.world, characters: { ...state.world.characters, [id]: { ...ch, ...patch } } });
        if (effect.type === "INFLUENCE") events.push(resourcesEvent(state, id));
        break;
      }
      case "AGREEMENT": {
        const id = ctx.authorParticipantId;
        const ch = id ? state.world.characters[id] : undefined;
        if (!id || !ch) break;
        const agreement = { label: effect.label, bonus: effect.bonus, expiresAtMs: state.clock.gameTimeMs + effect.months * GAME_MONTH_MS };
        state = withWorld(state, {
          ...state.world,
          characters: { ...state.world.characters, [id]: { ...ch, agreements: [...ch.agreements.filter((a) => a.expiresAtMs > state.clock.gameTimeMs), agreement] } },
        });
        break;
      }
    }
  }
  return { state, events };
}

// ---------------------------------------------------------------- crises

/** Restaura o que ainda falta recuperar e encerra a crise. Idempotente. */
function endCrisis(state: MatchState, crisisId: string, cause: { type: string; id: string }): Out {
  const crisis = state.world.crises[crisisId];
  if (!crisis || crisis.status === "ENDED") return { state, events: [] };
  const remaining = Math.max(0, crisis.damage - crisis.recovered);
  const r = changeRegionServices(state, crisis.regionId, remaining, {
    regionId: crisis.regionId,
    crisisId,
    cause,
    authorParticipantId: null,
  });
  let next = r.state;
  next = withWorld(next, {
    ...next.world,
    crises: { ...next.world.crises, [crisisId]: { ...crisis, status: "ENDED", recovered: crisis.damage } },
  });
  const restored: EventDraft[] = [];
  for (const applied of crisis.nationalApplied) {
    const back = changeIndicator(next, applied.indicator as Indicator, -applied.delta, { type: "crisis", id: crisisId });
    next = back.state;
    restored.push(...back.events);
  }
  const events: EventDraft[] = [
    ...r.events,
    ...restored,
    { type: "crisis.resolved", visibility: "PUBLIC", payload: { crisisId, region: crisis.regionId, title: crisis.title } },
    news("RESULT", `A crise "${crisis.title}" na região ${REGION_LABELS[crisis.regionId]} chegou ao fim.`, {
      type: "crisis",
      id: crisisId,
    }),
  ];
  const voided = voidPendingCards(next, crisisId, "A situação foi encerrada.");
  return { state: voided.state, events: [...events, ...voided.events] };
}

function voidPendingCards(state: MatchState, crisisId: string, reason: string, exceptCardId?: string): Out {
  const cards = { ...state.world.cards };
  const events: EventDraft[] = [];
  for (const card of Object.values(cards)) {
    if (card.crisisId !== crisisId || card.status !== "PENDING" || card.id === exceptCardId) continue;
    cards[card.id] = { ...card, status: "VOID" };
    events.push({
      type: "card.voided",
      visibility: "PARTICIPANT",
      audienceIds: [card.recipientParticipantId],
      payload: { cardId: card.id, reason },
    });
  }
  let next = withWorld(state, { ...state.world, cards });
  for (const id of new Set(events.flatMap((e) => e.audienceIds ?? []))) {
    const promoted = promoteQueued(next, id, state.clock.gameTimeMs);
    next = promoted.state;
    events.push(...promoted.events);
  }
  return { state: next, events };
}

const crisisTrigger: ScheduledHandler = (state, event) => {
  const { definitionId } = event.payload as { definitionId: string };
  const def = getCard(definitionId);
  if (!def.crisis) return { state, events: [] };
  const now = event.dueAtGameTimeMs;

  const [index, rng] = nextInt(state.rng, REGION_IDS.length);
  const regionId = REGION_IDS[index] as RegionId;
  let next: MatchState = { ...state, rng };

  const n = next.world.counters.crisis + 1;
  const crisisId = `crisis-${n}`;
  const [endId, withEnd] = scheduleAt(
    next,
    now + def.crisis.naturalDurationMonths * GAME_MONTH_MS,
    "crisis.natural_end",
    { crisisId },
    PRIORITY.crisis,
  );
  next = withEnd;

  const crisis: Crisis = {
    id: crisisId,
    definitionId,
    title: def.title,
    regionId,
    status: "OPEN",
    startedAtMs: now,
    damage: def.crisis.servicesDamage,
    recovered: 0,
    nationalApplied: [],
    naturalEndEventId: endId,
  };
  next = withWorld(next, {
    ...next.world,
    counters: { ...next.world.counters, crisis: n },
    crises: { ...next.world.crises, [crisisId]: crisis },
    lastCrisisStartMs: now,
  });

  const cause = { type: "crisis", id: crisisId };
  // Danos nacionais (greve, alta de preços...): ficam registrados para serem devolvidos ao fim.
  const nationalEvents: EventDraft[] = [];
  const applied: { indicator: string; delta: number }[] = [];
  for (const d of def.crisis.nationalDamage ?? []) {
    const r = changeIndicator(next, d.indicator, d.value, cause);
    next = r.state;
    nationalEvents.push(...r.events);
    const ev = r.events[0]?.payload as { delta?: number } | undefined;
    if (ev?.delta) applied.push({ indicator: d.indicator, delta: ev.delta });
  }
  next = withWorld(next, { ...next.world, crises: { ...next.world.crises, [crisisId]: { ...crisis, nationalApplied: applied } } });
  const hit = changeRegionServices(next, regionId, -crisis.damage, {
    regionId,
    crisisId,
    cause,
    authorParticipantId: null,
  });
  next = hit.state;

  const delivered = deliverCards(next, definitionId, now, { regionId, crisisId });
  return {
    state: delivered.state,
    events: [
      {
        type: "crisis.started",
        visibility: "PUBLIC",
        payload: { crisisId, title: def.title, region: regionId, damage: crisis.damage },
      },
      ...hit.events,
      ...nationalEvents,
      news(
        "ANNOUNCEMENT",
        `${def.title} atinge a região ${REGION_LABELS[regionId]}. Os serviços públicos caíram ${-hit.applied} pontos.`,
        { type: "crisis", id: crisisId },
      ),
      ...delivered.events,
    ],
  };
};

const crisisNaturalEnd: ScheduledHandler = (state, event) => {
  const { crisisId } = event.payload as { crisisId: string };
  const crisis = state.world.crises[crisisId];
  // Se um gabinete assumiu a resposta, o fim vem do projeto, não do tempo.
  if (!crisis || crisis.status !== "OPEN") return { state, events: [] };
  return endCrisis(state, crisisId, { type: "crisis", id: crisisId });
};

// ---------------------------------------------------------------- cartas

const INDICATOR_TEXT: Record<string, string> = {
  economicActivity: "atividade econômica",
  employment: "emprego",
  costOfLiving: "pressão do custo de vida",
  stability: "estabilidade institucional",
};
const signed = (n: number): string => (n > 0 ? "+" : n < 0 ? "−" : "") + String(Math.abs(n));

/** Consequências em português, geradas dos efeitos estruturados. O texto nunca cria efeito. */
export function describeEffects(option: CardOption, regionLabel: string): string[] {
  const out: string[] = [];
  for (const e of option.effects) {
    const when = e.timing === "ON_COMPLETION" ? "ao concluir" : "agora";
    switch (e.type) {
      case "REGIONAL_SERVICES":
        out.push(`${signed(e.value)} em serviços públicos na região ${regionLabel} (${when})`);
        break;
      case "CRISIS_RELIEF":
        out.push(`${signed(e.value)} em serviços na região ${regionLabel}, como alívio da crise (${when})`);
        break;
      case "RESOLVE_CRISIS":
        out.push("encerra a crise e restaura a região (ao concluir)");
        break;
      case "NATIONAL_INDICATOR":
        out.push(`${signed(e.value)} em ${INDICATOR_TEXT[e.indicator] ?? e.indicator} (${when})`);
        break;
      case "TRUST":
        out.push(`${signed(e.value)} de confiança pública sua (${when})`);
        break;
      case "INFLUENCE":
        out.push(`${signed(e.value)} de influência, só sua (${when})`);
        break;
      case "AGREEMENT":
        out.push(`acordo "${e.label}": ${signed(e.bonus / 100)} de apoio das bancadas aos seus projetos por ${e.months} meses`);
        break;
    }
  }
  if (option.monthlyMaintenanceAfterCompletion) out.push(`manutenção de ${String(option.monthlyMaintenanceAfterCompletion).replace(".", ",")} crédito(s) por mês depois de concluir`);
  return out;
}

export function cardView(card: CardInstance): CardView {
  const def = getCard(card.definitionId);
  return {
    cardId: card.id,
    definitionId: def.id,
    category: def.category,
    title: def.title,
    situation: def.situation.replaceAll("{region}", REGION_LABELS[card.regionId]),
    region: card.regionId,
    expiresAtGameTimeMs: card.expiresAtMs,
    ignoreConsequence: def.ignoreConsequence,
    options: def.options.map((o) => ({
      id: o.id,
      label: o.label,
      description: o.description,
      publicCostCents: toCents(o.publicCost),
      durationMonths: o.durationMonths ?? null,
      requiresWorkSlot: o.requiresWorkSlot,
      schemeAction: o.scheme ?? null,
      influenceCost: o.influenceCost ?? 0,
      effects: describeEffects(o, REGION_LABELS[card.regionId]),
    })),
    scheme: def.scheme
      ? {
          conduct: def.scheme.conduct,
          advantageCents: toCents(def.scheme.advantageCredits),
          influenceGain: def.scheme.influenceGain,
          riskLabel: def.scheme.riskLabel,
        }
      : null,
  };
}

/**
 * Entrega uma carta a cada gabinete elegível ocupado por humano. Cargos
 * virtuais não recebem cartas até existirem agentes (03-ARQUITETURA, seção 11).
 */
export function deliverCards(
  start: MatchState,
  definitionId: string,
  nowMs: number,
  opts: { regionId?: RegionId; crisisId?: string; onlyParticipantId?: string } = {},
): Out {
  const def = getCard(definitionId);
  let state = start;
  const recipients = def.eligibleOffices.flatMap((office) => {
    const holder = state.world.offices[office].holder;
    // Governador só recebe carta da própria região.
    if (isGovernor(office) && opts.regionId && GOVERNOR_REGION[office] !== opts.regionId) return [];
    return holder.kind === "HUMAN" && (!opts.onlyParticipantId || holder.participantId === opts.onlyParticipantId)
      ? [{ office, participantId: holder.participantId }]
      : [];
  });
  if (recipients.length === 0) return { state, events: [] };

  // Projetos recebem regiões diferentes por destinatário (sorteio persistido).
  let regionOrder: RegionId[] = [];
  if (!opts.regionId) {
    const [shuffled, rng] = shuffle(REGION_IDS, state.rng);
    regionOrder = shuffled;
    state = { ...state, rng };
  }

  const events: EventDraft[] = [];
  recipients.forEach((r, i) => {
    const n = state.world.counters.card + 1;
    const id = `card-${n}`;
    const pendingNow = Object.values(state.world.cards).filter(
      (c) => c.recipientParticipantId === r.participantId && c.status === "PENDING",
    ).length;
    // Gabinete cheio: carta não crítica entra em fila e só aparece quando abrir vaga.
    const queued = def.category !== "CRISIS" && pendingNow >= ECONOMY.maxPendingCardsPerOffice;
    const instance: CardInstance = {
      id,
      definitionId,
      recipientParticipantId: r.participantId,
      recipientOffice: r.office,
      regionId: opts.regionId ?? (isGovernor(r.office) ? GOVERNOR_REGION[r.office] : (regionOrder[i % regionOrder.length] as RegionId)),
      status: queued ? "QUEUED" : "PENDING",
      deliveredAtMs: nowMs,
      expiresAtMs: nowMs + def.expiresAfterMonths * GAME_MONTH_MS,
      crisisId: opts.crisisId ?? null,
    };
    state = withWorld(state, {
      ...state.world,
      counters: { ...state.world.counters, card: n },
      cards: { ...state.world.cards, [id]: instance },
    });
    if (queued) return;
    state = scheduleAt(state, instance.expiresAtMs, "card.expire", { cardId: id }, PRIORITY.expire)[1];
    events.push({
      type: "card.delivered",
      visibility: "PARTICIPANT",
      audienceIds: [r.participantId],
      gameTimeMs: nowMs,
      payload: cardView(instance),
    });
  });
  return { state, events };
}

/** Abriu vaga no gabinete: a carta em fila mais antiga passa a aguardar decisão, com prazo a partir de agora. */
export function promoteQueued(start: MatchState, participantId: string, nowMs: number): Out {
  let state = start;
  const events: EventDraft[] = [];
  for (;;) {
    const mine = Object.values(state.world.cards).filter((c) => c.recipientParticipantId === participantId);
    if (mine.filter((c) => c.status === "PENDING").length >= ECONOMY.maxPendingCardsPerOffice) break;
    const next = mine.filter((c) => c.status === "QUEUED").sort((a, b) => a.deliveredAtMs - b.deliveredAtMs || a.id.localeCompare(b.id, "en", { numeric: true }))[0];
    if (!next) break;
    const def = getCard(next.definitionId);
    const promoted: CardInstance = { ...next, status: "PENDING", deliveredAtMs: nowMs, expiresAtMs: nowMs + def.expiresAfterMonths * GAME_MONTH_MS };
    state = withWorld(state, { ...state.world, cards: { ...state.world.cards, [next.id]: promoted } });
    state = scheduleAt(state, promoted.expiresAtMs, "card.expire", { cardId: promoted.id }, PRIORITY.expire)[1];
    events.push({ type: "card.delivered", visibility: "PARTICIPANT", audienceIds: [participantId], gameTimeMs: nowMs, payload: cardView(promoted) });
  }
  return { state, events };
}

const cardExpire: ScheduledHandler = (state, event) => {
  const { cardId } = event.payload as { cardId: string };
  const card = state.world.cards[cardId];
  if (!card || card.status !== "PENDING") return { state, events: [] };
  const expired = withWorld(state, {
    ...state.world,
    cards: { ...state.world.cards, [cardId]: { ...card, status: "EXPIRED" } },
  });
  const promoted = promoteQueued(expired, card.recipientParticipantId, event.dueAtGameTimeMs);
  return {
    state: promoted.state,
    events: [
      {
        type: "card.expired",
        visibility: "PARTICIPANT",
        audienceIds: [card.recipientParticipantId],
        payload: { cardId, consequence: getCard(card.definitionId).ignoreConsequence },
      },
      ...promoted.events,
    ],
  };
};

// ---------------------------------------------------------------- resposta a cartas

export const cardRespondHandler: CommandHandler<{ cardId: string; optionId: string }> = {
  schema: CardRespondPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const card = w.cards[payload.cardId];
    if (!card || card.recipientParticipantId !== actorParticipantId) {
      return { accepted: false, code: "FORBIDDEN", message: "Esta carta não é do seu gabinete." };
    }
    if (card.status === "EXPIRED") {
      return { accepted: false, code: "DEADLINE_EXPIRED", message: "O prazo desta carta terminou." };
    }
    if (card.status === "VOID") {
      return { accepted: false, code: "INVALID_TRANSITION", message: "Esta situação já foi tratada por outro gabinete." };
    }
    if (card.status === "ANSWERED") {
      return { accepted: false, code: "ALREADY_PROCESSED", message: "Você já respondeu a esta carta." };
    }
    if (state.clock.gameTimeMs >= card.expiresAtMs) {
      return { accepted: false, code: "DEADLINE_EXPIRED", message: "O prazo desta carta terminou." };
    }

    const def = getCard(card.definitionId);
    const option = def.options.find((o) => o.id === payload.optionId);
    if (!option) return { accepted: false, code: "INVALID_PAYLOAD", message: "Opção inexistente." };

    const cost = toCents(option.publicCost);
    const seat = w.offices[card.recipientOffice];
    if (option.requiresWorkSlot && seat.busySlots >= ECONOMY.workSlotsPerOffice) {
      return {
        accepted: false,
        code: "NO_WORK_SLOT",
        message: `Seu gabinete já está com as ${ECONOMY.workSlotsPerOffice} posições de trabalho ocupadas. Conclua ou cancele um projeto antes.`,
      };
    }
    if (cost > w.treasury) {
      return {
        accepted: false,
        code: "INSUFFICIENT_FUNDS",
        message: `Verba insuficiente: a opção custa ${formatCredits(cost)} créditos e o tesouro livre tem ${formatCredits(w.treasury)}. Verba reservada em obras não conta.`,
      };
    }

    const influenceCost = option.influenceCost ?? 0;
    const me = w.characters[actorParticipantId];
    if (influenceCost > 0 && (!me || me.influence < influenceCost)) {
      return {
        accepted: false,
        code: "INSUFFICIENT_FUNDS",
        message: `Influência insuficiente: a opção custa ${influenceCost} e você tem ${me?.influence ?? 0}. Influência vem de leis sancionadas, obras entregues, crises resolvidas, vitórias eleitorais, denúncias e do tempo no cargo.`,
      };
    }

    const answered: CardInstance = { ...card, status: "ANSWERED" };
    let state2 = withWorld(state, { ...w, cards: { ...w.cards, [card.id]: answered } });
    if (influenceCost > 0 && me) {
      state2 = withWorld(state2, {
        ...state2.world,
        characters: { ...state2.world.characters, [actorParticipantId]: { ...me, influence: me.influence - influenceCost } },
      });
    }
    const events: EventDraft[] = [
      {
        type: "card.responded",
        visibility: "PARTICIPANT",
        audienceIds: [actorParticipantId],
        payload: { cardId: card.id, optionId: option.id },
      },
    ];

    const out = option.scheme
      ? resolveScheme(state2, answered, option.scheme, actorParticipantId)
      : option.durationMonths
        ? startProject(state2, answered, option, cost, actorParticipantId)
        : resolveImmediate(state2, answered, option, cost, actorParticipantId);
    state2 = out.state;
    events.push(...out.events);
    if (influenceCost > 0) events.push(resourcesEvent(state2, actorParticipantId));
    const promoted = promoteQueued(state2, actorParticipantId, state.clock.gameTimeMs);
    return { accepted: true, state: promoted.state, events: [...events, ...promoted.events] };
  },
};

function resolveImmediate(
  start: MatchState,
  card: CardInstance,
  option: CardOption,
  cost: number,
  actor: string,
): Out {
  let state = start;
  const events: EventDraft[] = [];
  if (cost > 0) {
    state = withWorld(state, { ...state.world, treasury: state.world.treasury - cost });
    events.push({
      type: "budget.spent",
      visibility: "PUBLIC",
      payload: { reason: option.label, amount: cost, ...money(state.world), authorParticipantId: actor },
    });
  }
  const fx = applyEffects(state, option.effects, "IMMEDIATE", {
    regionId: card.regionId,
    crisisId: card.crisisId,
    cause: { type: "card", id: card.id },
    authorParticipantId: actor,
  });
  return { state: fx.state, events: [...events, ...fx.events] };
}

function startProject(
  start: MatchState,
  card: CardInstance,
  option: CardOption,
  cost: number,
  actor: string,
): Out {
  const def = getCard(card.definitionId);
  const now = start.clock.gameTimeMs;
  let state = start;
  const events: EventDraft[] = [];

  const n = state.world.counters.project + 1;
  const projectId = `project-${n}`;
  const completesAtMs = now + (option.durationMonths as number) * GAME_MONTH_MS;
  const [completionEventId, scheduled] = scheduleAt(state, completesAtMs, "project.complete", { projectId }, PRIORITY.complete);
  state = scheduled;

  const project: Project = {
    id: projectId,
    cardId: card.id,
    definitionId: def.id,
    optionId: option.id,
    title: def.title,
    regionId: card.regionId,
    executorParticipantId: actor,
    executorOffice: card.recipientOffice,
    crisisId: card.crisisId,
    cost,
    reserved: cost,
    maintenance: toCents(option.monthlyMaintenanceAfterCompletion ?? 0),
    usesWorkSlot: option.requiresWorkSlot,
    status: "ACTIVE",
    startedAtMs: now,
    completesAtMs,
    completionEventId,
  };

  const w = state.world;
  const seat = w.offices[card.recipientOffice];
  state = withWorld(state, {
    ...w,
    treasury: w.treasury - cost,
    reserved: w.reserved + cost,
    counters: { ...w.counters, project: n },
    projects: { ...w.projects, [projectId]: project },
    offices: {
      ...w.offices,
      [card.recipientOffice]: { ...seat, busySlots: seat.busySlots + (option.requiresWorkSlot ? 1 : 0) },
    },
  });

  events.push(
    {
      type: "budget.reserved",
      visibility: "PUBLIC",
      payload: { projectId, amount: cost, ...money(state.world), authorParticipantId: actor },
    },
    {
      type: "project.started",
      visibility: "PUBLIC",
      payload: {
        projectId,
        title: def.title,
        label: option.label,
        region: card.regionId,
        executorOffice: card.recipientOffice,
        executorParticipantId: actor,
        cost,
        completesAtGameTimeMs: completesAtMs,
        usesWorkSlot: option.requiresWorkSlot,
      },
    },
  );

  const cause = { type: "project", id: projectId };
  const ctx: EffectContext = { regionId: card.regionId, crisisId: card.crisisId, cause, authorParticipantId: actor, causeTitle: def.title };
  const fx = applyEffects(state, option.effects, "IMMEDIATE", ctx);
  state = fx.state;
  events.push(...fx.events);

  // Um gabinete assumiu a crise: o fim natural sai de cena e as outras cartas perdem o objeto.
  if (card.crisisId) {
    const crisis = state.world.crises[card.crisisId];
    if (crisis && crisis.status === "OPEN") {
      state = { ...state, scheduler: cancelScheduled(state.scheduler, crisis.naturalEndEventId) };
      state = withWorld(state, {
        ...state.world,
        crises: { ...state.world.crises, [crisis.id]: { ...crisis, status: "MITIGATING" } },
      });
      const voided = voidPendingCards(state, card.crisisId, "Outro gabinete já assumiu a resposta.", card.id);
      state = voided.state;
      events.push(...voided.events);
    }
  }

  events.push(
    news(
      "ANNOUNCEMENT",
      `${OFFICE_LABELS[card.recipientOffice]}: ${option.label} (${def.title}, região ${REGION_LABELS[card.regionId]}). Reserva de ${formatCredits(cost)} créditos; previsão de ${option.durationMonths} ${option.durationMonths === 1 ? "mês" : "meses"}.`,
      cause,
    ),
  );
  return { state, events };
}

// ---------------------------------------------------------------- conclusão e cancelamento

/** Sai da execução: libera a posição de trabalho do gabinete executor. */
function releaseSlot(world: WorldState, project: Project): WorldState {
  if (!project.usesWorkSlot) return world;
  const seat = world.offices[project.executorOffice];
  return {
    ...world,
    offices: { ...world.offices, [project.executorOffice]: { ...seat, busySlots: Math.max(0, seat.busySlots - 1) } },
  };
}

const projectComplete: ScheduledHandler = (state, event) => {
  const { projectId } = event.payload as { projectId: string };
  const project = state.world.projects[projectId];
  // Guarda de execução única: cancelado ou já concluído não faz nada.
  if (!project || project.status !== "ACTIVE") return { state, events: [] };

  const def = getCard(project.definitionId);
  const option = def.options.find((o) => o.id === project.optionId) as CardOption;
  const w = state.world;
  const done: Project = { ...project, status: "COMPLETED", reserved: 0 };
  let next = withWorld(state, releaseSlot({ ...w, reserved: w.reserved - project.reserved, projects: { ...w.projects, [projectId]: done } }, project));

  const cause = { type: "project", id: projectId };
  const events: EventDraft[] = [
    {
      type: "budget.spent",
      visibility: "PUBLIC",
      payload: { projectId, reason: project.title, amount: project.reserved, ...money(next.world), authorParticipantId: project.executorParticipantId },
    },
    {
      type: "project.completed",
      visibility: "PUBLIC",
      payload: { projectId, title: project.title, region: project.regionId, executorOffice: project.executorOffice, executorParticipantId: project.executorParticipantId },
    },
  ];
  const crisisWasOpen = project.crisisId ? next.world.crises[project.crisisId]?.status !== "ENDED" : false;
  const fx = applyEffects(next, option.effects, "ON_COMPLETION", {
    regionId: project.regionId,
    crisisId: project.crisisId,
    cause,
    authorParticipantId: project.executorParticipantId,
    causeTitle: project.title,
  });
  next = fx.state;
  events.push(...fx.events);
  // Influência por entregar: obra concluída, ou resposta que de fato encerrou a crise.
  const crisisClosedNow = crisisWasOpen && next.world.crises[project.crisisId as string]?.status === "ENDED";
  const reward = project.crisisId ? (crisisClosedNow ? INFLUENCE.crisisResolved : 0) : INFLUENCE.projectCompleted;
  const gained = gainInfluence(next, project.executorParticipantId, reward);
  next = gained.state;
  events.push(...gained.events);
  events.push(news("RESULT", project.crisisId ? `Resposta concluída: ${project.title}, região ${REGION_LABELS[project.regionId]}.` : `Obra concluída: ${project.title}, região ${REGION_LABELS[project.regionId]}.`, cause));
  return { state: next, events };
};

export const projectCancelHandler: CommandHandler<{ projectId: string }> = {
  schema: ProjectCancelPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const project = w.projects[payload.projectId];
    if (!project || project.executorParticipantId !== actorParticipantId) {
      return { accepted: false, code: "FORBIDDEN", message: "Este projeto não é do seu gabinete." };
    }
    if (project.status !== "ACTIVE") {
      return { accepted: false, code: "INVALID_TRANSITION", message: "Esta obra já foi concluída ou cancelada." };
    }

    const def = getCard(project.definitionId);
    const option = def.options.find((o) => o.id === project.optionId) as CardOption;
    const penalty = Math.floor((project.reserved * (option.cancelPenaltyPct ?? 0)) / 100);
    const refund = project.reserved - penalty;

    const cancelled: Project = { ...project, status: "CANCELLED", reserved: 0 };
    let next: MatchState = {
      ...state,
      scheduler: cancelScheduled(state.scheduler, project.completionEventId),
    };
    next = withWorld(
      next,
      releaseSlot(
        {
          ...w,
          treasury: w.treasury + refund,
          reserved: w.reserved - project.reserved,
          projects: { ...w.projects, [project.id]: cancelled },
        },
        project,
      ),
    );

    const events: EventDraft[] = [
      {
        type: "budget.released",
        visibility: "PUBLIC",
        payload: { projectId: project.id, refund, penalty, ...money(next.world), authorParticipantId: actorParticipantId },
      },
      {
        type: "project.cancelled",
        visibility: "PUBLIC",
        payload: { projectId: project.id, title: project.title, region: project.regionId, refund, penalty },
      },
    ];

    // Resposta a crise cancelada: a crise volta ao curso natural.
    if (project.crisisId) {
      const crisis = next.world.crises[project.crisisId];
      if (crisis && crisis.status === "MITIGATING") {
        const dueAt = Math.max(crisis.startedAtMs + getCard(crisis.definitionId).crisis!.naturalDurationMonths * GAME_MONTH_MS, next.clock.gameTimeMs);
        const [endId, withEnd] = scheduleAt(next, dueAt, "crisis.natural_end", { crisisId: crisis.id }, PRIORITY.crisis);
        next = withWorld(withEnd, {
          ...withEnd.world,
          crises: { ...withEnd.world.crises, [crisis.id]: { ...crisis, status: "OPEN", naturalEndEventId: endId } },
        });
      }
    }

    events.push(
      news("RESULT", `Projeto cancelado: ${project.title}, região ${REGION_LABELS[project.regionId]}. Devolvidos ${formatCredits(refund)} créditos ao tesouro.`, {
        type: "project",
        id: project.id,
      }),
    );
    return { accepted: true, state: next, events };
  },
};

// ---------------------------------------------------------------- economia

/** Penalidade de serviço, em pontos, na região de um programa suspenso por falta de caixa. */
const SUSPENSION_SERVICES_PENALTY = 2;

const economyMonthly: ScheduledHandler = (state, event) => {
  const w = state.world;
  const month = Math.round(event.dueAtGameTimeMs / GAME_MONTH_MS);

  const taxRevenue = federalTaxRevenue(w) + fazendaRevenue(w);
  const income = toCents(ECONOMY.incomeBaseCredits) + Math.round((w.economicActivity * 100) / ECONOMY.incomeActivityDivisor) + taxRevenue;
  const baseCost = toCents(ECONOMY.baseMonthlyCostCredits);
  // Programas opcionais com manutenção, do mais recente para o mais antigo.
  const optional = Object.values(w.projects)
    .filter((p) => p.status === "COMPLETED" && p.maintenance > 0)
    .sort((a, b) => b.startedAtMs - a.startedAtMs || b.id.localeCompare(a.id, "en", { numeric: true }));
  let upkeep = optional.reduce((sum, p) => sum + p.maintenance, 0);

  let next: MatchState = state;
  const events: EventDraft[] = [];
  let treasury = w.treasury + income - baseCost - upkeep;

  // Sem saldo: suspende primeiro os programas opcionais mais recentes (02-SISTEMAS, seção 3).
  const suspended: Project[] = [];
  for (const p of optional) {
    if (treasury >= 0) break;
    treasury += p.maintenance;
    upkeep -= p.maintenance;
    suspended.push(p);
  }
  let world: WorldState = { ...w, treasury };
  next = withWorld(next, world);
  for (const p of suspended) {
    next = withWorld(next, { ...next.world, projects: { ...next.world.projects, [p.id]: { ...p, status: "SUSPENDED" } } });
    const hit = changeRegionServices(next, p.regionId, -SUSPENSION_SERVICES_PENALTY, {
      regionId: p.regionId,
      crisisId: null,
      cause: { type: "project", id: p.id },
      authorParticipantId: p.executorParticipantId,
      causeTitle: p.title,
    });
    next = hit.state;
    events.push(
      {
        type: "project.suspended",
        visibility: "PUBLIC",
        payload: { projectId: p.id, title: p.title, region: p.regionId, month, maintenance: p.maintenance, penalty: -hit.applied },
      },
      ...hit.events,
      news("CRITICISM", `Sem caixa no ${month}º mês, o programa "${p.title}" (região ${REGION_LABELS[p.regionId]}) foi suspenso. Serviços caíram ${-hit.applied} pontos.`, {
        type: "project",
        id: p.id,
      }),
    );
  }

  let shortfall = 0;
  if (treasury < 0) {
    shortfall = -treasury;
    treasury = 0; // nunca saldo negativo silencioso: registra a insuficiência
    next = withWorld(next, { ...next.world, treasury });
  }
  const net = income - baseCost - upkeep;
  events.unshift({
    type: "economy.monthly",
    visibility: "PUBLIC",
    payload: { month, income, taxRevenue, baseCost, upkeep, net, suspended: suspended.length, ...money(next.world) },
  });

  // Efeitos contínuos dos impostos (níveis acima ou abaixo do neutro).
  const taxed = taxMonthlyEffects(next, month);
  next = taxed.state;
  events.push(...taxed.events);
  const regional = regionalTaxMonthly(next, month);
  next = regional.state;
  events.push(...regional.events);
  const cabinet = cabinetMonthly(next, month);
  next = cabinet.state;
  events.push(...cabinet.events);
  if (shortfall > 0) {
    events.push(
      { type: "budget.shortfall", visibility: "PUBLIC", payload: { month, shortfall } },
      news("CRITICISM", `O tesouro não cobriu as despesas de ${month}º mês. Faltaram ${formatCredits(shortfall)} créditos.`, {
        type: "economy",
        id: `month-${month}`,
      }),
    );
  }

  // Ganho passivo de influência por estar no cargo (pequeno: não substitui atuar).
  if (month > 0 && month % INFLUENCE.passiveEveryMonths === 0) {
    for (const id of Object.keys(next.world.characters).sort()) {
      const g = gainInfluence(next, id, INFLUENCE.passiveGain);
      next = g.state;
      events.push(...g.events);
    }
  }

  if (month < w.termMonths) {
    next = scheduleAt(next, event.dueAtGameTimeMs + GAME_MONTH_MS, "economy.monthly", null, PRIORITY.economy)[1];
  }
  return { state: next, events };
};

export const defaultScheduled = {
  "economy.monthly": economyMonthly,
  "card.expire": cardExpire,
  "project.complete": projectComplete,
  "crisis.trigger": crisisTrigger,
  "crisis.natural_end": crisisNaturalEnd,
} as const;

export { PRIORITY, scheduleAt, regionServicesSnapshot };
