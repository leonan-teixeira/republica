import { INFLUENCE } from "@republica/config";
import { effectiveOpposition } from "./cabinet";
import { gainInfluence } from "./integrity";
import type { EventDraft, MatchState } from "./pipeline";
import type { Party, WorldState } from "./world";

/**
 * Partidos (criados no lobby). Efeitos leves e públicos, só em influência:
 * - lei sancionada: cada governista ganha um pouco;
 * - projeto de autor governista rejeitado ou vetado: cada membro da oposição ganha um pouco;
 * - denúncia feita por alguém da oposição rende um bônus extra.
 * Bancadas e votos não mudam por causa de partido.
 */

export interface PartyInput extends Party {
  memberIds: readonly string[];
}

export function partyOf(w: WorldState, participantId: string): Party | null {
  const id = w.characters[participantId]?.partyId;
  return id ? (w.parties?.[id] ?? null) : null;
}

/** Lado de fato: partido de oposição com ministro conta como base do governo. */
const membersWhere = (w: WorldState, opposition: boolean): string[] =>
  Object.keys(w.characters)
    .sort()
    .filter((id) => effectiveOpposition(w, w.characters[id]?.partyId) === opposition);

function rewardAll(state: MatchState, ids: readonly string[], amount: number): { state: MatchState; events: EventDraft[] } {
  let next = state;
  const events: EventDraft[] = [];
  for (const id of ids) {
    const r = gainInfluence(next, id, amount);
    next = r.state;
    events.push(...r.events);
  }
  return { state: next, events };
}

/** Lei sancionada: governistas somam influência (o autor também recebe o próprio bônus de autoria). */
export function rewardLawSanctioned(state: MatchState): { state: MatchState; events: EventDraft[] } {
  return rewardAll(state, membersWhere(state.world, false), INFLUENCE.party.governingLawSanctioned);
}

/** Projeto de autor governista rejeitado ou vetado: a oposição soma influência. */
export function rewardGovernmentBillDefeated(state: MatchState, authorParticipantId: string): { state: MatchState; events: EventDraft[] } {
  if (effectiveOpposition(state.world, state.world.characters[authorParticipantId]?.partyId) !== false) return { state, events: [] };
  return rewardAll(state, membersWhere(state.world, true), INFLUENCE.party.oppositionGovernmentBillDefeated);
}

/** Bônus extra de denúncia para quem é da oposição. */
export const oppositionReportBonus = (w: WorldState, reporterId: string): number =>
  effectiveOpposition(w, w.characters[reporterId]?.partyId) === true ? INFLUENCE.party.oppositionReportBonus : 0;

/** Aplica os partidos do lobby ao mundo inicial. Ignora membros que não são participantes. */
export function applyParties(w: WorldState, parties: readonly PartyInput[]): { world: WorldState; events: EventDraft[] } {
  if (parties.length === 0) return { world: w, events: [] };
  const characters = { ...w.characters };
  const table: Record<string, Party> = {};
  const formed: { id: string; sigla: string; opposition: boolean; memberIds: string[] }[] = [];
  for (const p of parties) {
    const members = [...new Set(p.memberIds)].filter((id) => characters[id]).sort();
    if (members.length === 0) continue;
    table[p.id] = { id: p.id, sigla: p.sigla, opposition: p.opposition };
    for (const id of members) characters[id] = { ...characters[id]!, partyId: p.id };
    formed.push({ id: p.id, sigla: p.sigla, opposition: p.opposition, memberIds: members });
  }
  if (formed.length === 0) return { world: w, events: [] };
  return {
    world: { ...w, characters, parties: table },
    events: [{ type: "parties.formed", visibility: "PUBLIC", payload: { parties: formed } }],
  };
}
