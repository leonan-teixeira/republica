import { PauseVotePayloadSchema } from "@republica/contracts";
import { releaseAgent } from "./agents";
import { pauseClock, resumeClock } from "./clock";
import { appendEvents, type CommandHandler, type EventDraft, type MatchState } from "./pipeline";

/** Maioria estrita dos humanos conectados (01-GAME-DESIGN, seção 12). */
export function hasStrictMajority(votesFor: number, connected: number): boolean {
  return connected > 0 && votesFor * 2 > connected;
}

/**
 * Pausa e retomada exigem maioria estrita dos conectados.
 * Voto ausente é abstenção. Sem humanos conectados, a pausa é automática.
 */
export function applyPauseVotes(state: MatchState): { state: MatchState; changed: "paused" | "resumed" | null } {
  const connected = state.connectedHumans;
  const forPause = connected.filter((id) => state.pauseVotes[id] === true).length;
  const forResume = connected.filter((id) => state.pauseVotes[id] === false).length;

  if (!state.clock.paused && (connected.length === 0 || hasStrictMajority(forPause, connected.length))) {
    return { state: { ...state, clock: pauseClock(state.clock) }, changed: "paused" };
  }
  if (state.clock.paused && hasStrictMajority(forResume, connected.length)) {
    return { state: { ...state, clock: resumeClock(state.clock), pauseVotes: {} }, changed: "resumed" };
  }
  return { state, changed: null };
}

export const pauseVoteHandler: CommandHandler<{ pause: boolean }> = {
  schema: PauseVotePayloadSchema,
  allowedWhilePaused: true,
  handle({ state, actorParticipantId, payload }) {
    if (!state.connectedHumans.includes(actorParticipantId)) {
      return { accepted: false, code: "FORBIDDEN", message: "Apenas jogadores conectados podem votar a pausa." };
    }
    const voted: MatchState = {
      ...state,
      pauseVotes: { ...state.pauseVotes, [actorParticipantId]: payload.pause },
    };
    const { state: next, changed } = applyPauseVotes(voted);
    return {
      accepted: true,
      state: changed === "paused" ? { ...next, pauseVotes: {} } : next,
      events: changed
        ? [{ type: changed === "paused" ? "clock.paused" : "clock.resumed", visibility: "PUBLIC" }]
        : [],
    };
  },
};

/**
 * Registra conexão/desconexão de um humano. Sem ninguém conectado a partida
 * pausa sozinha e só volta por voto de retomada.
 */
export function setConnected(state: MatchState, participantId: string, connected: boolean): MatchState {
  const has = state.connectedHumans.includes(participantId);
  if (connected === has) return state;
  const connectedHumans = connected
    ? [...state.connectedHumans, participantId]
    : state.connectedHumans.filter((id) => id !== participantId);
  const base: MatchState = { ...state, connectedHumans };
  const drafts: EventDraft[] = [];
  let next = base;
  if (state.status === "ACTIVE") {
    const result = applyPauseVotes(base);
    if (result.changed === "paused") {
      next = { ...result.state, pauseVotes: {} };
      drafts.push({ type: "clock.paused", visibility: "PUBLIC", payload: { reason: "NO_HUMANS_CONNECTED" } });
    }
  }
  next = appendEvents(next, drafts);
  // Quem volta retoma o cargo: o agente sai, e o que ele já fez permanece.
  return connected ? releaseAgent(next, participantId) : next;
}
