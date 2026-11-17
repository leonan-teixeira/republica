import { GOVERNOR_OFFICES, INSTITUTIONAL_OFFICES, OFFICES, type Office } from "@republica/contracts";
import { shuffle, type RngState } from "./rng";

export type Occupant =
  | { readonly kind: "HUMAN"; readonly participantId: string; readonly characterId: string }
  | { readonly kind: "VIRTUAL"; readonly characterId: string };

export interface OfficeAssignment {
  readonly office: Office;
  readonly occupant: Occupant;
}

/**
 * Sorteio inicial de cargos (01-GAME-DESIGN, seção 3).
 * Os 4 cargos institucionais sempre têm jogadores; com 5 ou 6, governadores sorteados
 * entre as 5 regiões recebem os demais. Ministérios ficam sempre com agentes do governo,
 * assim como os governadores sem jogador. Todo cargo tem um ocupante.
 */
export function assignOffices(
  participantIds: readonly string[],
  rng: RngState,
): [OfficeAssignment[], RngState] {
  const n = participantIds.length;
  if (n < 4 || n > 6) throw new RangeError("participants must be between 4 and 6");
  if (new Set(participantIds).size !== n) throw new RangeError("duplicate participant id");

  let state = rng;
  let governors: Office[];
  [governors, state] = shuffle(GOVERNOR_OFFICES, state);
  const pool = [...INSTITUTIONAL_OFFICES, ...governors.slice(0, n - 4)];

  let drawn: Office[];
  [drawn, state] = shuffle(pool, state);

  const byOffice = new Map<Office, Occupant>();
  participantIds.forEach((participantId, i) => {
    byOffice.set(drawn[i] as Office, {
      kind: "HUMAN",
      participantId,
      characterId: `character:${participantId}`,
    });
  });

  const assignments = OFFICES.map((office): OfficeAssignment => ({
    office,
    occupant: byOffice.get(office) ?? { kind: "VIRTUAL", characterId: `character:virtual:${office}` },
  }));
  return [assignments, state];
}
