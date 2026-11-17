import { CABINET, GAME_MONTH_MS, toCents } from "@republica/config";
import {
  COMPETENCE_LABELS,
  MINISTRIES,
  MINISTRY_LABELS,
  MINISTRY_SECTOR,
  MinisterAppointPayloadSchema,
  MinisterDismissPayloadSchema,
  MinisterNominatePayloadSchema,
  TECH_NOMINATION,
  type Competence,
  type MinisterAppointPayload,
  type MinisterDismissPayload,
  type MinisterNominatePayload,
  type Ministry,
  type Sector,
} from "@republica/contracts";
import { gainInfluence } from "./integrity";
import { news } from "./news";
import type { CommandHandler, EventDraft, HandlerOutcome, MatchState } from "./pipeline";
import { changeIndicator } from "./population";
import type { WorldState } from "./world";

/**
 * Ministérios (presidencialismo de coalizão). Partidos indicam nomes; a Presidência nomeia,
 * troca e demite, pagando influência. Ministro de partido: o partido vira base do governo,
 * seus membros ganham influência e apoio das bancadas. Ministros não são jogadores.
 */

export interface Minister {
  name: string;
  partyId: string | null;
  competence: Competence;
  appointedAtMs: number;
}

export interface Nomination {
  id: string;
  ministry: Ministry;
  partyId: string;
  name: string;
  byParticipantId: string;
  atMs: number;
}

export interface CabinetState {
  ministers: Record<Ministry, Minister | null>;
  nominations: Nomination[];
  changedAtMs: Partial<Record<Ministry, number>>;
  counter: number;
}

const empty = (): CabinetState => ({
  ministers: Object.fromEntries(MINISTRIES.map((m) => [m, null])) as Record<Ministry, Minister | null>,
  nominations: [],
  changedAtMs: {},
  counter: 0,
});

/** Partidas anteriores aos ministérios: gabinete vazio. */
export const cabinetOf = (w: WorldState): CabinetState => w.cabinet ?? empty();

const reject = (code: "FORBIDDEN" | "INVALID_TRANSITION" | "INVALID_PAYLOAD" | "INSUFFICIENT_FUNDS", message: string): HandlerOutcome => ({
  accepted: false,
  code,
  message,
});
const months = (n: number) => `${n} ${n === 1 ? "mês" : "meses"}`;

/** Peso do ministério ocupado (0 se vago). */
export function ministryWeight(w: WorldState, ministry: Ministry): number {
  const m = cabinetOf(w).ministers[ministry];
  return m ? CABINET.competence[m.competence] : 0;
}

export function partiesInCabinet(w: WorldState): Set<string> {
  return new Set(
    Object.values(cabinetOf(w).ministers)
      .map((m) => m?.partyId)
      .filter((id): id is string => !!id),
  );
}

/** Oposição de fato: partido de oposição que aceitou ministério passa a ser base do governo. */
export function effectiveOpposition(w: WorldState, partyId: string | null | undefined): boolean | null {
  if (!partyId) return null;
  const party = w.parties?.[partyId];
  if (!party) return null;
  return party.opposition && !partiesInCabinet(w).has(partyId);
}

/** Extra de serviço público nas leis do setor, quando o ministério do setor está ocupado. */
export function sectorProgramBonus(w: WorldState, sector: Sector): number {
  const ministry = (Object.keys(MINISTRY_SECTOR) as Ministry[]).find((m) => MINISTRY_SECTOR[m] === sector);
  return ministry ? CABINET.effects.sectorProgramBonus * ministryWeight(w, ministry) : 0;
}

/** Apoio extra das bancadas: Casa Civil ajuda governistas; partido com ministro ajuda os próprios membros. */
export function cabinetBancadaBonus(w: WorldState, authorId: string): number {
  const partyId = w.characters[authorId]?.partyId ?? null;
  const governista = effectiveOpposition(w, partyId) === false || w.offices.PRESIDENT?.holder.kind === "HUMAN" && w.offices.PRESIDENT.holder.participantId === authorId;
  const casaCivil = governista ? CABINET.effects.casaCivilBancadaBonus * ministryWeight(w, "CASA_CIVIL") : 0;
  const party = partyId && partiesInCabinet(w).has(partyId) ? CABINET.partyBancadaBonus : 0;
  return casaCivil + party;
}

/** Receita extra da Fazenda no mês, em centésimos. */
export const fazendaRevenue = (w: WorldState): number => Math.round(toCents(CABINET.effects.fazendaIncomeCredits) * ministryWeight(w, "FAZENDA"));

