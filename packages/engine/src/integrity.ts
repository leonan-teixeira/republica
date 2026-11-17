import { GAME_MONTH_MS, INFLUENCE, INTEGRITY, toCents } from "@republica/config";
import {
  CourtVotePayloadSchema,
  InvestigationOpenPayloadSchema,
  OFFICE_LABELS,
  type CourtVotePayload,
  type InvestigationOpenPayload,
  type SchemeAction,
} from "@republica/contracts";
import { getCard, SCHEME_CARD_IDS } from "@republica/content";
import { deliverCards, scheduleAt } from "./game";
import { news } from "./news";
import { oppositionReportBonus } from "./parties";
import type { CommandHandler, EventDraft, HandlerOutcome, MatchState, ScheduledHandler } from "./pipeline";
import { changeIndicator } from "./population";
import { nextInt } from "./rng";
import { cancel as cancelScheduled } from "./scheduler";
import { formatCredits, officeOf, type CardInstance, type CaseRecord, type Character, type Scheme, type WorldState } from "./world";

interface Out {
  state: MatchState;
  events: EventDraft[];
}

/** Depois de população (6) no mesmo instante. */
const AUDIT_PRIORITY = 7;
const OFFER_PRIORITY = 4;

const withWorld = (state: MatchState, world: WorldState): MatchState => ({ ...state, world });
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const months = (n: number): string => `${n} ${n === 1 ? "mês" : "meses"}`;
const reject = (code: Extract<HandlerOutcome, { accepted: false }>["code"], message: string): HandlerOutcome => ({ accepted: false, code, message });

function putCharacter(state: MatchState, id: string, patch: Partial<Character>): MatchState {
  const c = state.world.characters[id];
  if (!c) return state;
  return withWorld(state, { ...state.world, characters: { ...state.world.characters, [id]: { ...c, ...patch } } });
}

/** Soma influência a um personagem (limitada a 0..100) e avisa só a ele. Sem personagem ou sem ganho, nada muda. */
export function gainInfluence(state: MatchState, id: string | null | undefined, amount: number): { state: MatchState; events: EventDraft[] } {
  const ch = id ? state.world.characters[id] : undefined;
  if (!id || !ch || amount === 0) return { state, events: [] };
  const influence = Math.min(INFLUENCE.max, Math.max(0, ch.influence + amount));
  if (influence === ch.influence) return { state, events: [] };
  const next = withWorld(state, { ...state.world, characters: { ...state.world.characters, [id]: { ...ch, influence } } });
  return { state: next, events: [resourcesEvent(next, id)] };
}

/** Só o próprio personagem vê influência e recursos pessoais. */
export function resourcesEvent(state: MatchState, id: string): EventDraft {
  const c = state.world.characters[id] as Character;
  return {
    type: "resources.updated",
    visibility: "PARTICIPANT",
    audienceIds: [id],
    payload: { influence: c.influence, personalFunds: c.personalFunds, candidacyRestrictedUntilMs: c.candidacyRestrictedUntilMs },
  };
}

const holderOf = (w: WorldState, office: "COURT"): string | null => {
  const h = w.offices[office].holder;
  return h.kind === "HUMAN" ? h.participantId : null;
};

// ---------------------------------------------------------------- proposta clandestina

