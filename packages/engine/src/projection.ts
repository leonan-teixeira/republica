import type { GameEvent } from "@republica/contracts";
import type { MatchState } from "./pipeline";

/** Regra de visibilidade. SERVER_ONLY nunca sai do servidor. */
export function isVisibleTo(event: GameEvent, participantId: string): boolean {
  switch (event.visibility) {
    case "PUBLIC":
      return true;
    case "PARTICIPANT":
    case "INSTITUTION":
      return event.audienceIds.includes(participantId);
    case "SERVER_ONLY":
      return false;
  }
}

export function visibleEvents(events: readonly GameEvent[], participantId: string): GameEvent[] {
  return events.filter((e) => isVisibleTo(e, participantId));
}

export interface ClockAnchor {
  readonly gameTimeMs: number;
  readonly paused: boolean;
  readonly speedMultiplier: number;
}

export interface GameSnapshot {
  readonly matchId: string;
  readonly version: number;
  readonly lastSequence: number;
  readonly clock: ClockAnchor;
  readonly events: GameEvent[];
}

/** Snapshot autorizado: não inclui semente, recibos nem eventos alheios. */
export function projectSnapshot(state: MatchState, participantId: string): GameSnapshot {
  return {
    matchId: state.matchId,
    version: state.version,
    lastSequence: state.nextEventSequence - 1,
    clock: clockAnchor(state),
    events: visibleEvents(state.events, participantId),
  };
}

export function clockAnchor(state: MatchState): ClockAnchor {
  const { gameTimeMs, paused, speedMultiplier } = state.clock;
  return { gameTimeMs, paused, speedMultiplier };
}
