import type { GameEvent } from "@republica/contracts";
import type { ClockAnchor } from "./calendar";

/** Mensagens do servidor (04-DADOS-E-CONTRATOS, seção 7). */
export interface GameSnapshotMessage {
  matchId: string;
  version: number;
  lastSequence: number;
  clock: ClockAnchor;
  events: GameEvent[];
}

export interface GameUpdateMessage {
  matchId: string;
  version: number;
  fromSequence: number;
  lastSequence: number;
  events: GameEvent[];
}

export interface GameClockMessage extends ClockAnchor {
  matchId: string;
  version: number;
}

export interface ClientGame {
  matchId: string | null;
  /** Cursor global: última sequência já processada, visível ou não. */
  cursor: number;
  version: number;
  clock: ClockAnchor | null;
  /** Quando a âncora do relógio chegou, em ms do relógio local. */
  clockReceivedAt: number;
  events: GameEvent[];
  needsResync: boolean;
}

export const initialGame: ClientGame = {
  matchId: null,
  cursor: 0,
  version: 0,
  clock: null,
  clockReceivedAt: 0,
  events: [],
  needsResync: false,
};

export type GameAction =
  | { type: "snapshot"; message: GameSnapshotMessage; now: number }
  | { type: "update"; message: GameUpdateMessage }
  | { type: "clock"; message: GameClockMessage; now: number }
  | { type: "reset" };

export function gameReducer(state: ClientGame, action: GameAction): ClientGame {
  switch (action.type) {
    case "reset":
      return initialGame;

    case "snapshot": {
      const m = action.message;
      return {
        matchId: m.matchId,
        cursor: m.lastSequence,
        version: m.version,
        clock: m.clock,
        clockReceivedAt: action.now,
        events: m.events,
        needsResync: false,
      };
    }

    case "update": {
      const m = action.message;
      if (state.matchId !== m.matchId) return { ...state, needsResync: true };
      // Duplicado ou antigo.
      if (m.lastSequence <= state.cursor) return state;
      // Houve perda: pedir novo snapshot em vez de aplicar um estado com buraco.
      if (m.fromSequence > state.cursor) return { ...state, needsResync: true };
      const fresh = m.events.filter((e) => e.sequence > state.cursor);
      return {
        ...state,
        cursor: m.lastSequence,
        version: Math.max(state.version, m.version),
        events: fresh.length > 0 ? [...state.events, ...fresh] : state.events,
      };
    }

    case "clock": {
      const m = action.message;
      if (state.matchId !== null && state.matchId !== m.matchId) return state;
      if (m.version < state.version) return state;
      return {
        ...state,
        clock: { gameTimeMs: m.gameTimeMs, paused: m.paused, speedMultiplier: m.speedMultiplier },
        clockReceivedAt: action.now,
      };
    }
  }
}
