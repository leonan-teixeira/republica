import type { Office } from "@republica/contracts";
import { shuffle, type RngState } from "./rng";

const INSTITUTIONAL: readonly Office[] = ["PRESIDENT", "CHAMBER", "SENATE", "COURT"];
const MINISTRIES: readonly Office[] = ["ECONOMY", "PUBLIC_SERVICES"];
const ALL_OFFICES: readonly Office[] = [...INSTITUTIONAL, ...MINISTRIES];

export type Occupant =
  | { readonly kind: "HUMAN"; readonly participantId: string; readonly characterId: string }
  | { readonly kind: "VIRTUAL"; readonly characterId: string };

export interface OfficeAssignment {
  readonly office: Office;
  readonly occupant: Occupant;
}

/**
 * Sorteio inicial de cargos (01-GAME-DESIGN, seção 3).
 * 4 humanos: cargos institucionais; 5-6: ministérios também recebem humanos.
 * Cargos restantes ficam com agentes virtuais. Todo cargo tem um ocupante.
 */
export function assignOffices(
  participantIds: readonly string[],
  rng: RngState,
): [OfficeAssignment[], RngState] {
  const n = participantIds.length;
  if (n < 4 || n > 6) throw new RangeError("participants must be between 4 and 6");
  if (new Set(participantIds).size !== n) throw new RangeError("duplicate participant id");

  let state = rng;
  let ministries: Office[];
  [ministries, state] = shuffle(MINISTRIES, state);
  const pool = [...INSTITUTIONAL, ...ministries.slice(0, n - 4)];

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

  const assignments = ALL_OFFICES.map((office): OfficeAssignment => ({
    office,
    occupant: byOffice.get(office) ?? { kind: "VIRTUAL", characterId: `character:virtual:${office}` },
  }));
  return [assignments, state];
}
