/**
 * Gerador determinístico baseado em contador: o resultado depende só de
 * (seed, position). Persistir `position` basta para retomar a sequência
 * após reinício, e um sorteio já ocorrido nunca muda.
 */
export interface RngState {
  readonly seed: number;
  readonly position: number;
}

export function createRng(seed: number, position = 0): RngState {
  return { seed: seed >>> 0, position };
}

// mulberry32 aplicado a (seed + position * golden ratio): sem estado oculto.
function hashToUint32(seed: number, position: number): number {
  let t = (seed + Math.imul(position + 1, 0x9e3779b9)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** Retorna float em [0, 1) e o novo estado. */
export function nextFloat(rng: RngState): [number, RngState] {
  const value = hashToUint32(rng.seed, rng.position) / 0x1_0000_0000;
  return [value, { seed: rng.seed, position: rng.position + 1 }];
}

/** Inteiro em [0, maxExclusive). */
export function nextInt(rng: RngState, maxExclusive: number): [number, RngState] {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError("maxExclusive must be a positive integer");
  }
  const [f, next] = nextFloat(rng);
  return [Math.floor(f * maxExclusive), next];
}

/** Fisher-Yates determinístico; não altera a entrada. */
export function shuffle<T>(items: readonly T[], rng: RngState): [T[], RngState] {
  const out = [...items];
  let state = rng;
  for (let i = out.length - 1; i > 0; i--) {
    const [j, next] = nextInt(state, i + 1);
    state = next;
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return [out, state];
}
