import type { MatchConfig } from "@republica/config";
import { DECK, DEMO_SCHEDULE, GAME_MONTH_MS, INTEGRITY, speedMultiplier } from "@republica/config";
import { BLACKOUT_CARD_ID, HOSPITAL_CARD_ID, getCard } from "@republica/content";
import { createClock } from "./clock";
import { deliverCards, PRIORITY, scheduleAt } from "./game";
import { DECK_PRIORITY } from "./deck";
import { scheduleElectionCalendar } from "./election";
import { assignObjectives, SESSION_CHECK_PRIORITY } from "./summary";
import { INTEGRITY_AUDIT_PRIORITY, INTEGRITY_OFFER_PRIORITY, resourcesEvent } from "./integrity";
import { applyParties, type PartyInput } from "./parties";
import { POPULATION_PRIORITY } from "./population";
import { assignOffices, type OfficeAssignment } from "./offices";
import { appendEvents, type EventDraft, type MatchState } from "./pipeline";
import { createRng } from "./rng";
import { createScheduler } from "./scheduler";
import { createWorld, regionServicesSnapshot } from "./world";

export interface StartMatchInput {
  readonly matchId: string;
  readonly seed: number;
  readonly participantIds: readonly string[];
  readonly config: MatchConfig;
  /** Participantes que são bots (subconjunto de participantIds): começam com o agente virtual. */
  readonly botIds?: readonly string[];
  /** Partidos formados no lobby, com seus membros. */
  readonly parties?: readonly PartyInput[];
}

export function startMatch(input: StartMatchInput): { state: MatchState; assignments: OfficeAssignment[] } {
  const { matchId, seed, participantIds, config } = input;
  const botIds = (input.botIds ?? []).filter((id) => participantIds.includes(id));
  if (participantIds.length < config.minHumans || participantIds.length > config.maxHumans) {
    throw new RangeError(`a partida exige entre ${config.minHumans} e ${config.maxHumans} jogadores`);
  }
  const [assignments, rng] = assignOffices(participantIds, createRng(seed));

  let state: MatchState = {
    matchId,
    status: "ACTIVE",
    version: 0,
    clock: createClock(speedMultiplier(config)),
    rng,
    scheduler: createScheduler(),
    world: createWorld(assignments, config.monthsPerTerm),
    nextEventSequence: 1,
    events: [],
    receipts: {},
    pauseVotes: {},
    connectedHumans: [...participantIds],
    offlineMs: {},
    agents: Object.fromEntries(botIds.map((id) => [id, true])),
    ...(botIds.length > 0 ? { bots: Object.fromEntries(botIds.map((id) => [id, true as const])) } : {}),
    agentSeq: 0,
  };

  // Roteiro: economia mensal, crise do apagão e a primeira carta de projeto.
  state = scheduleAt(state, GAME_MONTH_MS, "economy.monthly", null, PRIORITY.economy)[1];
  state = scheduleAt(state, GAME_MONTH_MS, "population.update", null, POPULATION_PRIORITY)[1];
  state = scheduleAt(state, GAME_MONTH_MS, "integrity.audit", null, INTEGRITY_AUDIT_PRIORITY)[1];
  state = scheduleAt(state, INTEGRITY.firstOfferMonth * GAME_MONTH_MS, "scheme.offer", { index: 0 }, INTEGRITY_OFFER_PRIORITY)[1];
  state = scheduleElectionCalendar(state, config.monthsPerTerm);
  state = scheduleAt(state, GAME_MONTH_MS, "session.check", null, SESSION_CHECK_PRIORITY)[1];
  if (config.recurringCards !== false) {
    state = scheduleAt(state, GAME_MONTH_MS, "deck.deal", null, DECK_PRIORITY)[1];
    state = scheduleAt(state, DECK.firstCrisisWaveMonth * GAME_MONTH_MS, "crisis.wave", { index: 0 }, PRIORITY.crisis)[1];
  } else {
    state = { ...state, world: { ...state.world, recurringCards: false } };
  }
  const blackout = getCard(BLACKOUT_CARD_ID);
  if (blackout.crisis) {
    state = scheduleAt(
      state,
      blackout.crisis.triggerAtMonth * GAME_MONTH_MS,
      "crisis.trigger",
      { definitionId: BLACKOUT_CARD_ID },
      PRIORITY.crisis,
    )[1];
  }
  const delivered = deliverCards(state, HOSPITAL_CARD_ID, DEMO_SCHEDULE.hospitalDeliveryMonth * GAME_MONTH_MS);
  state = delivered.state;

  const objectives = assignObjectives(state);
  state = objectives.state;
  const parties = applyParties(state.world, input.parties ?? []);
  state = { ...state, world: parties.world };

  const w = state.world;
  const events: EventDraft[] = [
    {
      type: "match.started",
      visibility: "PUBLIC",
      payload: {
        participantCount: participantIds.length,
        termMonths: config.monthsPerTerm,
        treasury: w.treasury,
        reserved: w.reserved,
        regions: regionServicesSnapshot(w),
      },
    },
    ...assignments.map((a) => ({
      type: "office.assigned",
      visibility: "PUBLIC" as const,
      payload: { office: a.office, occupant: a.occupant },
    })),
    ...parties.events,
    ...objectives.events,
    // Cada um recebe a própria influência inicial (privada); sem isso o gabinete mostrava 0 até a primeira mudança.
    ...Object.keys(w.characters)
      .sort()
      .map((id) => resourcesEvent(state, id)),
    ...delivered.events,
    ...[...botIds].sort().map((id) => ({
      type: "agent.took_over",
      visibility: "PUBLIC" as const,
      payload: { participantId: id, office: assignments.find((a) => a.occupant.kind === "HUMAN" && a.occupant.participantId === id)?.office ?? null, bot: true },
    })),
  ];
  return { state: appendEvents(state, events), assignments };
}