/** Aceitar, recusar ou denunciar. Chamado pela resposta a uma carta de esquema. */
export function resolveScheme(start: MatchState, card: CardInstance, action: SchemeAction, actor: string): Out {
  const def = getCard(card.definitionId);
  const spec = def.scheme;
  if (!spec || action === "REFUSE") return { state: start, events: [] };
  const w = start.world;
  const me = w.characters[actor];
  if (!me) return { state: start, events: [] };

  if (action === "REPORT") {
    const n = w.counters.scheme + 1;
    let state = withWorld(start, { ...w, counters: { ...w.counters, scheme: n } });
    state = putCharacter(state, actor, {
      trust: clamp(me.trust + INTEGRITY.reportTrustGain, 0, 100),
      influence: clamp(me.influence + INTEGRITY.reportInfluenceGain + oppositionReportBonus(w, actor), 0, 100),
    });
    return {
      state,
      events: [
        resourcesEvent(state, actor),
        { type: "scheme.reported", visibility: "PUBLIC", payload: { reportId: `report-${n}` } },
        news("PRAISE", "Um agente público registrou a denúncia de uma tentativa de suborno. A origem da oferta não foi divulgada.", {
          type: "report",
          id: `report-${n}`,
        }),
      ],
    };
  }

  // ACCEPT
  const n = w.counters.scheme + 1;
  const id = `scheme-${n}`;
  const advantage = toCents(spec.advantageCredits);
  const scheme: Scheme = {
    id,
    participantId: actor,
    cardId: card.id,
    title: def.title,
    advantage,
    strength: spec.baseStrength,
    status: "HIDDEN",
    caseId: null,
    acceptedAtMs: start.clock.gameTimeMs,
  };
  let state = withWorld(start, { ...w, counters: { ...w.counters, scheme: n }, schemes: { ...w.schemes, [id]: scheme } });
  state = putCharacter(state, actor, {
    personalFunds: me.personalFunds + advantage,
    influence: clamp(me.influence + spec.influenceGain, 0, 100),
  });
  return {
    state,
    events: [
      // Registro privado: só o dono recebe. A evidência oculta nunca sai do servidor.
      {
        type: "scheme.accepted",
        visibility: "PARTICIPANT",
        audienceIds: [actor],
        payload: { schemeId: id, title: def.title, conduct: spec.conduct, advantage, influenceGain: spec.influenceGain },
      },
      { type: "evidence.created", visibility: "SERVER_ONLY", payload: { schemeId: id, participantId: actor, strength: spec.baseStrength } },
      resourcesEvent(state, actor),
    ],
  };
}

/** Entrega uma proposta reservada a um humano elegível, sorteado (RNG persistido). */
const schemeOffer: ScheduledHandler = (state, event) => {
  const { index } = event.payload as { index: number };
  const now = event.dueAtGameTimeMs;
  const defId = SCHEME_CARD_IDS[index % SCHEME_CARD_IDS.length] as string;
  const def = getCard(defId);
  const w = state.world;

  const eligible = def.eligibleOffices.flatMap((o) => {
    const h = w.offices[o].holder;
    return h.kind === "HUMAN" ? [h.participantId] : [];
  });
  let next = state;
  let events: EventDraft[] = [];
  if (eligible.length > 0) {
    const [pick, rng] = nextInt(next.rng, eligible.length);
    next = { ...next, rng };
    const delivered = deliverCards(next, defId, now, { onlyParticipantId: eligible[pick] as string });
    next = delivered.state;
    events = delivered.events;
  }
  const nextMonth = Math.round(now / GAME_MONTH_MS) + INTEGRITY.offerEveryMonths;
  if (nextMonth <= w.termMonths) {
    next = scheduleAt(next, nextMonth * GAME_MONTH_MS, "scheme.offer", { index: index + 1 }, OFFER_PRIORITY)[1];
  }
  return { state: next, events };
};

// ---------------------------------------------------------------- descoberta

const caseIdNumber = (id: string): number => Number(id.split("-")[1]);

function activeCaseOf(w: WorldState, participantId: string): CaseRecord | undefined {
  return Object.values(w.cases).find((c) => c.targetParticipantId === participantId && c.stage !== "DECIDED");
}

/**
 * Risco mensal de descoberta, em pontos percentuais: 5 base, +15 com investigação ativa
 * sobre o personagem, +5 por outro esquema não resolvido, no máximo 80.
 */
export function discoveryRisk(w: WorldState, s: Scheme): number {
  const others = Object.values(w.schemes).filter((o) => o.participantId === s.participantId && o.id !== s.id && o.status !== "RESOLVED").length;
  const investigating = activeCaseOf(w, s.participantId)?.stage === "INVESTIGATION";
  return Math.min(
    INTEGRITY.maxRiskPct,
    INTEGRITY.baseRiskPct + (investigating ? INTEGRITY.investigationRiskPct : 0) + INTEGRITY.repeatRiskPct * others,
  );
}