/** Fechamento do mês: Justiça sustenta a estabilidade; partidos com ministro ganham influência. */
export function cabinetMonthly(state: MatchState, month: number): { state: MatchState; events: EventDraft[] } {
  let next = state;
  const events: EventDraft[] = [];
  const justice = CABINET.effects.justicaStabilityPerMonth * ministryWeight(state.world, "JUSTICA");
  if (justice > 0) {
    const r = changeIndicator(next, "stability", justice, { type: "cabinet", id: "JUSTICA" });
    next = r.state;
    events.push(...r.events);
  }
  if (month > 0 && month % CABINET.partyInfluenceEveryMonths === 0) {
    const parties = partiesInCabinet(next.world);
    for (const id of Object.keys(next.world.characters).sort()) {
      const p = next.world.characters[id]!.partyId;
      if (!p || !parties.has(p)) continue;
      const g = gainInfluence(next, id, CABINET.partyInfluenceGain);
      next = g.state;
      events.push(...g.events);
    }
  }
  return { state: next, events };
}

// ---------------------------------------------------------------- comandos

const withCabinet = (state: MatchState, cabinet: CabinetState): MatchState => ({ ...state, world: { ...state.world, cabinet } });

const isPresident = (w: WorldState, id: string) => w.offices.PRESIDENT.holder.kind === "HUMAN" && w.offices.PRESIDENT.holder.participantId === id;

function cooldownLeft(c: CabinetState, ministry: Ministry, now: number): number {
  const last = c.changedAtMs[ministry];
  if (last === undefined) return 0;
  const left = last + CABINET.changeCooldownMonths * GAME_MONTH_MS - now;
  return left > 0 ? Math.ceil(left / GAME_MONTH_MS) : 0;
}

/** Tira o ministro atual: o partido dele perde o cargo e seus membros perdem influência. */
function removeCurrent(state: MatchState, ministry: Ministry): { state: MatchState; events: EventDraft[]; removed: Minister | null } {
  const c = cabinetOf(state.world);
  const current = c.ministers[ministry];
  if (!current) return { state, events: [], removed: null };
  let next = withCabinet(state, { ...c, ministers: { ...c.ministers, [ministry]: null } });
  const events: EventDraft[] = [];
  if (current.partyId) {
    for (const id of Object.keys(next.world.characters).sort()) {
      if (next.world.characters[id]!.partyId !== current.partyId) continue;
      const g = gainInfluence(next, id, -CABINET.dismissPartyPenalty);
      next = g.state;
      events.push(...g.events);
    }
  }
  return { state: next, events, removed: current };
}

export const ministerNominateHandler: CommandHandler<MinisterNominatePayload> = {
  schema: MinisterNominatePayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const partyId = w.characters[actorParticipantId]?.partyId ?? null;
    const party = partyId ? w.parties?.[partyId] : undefined;
    if (!partyId || !party) return reject("FORBIDDEN", "Só quem tem partido indica ministros.");
    const c = cabinetOf(w);
    const id = `nomination-${c.counter + 1}`;
    // Uma indicação por partido e ministério: a nova substitui a anterior.
    const nominations = [
      ...c.nominations.filter((n) => !(n.partyId === partyId && n.ministry === payload.ministry)),
      { id, ministry: payload.ministry, partyId, name: payload.name, byParticipantId: actorParticipantId, atMs: state.clock.gameTimeMs },
    ];
    return {
      accepted: true,
      state: withCabinet(state, { ...c, nominations, counter: c.counter + 1 }),
      events: [
        {
          type: "minister.nominated",
          visibility: "PUBLIC",
          payload: { nominationId: id, ministry: payload.ministry, partyId, sigla: party.sigla, name: payload.name, byParticipantId: actorParticipantId },
        },
        news("ANNOUNCEMENT", `O ${party.sigla} indicou ${payload.name} para o ${MINISTRY_LABELS[payload.ministry]}.`, { type: "cabinet", id: payload.ministry }),
      ],
    };
  },
};

