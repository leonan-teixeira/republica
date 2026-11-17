import { MINISTRIES, type Competence, type GameEvent, type Ministry } from "@republica/contracts";

export interface MinisterView {
  name: string;
  partyId: string | null;
  sigla: string | null;
  competence: Competence;
}
export interface NominationView {
  id: string;
  ministry: Ministry;
  partyId: string;
  sigla: string;
  name: string;
}
export interface CabinetView {
  ministers: Record<Ministry, MinisterView | null>;
  nominations: NominationView[];
  changedAtGameTimeMs: Partial<Record<Ministry, number>>;
}

/** Gabinete a partir dos eventos públicos de indicação, nomeação e demissão. */
export function selectCabinet(events: readonly GameEvent[]): CabinetView {
  const ministers = Object.fromEntries(MINISTRIES.map((m) => [m, null])) as CabinetView["ministers"];
  let nominations: NominationView[] = [];
  const changedAtGameTimeMs: CabinetView["changedAtGameTimeMs"] = {};
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.type) {
      case "minister.nominated":
        nominations = [
          ...nominations.filter((n) => !(n.partyId === p.partyId && n.ministry === p.ministry)),
          { id: p.nominationId, ministry: p.ministry, partyId: p.partyId, sigla: p.sigla, name: p.name },
        ];
        break;
      case "minister.appointed":
        ministers[p.ministry as Ministry] = { name: p.name, partyId: p.partyId ?? null, sigla: p.sigla ?? null, competence: p.competence };
        nominations = nominations.filter((n) => n.id !== p.nominationId);
        changedAtGameTimeMs[p.ministry as Ministry] = e.gameTimeMs;
        break;
      case "minister.dismissed":
        ministers[p.ministry as Ministry] = null;
        changedAtGameTimeMs[p.ministry as Ministry] = e.gameTimeMs;
        break;
    }
  }
  return { ministers, nominations, changedAtGameTimeMs };
}
