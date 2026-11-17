import { DECK, GAME_MONTH_MS } from "@republica/config";
import { CARDS, getCard } from "@republica/content";
import { OFFICES } from "@republica/contracts";
import { deliverCards, scheduleAt, defaultScheduled, PRIORITY } from "./game";
import type { EventDraft, MatchState, ScheduledHandler } from "./pipeline";
import { nextInt } from "./rng";

/** Mesmo instante das expirações de carta. */
export const DECK_PRIORITY = PRIORITY.expire;

/** Categorias distribuídas todo mês aos cargos. Crise e esquema têm cadeias próprias. */
const RECURRING = ["PROJECT", "INVESTMENT", "ARTICULATION", "OVERSIGHT", "COMMUNICATION"] as const;

/**
 * Distribuição mensal: cada humano pode receber uma carta recorrente do seu cargo. Chance,
 * teto de pendentes e repetição ficam em configuração. O sorteio usa o RNG persistido.
 */
const deckDeal: ScheduledHandler = (state, event) => {
  const now = event.dueAtGameTimeMs;
  const month = Math.round(now / GAME_MONTH_MS);
  let next = state;
  const events: EventDraft[] = [];

  for (const office of OFFICES) {
    const holder = next.world.offices[office].holder;
    if (holder.kind !== "HUMAN") continue;
    const pid = holder.participantId;
    const mine = Object.values(next.world.cards).filter((c) => c.recipientParticipantId === pid);
    if (mine.filter((c) => c.status === "PENDING" || c.status === "QUEUED").length >= DECK.maxPendingToDeal) continue;

    const [draw, rng] = nextInt(next.rng, 100);
    next = { ...next, rng };
    if (draw >= DECK.dealChancePct) continue;

    const recent = new Set(mine.filter((c) => c.deliveredAtMs > now - DECK.repeatCooldownMonths * GAME_MONTH_MS).map((c) => c.definitionId));
    const pool = CARDS.filter(
      (c) => (RECURRING as readonly string[]).includes(c.category) && c.eligibleOffices.includes(office) && !recent.has(c.id),
    );
    if (pool.length === 0) continue;
    const [i, rng2] = nextInt(next.rng, pool.length);
    next = { ...next, rng: rng2 };
    const delivered = deliverCards(next, pool[i]!.id, now, { onlyParticipantId: pid });
    next = delivered.state;
    events.push(...delivered.events);
  }

  if (month < next.world.termMonths) next = scheduleAt(next, now + GAME_MONTH_MS, "deck.deal", null, DECK_PRIORITY)[1];
  return { state: next, events };
};

/** Crises recorrentes: no máximo uma grave a cada três minutos reais; nunca duas iguais ao mesmo tempo. */
const crisisWave: ScheduledHandler = (state, event) => {
  const { index } = event.payload as { index: number };
  const now = event.dueAtGameTimeMs;
  const w = state.world;
  const gap = DECK.crisisMinGapRealSeconds * 1000 * state.clock.speedMultiplier;

  const schedule = (s: MatchState, at: number, i: number): MatchState =>
    at / GAME_MONTH_MS <= s.world.termMonths ? scheduleAt(s, at, "crisis.wave", { index: i }, PRIORITY.crisis)[1] : s;

  // Cedo demais: adia para o fim do intervalo mínimo, sem perder a onda.
  if (w.lastCrisisStartMs !== null && now - w.lastCrisisStartMs < gap) {
    return { state: schedule(state, w.lastCrisisStartMs + gap, index), events: [] };
  }

  const open = new Set(
    Object.values(w.crises)
      .filter((c) => c.status !== "ENDED")
      .map((c) => c.definitionId),
  );
  const pool = CARDS.filter((c) => c.category === "CRISIS" && c.crisis && !open.has(c.id));
  let next = state;
  let events: readonly EventDraft[] = [];
  if (pool.length > 0) {
    const [i, rng] = nextInt(next.rng, pool.length);
    next = { ...next, rng };
    const trigger = defaultScheduled["crisis.trigger"];
    const def = getCard((pool[i] as (typeof pool)[number]).id);
    const out = trigger(next, { ...event, payload: { definitionId: def.id } });
    next = out.state;
    events = out.events;
  }
  return { state: schedule(next, now + DECK.crisisEveryMonths * GAME_MONTH_MS, index + 1), events };
};

export const deckScheduled = { "deck.deal": deckDeal, "crisis.wave": crisisWave } as const;