export const ministerAppointHandler: CommandHandler<MinisterAppointPayload> = {
  schema: MinisterAppointPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    if (!isPresident(w, actorParticipantId)) return reject("FORBIDDEN", "Só a Presidência nomeia ministros.");
    const c = cabinetOf(w);
    const now = state.clock.gameTimeMs;
    const wait = cooldownLeft(c, payload.ministry, now);
    if (wait > 0) return reject("INVALID_TRANSITION", `Este ministério mudou há pouco. Espere mais ${months(wait)}.`);
    const tech = payload.nominationId === TECH_NOMINATION;
    const nomination = tech ? null : c.nominations.find((n) => n.id === payload.nominationId && n.ministry === payload.ministry);
    if (!tech && !nomination) return reject("INVALID_PAYLOAD", "Indicação não encontrada para este ministério.");
    const occupied = c.ministers[payload.ministry] !== null;
    const cost = (tech ? CABINET.appointCost.tech : CABINET.appointCost.party) + (occupied ? CABINET.dismissCost : 0);
    const me = w.characters[actorParticipantId]!;
    if (me.influence < cost) {
      return reject("INSUFFICIENT_FUNDS", `Nomear${occupied ? " (trocando o atual)" : ""} custa ${cost} de influência e você tem ${me.influence}.`);
    }

    const out = removeCurrent(state, payload.ministry);
    let next = out.state;
    const minister: Minister = {
      name: tech ? "Técnico(a) sem partido" : nomination!.name,
      partyId: tech ? null : nomination!.partyId,
      competence: tech ? "FORTE" : "MEDIA",
      appointedAtMs: now,
    };
    const cab = cabinetOf(next.world);
    next = withCabinet(next, {
      ...cab,
      ministers: { ...cab.ministers, [payload.ministry]: minister },
      nominations: cab.nominations.filter((n) => n.id !== payload.nominationId),
      changedAtMs: { ...cab.changedAtMs, [payload.ministry]: now },
    });
    const paid = gainInfluence(next, actorParticipantId, -cost);
    next = paid.state;
    const sigla = minister.partyId ? w.parties?.[minister.partyId]?.sigla ?? null : null;
    return {
      accepted: true,
      state: next,
      events: [
        ...(out.removed
          ? [{ type: "minister.dismissed", visibility: "PUBLIC" as const, payload: { ministry: payload.ministry, name: out.removed.name, partyId: out.removed.partyId } }]
          : []),
        {
          type: "minister.appointed",
          visibility: "PUBLIC",
          payload: { ministry: payload.ministry, name: minister.name, partyId: minister.partyId, sigla, competence: minister.competence, nominationId: payload.nominationId },
        },
        ...out.events,
        ...paid.events,
        news(
          "ANNOUNCEMENT",
          `A Presidência nomeou ${minister.name}${sigla ? ` (${sigla})` : ", sem partido"} para o ${MINISTRY_LABELS[payload.ministry]}${
            out.removed ? `, no lugar de ${out.removed.name}` : ""
          }: ${COMPETENCE_LABELS[minister.competence]}.`,
          { type: "cabinet", id: payload.ministry },
        ),
      ],
    };
  },
};

export const ministerDismissHandler: CommandHandler<MinisterDismissPayload> = {
  schema: MinisterDismissPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    if (!isPresident(w, actorParticipantId)) return reject("FORBIDDEN", "Só a Presidência demite ministros.");
    const c = cabinetOf(w);
    if (!c.ministers[payload.ministry]) return reject("INVALID_TRANSITION", "Este ministério já está vago.");
    const now = state.clock.gameTimeMs;
    const wait = cooldownLeft(c, payload.ministry, now);
    if (wait > 0) return reject("INVALID_TRANSITION", `Este ministério mudou há pouco. Espere mais ${months(wait)}.`);
    const me = w.characters[actorParticipantId]!;
    if (me.influence < CABINET.dismissCost) return reject("INSUFFICIENT_FUNDS", `Demitir custa ${CABINET.dismissCost} de influência e você tem ${me.influence}.`);
    const out = removeCurrent(state, payload.ministry);
    const cab = cabinetOf(out.state.world);
    let next = withCabinet(out.state, { ...cab, changedAtMs: { ...cab.changedAtMs, [payload.ministry]: now } });
    const paid = gainInfluence(next, actorParticipantId, -CABINET.dismissCost);
    next = paid.state;
    const removed = out.removed!;
    const sigla = removed.partyId ? w.parties?.[removed.partyId]?.sigla : null;
    return {
      accepted: true,
      state: next,
      events: [
        { type: "minister.dismissed", visibility: "PUBLIC", payload: { ministry: payload.ministry, name: removed.name, partyId: removed.partyId } },
        ...out.events,
        ...paid.events,
        news("CRITICISM", `A Presidência demitiu ${removed.name}${sigla ? ` (${sigla})` : ""} do ${MINISTRY_LABELS[payload.ministry]}. O cargo está vago.`, {
          type: "cabinet",
          id: payload.ministry,
        }),
      ],
    };
  },
};

export const cabinetCommands = {
  "minister.nominate": ministerNominateHandler,
  "minister.appoint": ministerAppointHandler,
  "minister.dismiss": ministerDismissHandler,
} as const;