/** Avalia uma vez por esquema por mês, com sorteio persistido (02-SISTEMAS, seção 12). */
const audit: ScheduledHandler = (state, event) => {
  const now = event.dueAtGameTimeMs;
  const month = Math.round(now / GAME_MONTH_MS);
  let next = state;
  const events: EventDraft[] = [];

  const schemes = Object.values(state.world.schemes).sort((a, b) => caseIdNumber(a.id) - caseIdNumber(b.id));
  for (const s of schemes) {
    if (s.status !== "HIDDEN" && s.status !== "INVESTIGATED") continue;
    const w = next.world;
    const target = s.participantId;
    const active = activeCaseOf(w, target);
    // Esquema oculto só é avaliado se o personagem não tem caso em andamento.
    if (s.status === "HIDDEN" && active) continue;

    const risk = discoveryRisk(w, s);
    const [draw, rng] = nextInt(next.rng, 100);
    next = { ...next, rng };
    if (draw >= risk) continue;

    if (s.status === "HIDDEN") {
      const out = raiseSuspicion(next, s, now);
      next = out.state;
      events.push(...out.events);
    } else if (active) {
      const strength = Math.min(100, s.strength + INTEGRITY.evidenceStrength);
      const updatedCase: CaseRecord = { ...active, evidence: active.evidence + 1 };
      next = withWorld(next, {
        ...next.world,
        schemes: { ...next.world.schemes, [s.id]: { ...s, strength } },
        cases: { ...next.world.cases, [active.id]: updatedCase },
      });
      events.push(
        {
          type: "evidence.revealed",
          visibility: "PUBLIC",
          payload: { caseId: active.id, count: updatedCase.evidence, text: "Nova evidência anexada ao processo. Ela ainda precisa ser avaliada pelo colegiado." },
        },
        news("ANNOUNCEMENT", `Investigação ${active.id}: uma nova evidência foi anexada ao processo. A decisão ainda não foi tomada.`, { type: "case", id: active.id }),
      );
    }
  }

  if (month < state.world.termMonths) {
    next = scheduleAt(next, now + GAME_MONTH_MS, "integrity.audit", null, AUDIT_PRIORITY)[1];
  }
  return { state: next, events };
};

function raiseSuspicion(state: MatchState, s: Scheme, now: number): Out {
  const w = state.world;
  const office = officeOf(w, s.participantId);
  if (!office) return { state, events: [] };
  const n = w.counters.case + 1;
  const id = `case-${n}`;
  const autoOpenAt = now + INTEGRITY.autoOpenMonths * GAME_MONTH_MS;
  const [autoId, withAuto] = scheduleAt(state, autoOpenAt, "case.auto_open", { caseId: id }, AUDIT_PRIORITY);
  const record: CaseRecord = {
    id,
    schemeId: s.id,
    targetParticipantId: s.participantId,
    targetOffice: office,
    stage: "SUSPICION",
    openedAtMs: now,
    autoOpenEventId: autoId,
    closeEventId: null,
    evidence: 0,
    courtVote: null,
    decision: null,
  };
  let next = withWorld(withAuto, {
    ...withAuto.world,
    counters: { ...withAuto.world.counters, case: n },
    schemes: { ...withAuto.world.schemes, [s.id]: { ...s, status: "SUSPECTED", caseId: id } },
    cases: { ...withAuto.world.cases, [id]: record },
  });
  const me = next.world.characters[s.participantId] as Character;
  next = putCharacter(next, s.participantId, { trust: clamp(me.trust - INTEGRITY.suspicionTrustLoss, 0, 100) });
  return {
    state: next,
    events: [
      {
        type: "suspicion.raised",
        visibility: "PUBLIC",
        payload: { caseId: id, targetParticipantId: s.participantId, targetOffice: office, autoOpenAtGameTimeMs: autoOpenAt },
      },
      // Suspeita não é condenação: o texto diz isso, e não revela valor nem conduta.
      news(
        "CRITICISM",
        `Surgiram indícios de irregularidade envolvendo o ${OFFICE_LABELS[office]} (caso ${id}). Por enquanto é apenas suspeita: nada foi provado.`,
        { type: "case", id },
      ),
    ],
  };
}

// ---------------------------------------------------------------- investigação

