/**
 * Relógio oficial da partida. Puro: quem chama informa o delta real
 * (medido por relógio monotônico no servidor). Nunca lê Date.now.
 */
export interface ClockState {
  readonly gameTimeMs: number;
  readonly paused: boolean;
  readonly speedMultiplier: number;
}

export function createClock(speedMultiplier: number): ClockState {
  if (!(speedMultiplier > 0)) throw new RangeError("speedMultiplier must be > 0");
  return { gameTimeMs: 0, paused: false, speedMultiplier };
}

export function advanceClock(clock: ClockState, realDeltaMs: number): ClockState {
  if (!(realDeltaMs >= 0)) throw new RangeError("realDeltaMs must be >= 0");
  if (clock.paused) return clock;
  return { ...clock, gameTimeMs: clock.gameTimeMs + Math.floor(realDeltaMs * clock.speedMultiplier) };
}

export function pauseClock(clock: ClockState): ClockState {
  return clock.paused ? clock : { ...clock, paused: true };
}

export function resumeClock(clock: ClockState): ClockState {
  return clock.paused ? { ...clock, paused: false } : clock;
}