function openCase(state: MatchState, record: CaseRecord, byParticipantId: string | null, now: number): Out {
  let next = state;
  if (record.autoOpenEventId) next = { ...next, scheduler: cancelScheduled(next.scheduler, record.autoOpenEventId) };
  const closesAt = now + INTEGRITY.investigationMonths * GAME_MONTH_MS;
  const [closeId, withClose] = scheduleAt(next, closesAt, "case.close", { caseId: record.id }, AUDIT_PRIORITY);
  const scheme = withClose.world.schemes[record.schemeId] as Scheme;
  next = withWorld(withClose, {
    ...withClose.world,
    schemes: { ...withClose.world.schemes, [scheme.id]: { ...scheme, status: "INVESTIGATED" } },
    cases: { ...withClose.world.cases, [record.id]: { ...record, stage: "INVESTIGATION", autoOpenEventId: null, closeEventId: closeId } },
  });
  return {
    state: next,
    events: [
      {
        type: "investigation.opened",
        visibility: "PUBLIC",
        payload: { caseId: record.id, byParticipantId, exOfficio: byParticipantId === null, closesAtGameTimeMs: closesAt },
      },
      news(
        "ANNOUNCEMENT",
        byParticipantId
          ? `O STF abriu investigação no caso ${record.id}. O colegiado decide em até ${months(INTEGRITY.investigationMonths)}.`
          : `A investigação do caso ${record.id} foi aberta de ofício. O colegiado decide em até ${months(INTEGRITY.investigationMonths)}.`,
        { type: "case", id: record.id },
      ),
    ],
  };
}

export const investigationOpenHandler: CommandHandler<InvestigationOpenPayload> = {
  schema: InvestigationOpenPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const record = state.world.cases[payload.caseId];
    if (!record) return reject("INVALID_PAYLOAD", "Caso inexistente.");
    if (holderOf(state.world, "COURT") !== actorParticipantId) return reject("FORBIDDEN", "Só a presidência do STF abre investigações.");
    if (record.targetParticipantId === actorParticipantId) return reject("FORBIDDEN", "Você está impedido: o caso envolve o seu próprio cargo.");
    if (record.stage !== "SUSPICION") return reject("INVALID_TRANSITION", "Este caso não está mais na fase de suspeita.");
    const out = openCase(state, record, actorParticipantId, state.clock.gameTimeMs);
    return { accepted: true, state: out.state, events: out.events };
  },
};

const caseAutoOpen: ScheduledHandler = (state, event) => {
  const { caseId } = event.payload as { caseId: string };
  const record = state.world.cases[caseId];
  if (!record || record.stage !== "SUSPICION") return { state, events: [] };
  return openCase(state, record, null, event.dueAtGameTimeMs);
};

export const courtVoteHandler: CommandHandler<CourtVotePayload> = {
  schema: CourtVotePayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const record = state.world.cases[payload.caseId];
    if (!record) return reject("INVALID_PAYLOAD", "Caso inexistente.");
    if (holderOf(state.world, "COURT") !== actorParticipantId) return reject("FORBIDDEN", "Só quem preside o STF vota neste colegiado.");
    if (record.targetParticipantId === actorParticipantId) return reject("FORBIDDEN", "Você está impedido: o caso envolve o seu próprio cargo.");
    if (record.stage !== "INVESTIGATION") return reject("INVALID_TRANSITION", "Só há voto durante a investigação.");
    if (record.courtVote) return reject("ALREADY_PROCESSED", "Você já votou neste caso.");
    const next = withWorld(state, {
      ...state.world,
      cases: { ...state.world.cases, [record.id]: { ...record, courtVote: { participantId: actorParticipantId, vote: payload.vote } } },
    });
    return {
      accepted: true,
      state: next,
      // O voto fica reservado até a decisão do colegiado.
      events: [{ type: "court.vote_recorded", visibility: "PARTICIPANT", audienceIds: [actorParticipantId], payload: { caseId: record.id, vote: payload.vote } }],
    };
  },
};

// ---------------------------------------------------------------- decisão

const caseClose: ScheduledHandler = (state, event) => {
  const { caseId } = event.payload as { caseId: string };
  const record = state.world.cases[caseId];
  if (!record || record.stage !== "INVESTIGATION") return { state, events: [] };
  const scheme = state.world.schemes[record.schemeId] as Scheme;
  const now = event.dueAtGameTimeMs;

  // Quatro membros virtuais votam por limiares documentados; o quinto voto é do jogador, se houver.
  const votes: { member: string; vote: "CONDEMN" | "ACQUIT" | "ABSENT" }[] = INTEGRITY.virtualThresholds.map((th, i) => ({
    member: `Membro virtual ${i + 1}`,
    vote: scheme.strength >= th ? "CONDEMN" : "ACQUIT",
  }));
  votes.push({ member: "Presidência do STF", vote: record.courtVote?.vote ?? "ABSENT" });
  const condemn = votes.filter((v) => v.vote === "CONDEMN").length;
  const guilty = condemn >= INTEGRITY.condemnVotes;

  const target = record.targetParticipantId;
  const me = state.world.characters[target] as Character;
  let next = state;
  const events: EventDraft[] = [];
  const consequences = { trustLoss: 0, influenceLoss: 0, fine: 0, restrictedUntilGameTimeMs: null as number | null };

  if (guilty) {
    consequences.trustLoss = Math.min(me.trust, INTEGRITY.guiltyTrustLoss);
    consequences.influenceLoss = Math.min(me.influence, INTEGRITY.guiltyInfluenceLoss);
    consequences.fine = Math.floor((me.personalFunds * INTEGRITY.finePct) / 100);
    consequences.restrictedUntilGameTimeMs = now + INTEGRITY.restrictionMonths * GAME_MONTH_MS;
    next = putCharacter(next, target, {
      trust: me.trust - consequences.trustLoss,
      influence: me.influence - consequences.influenceLoss,
      personalFunds: me.personalFunds - consequences.fine,
      candidacyRestrictedUntilMs: consequences.restrictedUntilGameTimeMs,
    });
  } else {
    next = putCharacter(next, target, { trust: clamp(me.trust + INTEGRITY.acquittalTrustGain, 0, 100) });
  }
  next = withWorld(next, {
    ...next.world,
    schemes: { ...next.world.schemes, [scheme.id]: { ...scheme, status: "RESOLVED" } },
    cases: { ...next.world.cases, [record.id]: { ...record, stage: "DECIDED", decision: guilty ? "GUILTY" : "ACQUITTED", closeEventId: null } },
  });

  events.push({
    type: "investigation.concluded",
    visibility: "PUBLIC",
    payload: {
      caseId: record.id,
      targetParticipantId: target,
      targetOffice: record.targetOffice,
      decision: guilty ? "GUILTY" : "ACQUITTED",
      votes,
      evidenceCount: record.evidence,
      consequences,
    },
  });
  if (guilty) {
    // Só agora, com a decisão concluída, o esquema e seus valores se tornam públicos.
    events.push({
      type: "scheme.exposed",
      visibility: "PUBLIC",
      payload: { caseId: record.id, title: scheme.title, advantage: scheme.advantage },
    });
    const stab = changeIndicator(next, "stability", -INTEGRITY.guiltyStabilityLoss, { type: "case", id: record.id });
    next = stab.state;
    events.push(...stab.events);
    events.push(
      news(
        "CRITICISM",
        `O colegiado condenou o ${OFFICE_LABELS[record.targetOffice]} no caso ${record.id} por ${condemn} votos a ${5 - condemn}. Multa de ${formatCredits(consequences.fine)} créditos, perda de confiança e de influência e restrição de candidatura por ${months(INTEGRITY.restrictionMonths)}. O jogador segue no cargo.`,
        { type: "case", id: record.id },
      ),
    );
  } else {
    events.push(
      news(
        "RESULT",
        `O colegiado absolveu o ${OFFICE_LABELS[record.targetOffice]} no caso ${record.id}: as provas não bastaram (${5 - condemn} votos a ${condemn}).`,
        { type: "case", id: record.id },
      ),
    );
  }
  events.push(resourcesEvent(next, target));
  return { state: next, events };
};

export const integrityCommands = {
  "investigation.open": investigationOpenHandler,
  "court.vote": courtVoteHandler,
} as const;

export const integrityScheduled = {
  "scheme.offer": schemeOffer,
  "integrity.audit": audit,
  "case.auto_open": caseAutoOpen,
  "case.close": caseClose,
} as const;

export const INTEGRITY_AUDIT_PRIORITY = AUDIT_PRIORITY;
export const INTEGRITY_OFFER_PRIORITY = OFFER_PRIORITY;
