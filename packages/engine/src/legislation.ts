import { GAME_MONTH_MS, INFLUENCE, LEGISLATION, POPULATION, toCents } from "@republica/config";
import {
  BillAmendPayloadSchema,
  BillProposePayloadSchema,
  BillRefPayloadSchema,
  BILL_STAGE_LABELS,
  FINAL_STAGES,
  OFFICE_LABELS,
  PROPOSER_OFFICES,
  REGION_LABELS,
  SECTOR_LABELS,
  type BancadaTendency,
  type BancadaVote,
  type BillAmendPayload,
  type BillProposePayload,
  type BillRefPayload,
  type BillStage,
  type House,
  type Office,
  type RegionId,
  type Sector,
  type Tendency,
} from "@republica/contracts";
import { baseSupport, bancadasOf, type Bancada } from "@republica/content";
import { changeRegionServices, scheduleAt } from "./game";
import { changeIndicator, creditShares } from "./population";
import { gainInfluence } from "./integrity";
import { news } from "./news";
import { rewardGovernmentBillDefeated, rewardLawSanctioned } from "./parties";
import { cabinetBancadaBonus, sectorProgramBonus } from "./cabinet";
import type { CommandHandler, EventDraft, HandlerOutcome, MatchState, ScheduledHandler } from "./pipeline";
import { nextInt } from "./rng";
import { cancel as cancelScheduled } from "./scheduler";
import { formatCredits, officeOf, type Bill, type WorldState } from "./world";

/** Entre expiração de carta (5) e fim de crise (2): votos fecham antes de prazos de pauta. */
const PRIORITY = { voteClose: 3, deadline: 4 } as const;

interface Out {
  state: MatchState;
  events: EventDraft[];
}

const withWorld = (state: MatchState, world: WorldState): MatchState => ({ ...state, world });
const money = (w: WorldState) => ({ treasury: w.treasury, reserved: w.reserved });
const months = (n: number): string => `${n} ${n === 1 ? "mês" : "meses"}`;
const monthMs = (n: number): number => Math.round(n * GAME_MONTH_MS);

function putBill(state: MatchState, bill: Bill): MatchState {
  return withWorld(state, { ...state.world, bills: { ...state.world.bills, [bill.id]: bill } });
}

const reject = (code: Extract<HandlerOutcome, { accepted: false }>["code"], message: string): HandlerOutcome => ({
  accepted: false,
  code,
  message,
});

const titleOf = (sector: Sector, region: RegionId): string =>
  `Programa de ${SECTOR_LABELS[sector]} na região ${REGION_LABELS[region]}`;

const houseOfStage = (stage: BillStage): House | null =>
  stage === "CHAMBER_AGENDA" || stage === "CHAMBER_VOTE" ? "CHAMBER" : stage === "SENATE_REVIEW" || stage === "SENATE_VOTE" ? "SENATE" : null;

const isFinal = (stage: BillStage): boolean => FINAL_STAGES.includes(stage);

/** Visão enviada nos eventos. Tudo aqui é público: a tramitação é transparente. */
function termsPayload(bill: Bill) {
  return {
    sector: bill.sector,
    region: bill.regionId,
    investment: bill.investment,
    durationMonths: bill.durationMonths,
  };
}

// ---------------------------------------------------------------- bancadas

function tendencyOf(support: number): Tendency {
  if (support > LEGISLATION.tendencyBand) return "FAVORAVEL";
  if (support <= -LEGISLATION.tendencyBand) return "CONTRARIA";
  return "INDECISA";
}

/** Apoio em centésimos: compatibilidade + benefício regional + acordos - custo político. */
function supportOf(b: Bancada, bill: Bill, publicSupport: boolean, bonus = 0): number {
  return baseSupport(b, { sector: bill.sector, region: bill.regionId, investment: bill.investment / 100 }) + (publicSupport ? LEGISLATION.supportBonus : 0) + bonus;
}

/** Acordos ativos do autor somam apoio aos projetos dele (02-SISTEMAS, seção 6). Validade e cumprimento: expiram no prazo. */
export function agreementBonus(w: WorldState, bill: Bill, nowMs: number): number {
  const ch = w.characters[bill.authorParticipantId];
  const agreements = ch ? ch.agreements.filter((a) => a.expiresAtMs > nowMs).reduce((s, a) => s + a.bonus, 0) : 0;
  // Ministérios: Casa Civil ajuda governistas; partido com ministro ganha apoio nas bancadas.
  return agreements + cabinetBancadaBonus(w, bill.authorParticipantId);
}

function tendencies(bill: Bill, house: House, publicSupport: boolean, bonus = 0): BancadaTendency[] {
  return bancadasOf(house).map((b) => ({
    bancadaId: b.id,
    name: b.name,
    tendency: tendencyOf(supportOf(b, bill, publicSupport, bonus)),
  }));
}

function holderOf(world: WorldState, office: Office): string | null {
  const h = world.offices[office].holder;
  return h.kind === "HUMAN" ? h.participantId : null;
}

function getBill(state: MatchState, billId: string): Bill | null {
  return state.world.bills[billId] ?? null;
}

// ---------------------------------------------------------------- propor

export const billProposeHandler: CommandHandler<BillProposePayload> = {
  schema: BillProposePayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const w = state.world;
    const office = officeOf(w, actorParticipantId);
    if (!office || !PROPOSER_OFFICES.includes(office)) {
      return reject("FORBIDDEN", "Seu cargo não pode protocolar projetos de lei.");
    }
    const open = Object.values(w.bills).filter((b) => b.authorParticipantId === actorParticipantId && !isFinal(b.stage)).length;
    if (open >= LEGISLATION.maxOpenBillsPerAuthor) {
      return reject(
        "INVALID_TRANSITION",
        `Você já tem ${open} projetos em tramitação (limite: ${LEGISLATION.maxOpenBillsPerAuthor}). Espere algum terminar.`,
      );
    }

    const n = w.counters.bill + 1;
    const billId = `bill-${n}`;
    const now = state.clock.gameTimeMs;
    const deadline = now + monthMs(LEGISLATION.agendaDeadlineMonths);
    const [deadlineId, scheduled] = scheduleAt(state, deadline, "bill.agenda_expire", { billId, serial: 1 }, PRIORITY.deadline);

    const bill: Bill = {
      id: billId,
      title: titleOf(payload.sector, payload.region),
      sector: payload.sector,
      regionId: payload.region,
      investment: toCents(payload.investment),
      durationMonths: payload.durationMonths,
      justification: payload.justification,
      authorParticipantId: actorParticipantId,
      authorOffice: office,
      version: 1,
      returns: 0,
      stage: "CHAMBER_AGENDA",
      stageSerial: 1,
      supporters: [],
      executorParticipantId: null,
      deadlineEventId: deadlineId,
      vote: null,
      program: null,
    };
    const next = putBill(withWorld(scheduled, { ...scheduled.world, counters: { ...w.counters, bill: n } }), bill);
    return {
      accepted: true,
      state: next,
      events: [
        {
          type: "bill.proposed",
          visibility: "PUBLIC",
          payload: {
            billId,
            title: bill.title,
            ...termsPayload(bill),
            justification: bill.justification,
            authorParticipantId: actorParticipantId,
            authorOffice: office,
            version: 1,
            stage: bill.stage,
            deadlineAtGameTimeMs: deadline,
          },
        },
        news(
          "ANNOUNCEMENT",
          `${OFFICE_LABELS[office]} protocolou o projeto "${bill.title}": ${formatCredits(bill.investment)} créditos em ${months(bill.durationMonths)}. Aguarda pauta na Câmara até o prazo de ${months(LEGISLATION.agendaDeadlineMonths)}.`,
          { type: "bill", id: billId },
        ),
      ],
    };
  },
};

// ---------------------------------------------------------------- pauta

export const billScheduleHandler: CommandHandler<BillRefPayload> = {
  schema: BillRefPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const bill = getBill(state, payload.billId);
    if (!bill) return reject("INVALID_PAYLOAD", "Projeto inexistente.");
    const house: House | null = bill.stage === "CHAMBER_AGENDA" ? "CHAMBER" : bill.stage === "SENATE_REVIEW" ? "SENATE" : null;
    if (!house) return reject("INVALID_TRANSITION", `Este projeto não está aguardando pauta (situação: ${BILL_STAGE_LABELS[bill.stage]}).`);
    if (holderOf(state.world, house) !== actorParticipantId) {
      return reject("FORBIDDEN", `Só a presidência ${house === "CHAMBER" ? "da Câmara" : "do Senado"} pode pautar este projeto.`);
    }
    const busy = Object.values(state.world.bills).find((b) => b.vote?.house === house && b.id !== bill.id);
    if (busy) {
      return reject(
        "INVALID_TRANSITION",
        `Já existe uma votação em andamento ${house === "CHAMBER" ? "na Câmara" : "no Senado"} ("${busy.title}"). Espere o encerramento.`,
      );
    }

    const now = state.clock.gameTimeMs;
    const closesAt = now + monthMs(LEGISLATION.voteWindowMonths);
    let next = state;
    if (bill.deadlineEventId) next = { ...next, scheduler: cancelScheduled(next.scheduler, bill.deadlineEventId) };
    const serial = bill.stageSerial + 1;
    const [closeId, withClose] = scheduleAt(next, closesAt, "vote.close", { billId: bill.id, serial }, PRIORITY.voteClose);
    const stage: BillStage = house === "CHAMBER" ? "CHAMBER_VOTE" : "SENATE_VOTE";
    next = putBill(withClose, {
      ...bill,
      stage,
      stageSerial: serial,
      deadlineEventId: null,
      vote: { house, closesAtMs: closesAt, closeEventId: closeId, supportedBy: null },
    });
    return {
      accepted: true,
      state: next,
      events: [
        {
          type: "vote.opened",
          visibility: "PUBLIC",
          payload: {
            billId: bill.id,
            house,
            version: bill.version,
            stage,
            deadlineAtGameTimeMs: closesAt,
            byParticipantId: actorParticipantId,
            tendencies: tendencies(bill, house, false, agreementBonus(state.world, bill, now)),
          },
        },
        news(
          "ANNOUNCEMENT",
          `${house === "CHAMBER" ? "A Câmara" : "O Senado"} pautou "${bill.title}". A votação das bancadas fica aberta por cerca de três semanas.`,
          { type: "bill", id: bill.id },
        ),
      ],
    };
  },
};

// ---------------------------------------------------------------- apoio público

export const billSupportHandler: CommandHandler<BillRefPayload> = {
  schema: BillRefPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const bill = getBill(state, payload.billId);
    if (!bill) return reject("INVALID_PAYLOAD", "Projeto inexistente.");
    if (!bill.vote || (bill.stage !== "CHAMBER_VOTE" && bill.stage !== "SENATE_VOTE")) {
      return reject("INVALID_TRANSITION", "Este projeto não está em votação.");
    }
    const house = bill.vote.house;
    if (holderOf(state.world, house) !== actorParticipantId) {
      return reject("FORBIDDEN", `Só a presidência ${house === "CHAMBER" ? "da Câmara" : "do Senado"} registra apoio nesta votação.`);
    }
    if (bill.vote.supportedBy) return reject("ALREADY_PROCESSED", "Você já registrou apoio a este projeto nesta votação.");
    if (state.clock.gameTimeMs >= bill.vote.closesAtMs) return reject("DEADLINE_EXPIRED", "A votação já terminou.");

    const updated: Bill = {
      ...bill,
      supporters: bill.supporters.includes(actorParticipantId) ? bill.supporters : [...bill.supporters, actorParticipantId],
      vote: { ...bill.vote, supportedBy: actorParticipantId },
    };
    return {
      accepted: true,
      state: putBill(state, updated),
      events: [
        {
          type: "vote.recorded",
          visibility: "PUBLIC",
          payload: {
            billId: bill.id,
            house,
            kind: "PUBLIC_SUPPORT",
            byParticipantId: actorParticipantId,
            tendencies: tendencies(updated, house, true, agreementBonus(state.world, bill, state.clock.gameTimeMs)),
          },
        },
        news("ANNOUNCEMENT", `${house === "CHAMBER" ? "A presidência da Câmara" : "A presidência do Senado"} declarou apoio público a "${bill.title}".`, {
          type: "bill",
          id: bill.id,
        }),
      ],
    };
  },
};

// ---------------------------------------------------------------- emenda

export const billAmendHandler: CommandHandler<BillAmendPayload> = {
  schema: BillAmendPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const bill = getBill(state, payload.billId);
    if (!bill) return reject("INVALID_PAYLOAD", "Projeto inexistente.");
    if (bill.stage !== "SENATE_REVIEW") {
      return reject("INVALID_TRANSITION", "Só é possível emendar um projeto durante a revisão no Senado.");
    }
    if (holderOf(state.world, "SENATE") !== actorParticipantId) {
      return reject("FORBIDDEN", "Só a presidência do Senado pode emendar na revisão.");
    }
    if (bill.returns >= LEGISLATION.maxReturns) {
      return reject(
        "INVALID_TRANSITION",
        `O projeto já voltou à Câmara ${LEGISLATION.maxReturns} vezes. Agora o Senado só pode votá-lo como está ou deixá-lo expirar.`,
      );
    }

    const c = payload.changes;
    const after = {
      sector: c.sector ?? bill.sector,
      region: c.region ?? bill.regionId,
      investment: c.investment !== undefined ? toCents(c.investment) : bill.investment,
      durationMonths: c.durationMonths ?? bill.durationMonths,
    };
    const before = termsPayload(bill);
    if (
      after.sector === before.sector &&
      after.region === before.region &&
      after.investment === before.investment &&
      after.durationMonths === before.durationMonths
    ) {
      return reject("INVALID_PAYLOAD", "A emenda não altera nenhum termo do projeto.");
    }

    const now = state.clock.gameTimeMs;
    const deadline = now + monthMs(LEGISLATION.agendaDeadlineMonths);
    let next = state;
    if (bill.deadlineEventId) next = { ...next, scheduler: cancelScheduled(next.scheduler, bill.deadlineEventId) };
    const serial = bill.stageSerial + 1;
    const [deadlineId, withDeadline] = scheduleAt(next, deadline, "bill.agenda_expire", { billId: bill.id, serial }, PRIORITY.deadline);
    const updated: Bill = {
      ...bill,
      sector: after.sector,
      regionId: after.region,
      investment: after.investment,
      durationMonths: after.durationMonths,
      title: titleOf(after.sector, after.region),
      version: bill.version + 1,
      returns: bill.returns + 1,
      stage: "CHAMBER_AGENDA",
      stageSerial: serial,
      deadlineEventId: deadlineId,
      vote: null,
    };
    return {
      accepted: true,
      state: putBill(withDeadline, updated),
      events: [
        {
          type: "bill.amended",
          visibility: "PUBLIC",
          payload: {
            billId: bill.id,
            title: updated.title,
            byParticipantId: actorParticipantId,
            byOffice: "SENATE",
            before,
            after: termsPayload(updated),
            justification: payload.justification,
            version: updated.version,
            returns: updated.returns,
            stage: updated.stage,
            deadlineAtGameTimeMs: deadline,
          },
        },
        news(
          "ANNOUNCEMENT",
          `O Senado emendou "${bill.title}" e devolveu o texto à Câmara (devolução ${updated.returns} de ${LEGISLATION.maxReturns}).`,
          { type: "bill", id: bill.id },
        ),
      ],
    };
  },
};

// ---------------------------------------------------------------- votação

const voteClose: ScheduledHandler = (state, event) => {
  const { billId, serial } = event.payload as { billId: string; serial: number };
  const bill = getBill(state, billId);
  if (!bill || !bill.vote || bill.stageSerial !== serial) return { state, events: [] };
  if (bill.stage !== "CHAMBER_VOTE" && bill.stage !== "SENATE_VOTE") return { state, events: [] };

  const house = bill.vote.house;
  const publicSupport = bill.vote.supportedBy !== null;
  const bonus = agreementBonus(state.world, bill, event.dueAtGameTimeMs);
  let rng = state.rng;
  const results: BancadaVote[] = [];
  for (const b of bancadasOf(house)) {
    const [draw, nextRng] = nextInt(rng, 2 * LEGISLATION.voteNoise + 1);
    rng = nextRng;
    const noise = draw - LEGISLATION.voteNoise;
    results.push({ bancadaId: b.id, name: b.name, vote: supportOf(b, bill, publicSupport, bonus) + noise > 0 ? "SIM" : "NAO" });
  }
  const yes = results.filter((r) => r.vote === "SIM").length;
  const no = results.length - yes;
  // Peso igual: aprovar exige mais de 50% do peso total da casa.
  const approved = yes * 2 > results.length;

  const now = event.dueAtGameTimeMs;
  let next: MatchState = { ...state, rng };
  let stage: BillStage;
  let deadline: number | null = null;
  let deadlineId: string | null = null;
  const serial2 = bill.stageSerial + 1;
  if (!approved) {
    stage = "REJECTED";
  } else if (house === "CHAMBER") {
    stage = "SENATE_REVIEW";
    deadline = now + monthMs(LEGISLATION.agendaDeadlineMonths);
    [deadlineId, next] = scheduleAt(next, deadline, "bill.agenda_expire", { billId, serial: serial2 }, PRIORITY.deadline);
  } else {
    stage = "AWAITING_SANCTION";
    deadline = now + monthMs(LEGISLATION.sanctionMonths);
    [deadlineId, next] = scheduleAt(next, deadline, "bill.sanction_expire", { billId, serial: serial2 }, PRIORITY.deadline);
  }
  next = putBill(next, { ...bill, stage, stageSerial: serial2, deadlineEventId: deadlineId, vote: null });
  const partyEvents: EventDraft[] = [];
  if (!approved) {
    const r = rewardGovernmentBillDefeated(next, bill.authorParticipantId);
    next = r.state;
    partyEvents.push(...r.events);
  }

  const houseName = house === "CHAMBER" ? "Câmara" : "Senado";
  const text = !approved
    ? `${houseName} rejeitou "${bill.title}" (${yes} a ${no} entre as bancadas). Esta versão do projeto foi encerrada.`
    : house === "CHAMBER"
      ? `${houseName} aprovou "${bill.title}" (${yes} a ${no}). O texto segue para revisão no Senado.`
      : `${houseName} aprovou "${bill.title}" (${yes} a ${no}). O texto vai à sanção da Presidência.`;
  return {
    state: next,
    events: [
      {
        type: "vote.closed",
        visibility: "PUBLIC",
        payload: { billId, house, version: bill.version, results, yes, no, approved, publicSupport, stage, deadlineAtGameTimeMs: deadline },
      },
      news(approved ? "RESULT" : "CRITICISM", text, { type: "bill", id: billId }),
      ...partyEvents,
    ],
  };
};

// ---------------------------------------------------------------- arquivamento por prazo

const agendaExpire: ScheduledHandler = (state, event) => {
  const { billId, serial } = event.payload as { billId: string; serial: number };
  const bill = getBill(state, billId);
  if (!bill || bill.stageSerial !== serial) return { state, events: [] };
  const house = bill.stage === "CHAMBER_AGENDA" ? "CHAMBER" : bill.stage === "SENATE_REVIEW" ? "SENATE" : null;
  if (!house) return { state, events: [] };
  return {
    state: putBill(state, { ...bill, stage: "ARCHIVED", stageSerial: bill.stageSerial + 1, deadlineEventId: null }),
    events: [
      {
        type: "bill.archived",
        visibility: "PUBLIC",
        payload: { billId, title: bill.title, house, reason: "NO_AGENDA", stage: "ARCHIVED" },
      },
      news(
        "CRITICISM",
        `"${bill.title}" foi arquivado: ${house === "CHAMBER" ? "a Câmara" : "o Senado"} não o pautou em ${months(LEGISLATION.agendaDeadlineMonths)}.`,
        { type: "bill", id: billId },
      ),
    ],
  };
};

// ---------------------------------------------------------------- sanção e veto

function enact(state: MatchState, bill: Bill, now: number, auto: boolean): Out | { error: string } {
  const w = state.world;
  const funded = bill.investment <= w.treasury;
  if (!funded && !auto) {
    return {
      error: `Verba insuficiente para sancionar: o programa custa ${formatCredits(bill.investment)} créditos e o tesouro livre tem ${formatCredits(w.treasury)}. Você pode vetar, ou esperar o prazo e a sanção ocorrerá sem verba.`,
    };
  }
  let next = state;
  if (bill.deadlineEventId) next = { ...next, scheduler: cancelScheduled(next.scheduler, bill.deadlineEventId) };
  const events: EventDraft[] = [];

  let program: Bill["program"];
  if (funded) {
    const completesAt = now + bill.durationMonths * GAME_MONTH_MS;
    const [completionId, withCompletion] = scheduleAt(next, completesAt, "bill.program_complete", { billId: bill.id }, 1);
    next = withCompletion;
    program = { status: "ACTIVE", reserved: bill.investment, completesAtMs: completesAt, completionEventId: completionId };
    next = withWorld(next, { ...next.world, treasury: next.world.treasury - bill.investment, reserved: next.world.reserved + bill.investment });
    events.push({
      type: "budget.reserved",
      visibility: "PUBLIC",
      payload: { billId: bill.id, amount: bill.investment, ...money(next.world), authorParticipantId: holderOf(next.world, "PRESIDENT") },
    });
  } else {
    program = { status: "UNFUNDED", reserved: 0, completesAtMs: now, completionEventId: null };
  }
  next = putBill(next, {
    ...bill,
    stage: "ENACTED",
    stageSerial: bill.stageSerial + 1,
    deadlineEventId: null,
    executorParticipantId: holderOf(next.world, "PRESIDENT"),
    program,
  });

  events.push({
    type: "bill.sanctioned",
    visibility: "PUBLIC",
    payload: {
      billId: bill.id,
      title: bill.title,
      auto,
      funded,
      executorParticipantId: holderOf(next.world, "PRESIDENT"),
      stage: "ENACTED",
      program: funded ? { investment: bill.investment, completesAtGameTimeMs: program.completesAtMs } : null,
    },
  });
  // Influência para quem propôs uma lei que virou realidade.
  const credit = gainInfluence(next, bill.authorParticipantId, INFLUENCE.billSanctionedAuthor);
  next = credit.state;
  events.push(...credit.events);
  const party = rewardLawSanctioned(next);
  next = party.state;
  events.push(...party.events);
  const how = auto ? "entrou em vigor por sanção automática (o prazo de sanção terminou)" : "foi sancionado pela Presidência";
  events.push(
    news(
      "RESULT",
      funded
        ? `"${bill.title}" ${how}. O programa reservou ${formatCredits(bill.investment)} créditos e termina em ${months(bill.durationMonths)}.`
        : `"${bill.title}" ${how}, mas o tesouro não tinha verba: a lei vigora sem programa executado.`,
      { type: "bill", id: bill.id },
    ),
  );
  return { state: next, events };
}

export const billSanctionHandler: CommandHandler<BillRefPayload> = {
  schema: BillRefPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const bill = getBill(state, payload.billId);
    if (!bill) return reject("INVALID_PAYLOAD", "Projeto inexistente.");
    if (bill.stage !== "AWAITING_SANCTION") return reject("INVALID_TRANSITION", "Este projeto não está aguardando sanção.");
    if (holderOf(state.world, "PRESIDENT") !== actorParticipantId) {
      return reject("FORBIDDEN", "Só a Presidência da República sanciona projetos.");
    }
    const out = enact(state, bill, state.clock.gameTimeMs, false);
    if ("error" in out) return reject("INSUFFICIENT_FUNDS", out.error);
    return { accepted: true, state: out.state, events: out.events };
  },
};

export const billVetoHandler: CommandHandler<BillRefPayload> = {
  schema: BillRefPayloadSchema,
  handle({ state, actorParticipantId, payload }) {
    const bill = getBill(state, payload.billId);
    if (!bill) return reject("INVALID_PAYLOAD", "Projeto inexistente.");
    if (bill.stage !== "AWAITING_SANCTION") return reject("INVALID_TRANSITION", "Este projeto não está aguardando sanção.");
    if (holderOf(state.world, "PRESIDENT") !== actorParticipantId) {
      return reject("FORBIDDEN", "Só a Presidência da República veta projetos.");
    }
    let next = state;
    if (bill.deadlineEventId) next = { ...next, scheduler: cancelScheduled(next.scheduler, bill.deadlineEventId) };
    next = putBill(next, { ...bill, stage: "VETOED", stageSerial: bill.stageSerial + 1, deadlineEventId: null });
    const party = rewardGovernmentBillDefeated(next, bill.authorParticipantId);
    return {
      accepted: true,
      state: party.state,
      events: [
        {
          type: "bill.vetoed",
          visibility: "PUBLIC",
          payload: { billId: bill.id, title: bill.title, byParticipantId: actorParticipantId, stage: "VETOED" },
        },
        news("CRITICISM", `A Presidência vetou "${bill.title}". O projeto foi encerrado.`, { type: "bill", id: bill.id }),
        ...party.events,
      ],
    };
  },
};

const sanctionExpire: ScheduledHandler = (state, event) => {
  const { billId, serial } = event.payload as { billId: string; serial: number };
  const bill = getBill(state, billId);
  if (!bill || bill.stage !== "AWAITING_SANCTION" || bill.stageSerial !== serial) return { state, events: [] };
  const out = enact(state, bill, event.dueAtGameTimeMs, true);
  if ("error" in out) return { state, events: [] };
  return out;
};

// ---------------------------------------------------------------- execução do programa

const programComplete: ScheduledHandler = (state, event) => {
  const { billId } = event.payload as { billId: string };
  const bill = getBill(state, billId);
  // Guarda de execução única.
  if (!bill || !bill.program || bill.program.status !== "ACTIVE") return { state, events: [] };

  const w = state.world;
  const reserved = bill.program.reserved;
  const done: Bill = { ...bill, program: { ...bill.program, status: "DONE", reserved: 0 } };
  let next = putBill(withWorld(state, { ...w, reserved: w.reserved - reserved }), done);

  const factor = LEGISLATION.durationFactor[bill.durationMonths] ?? 1;
  const gain = Math.round((reserved / 100) * LEGISLATION.servicesPerCredit * factor);
  const cause = { type: "bill", id: billId };
  const side = POPULATION.sectorEffects[bill.sector] ?? { servicesShare: 1, employment: 0, economicActivity: 0, costOfLiving: 0 };
  // Ministério do setor ocupado: a lei rende mais serviço ao concluir.
  const servicesGain = Math.round(gain * side.servicesShare * (1 + sectorProgramBonus(w, bill.sector)));
  const fx = changeRegionServices(next, bill.regionId, servicesGain, {
    regionId: bill.regionId,
    crisisId: null,
    cause,
    authorParticipantId: bill.authorParticipantId,
    credit: creditShares(bill),
    causeTitle: bill.title,
  });
  next = fx.state;
  // Efeitos nacionais por setor: uma lei pode agradar um perfil e desagradar outro.
  const units = reserved / 100 / 5;
  const nationalEvents: EventDraft[] = [];
  for (const key of ["employment", "economicActivity", "costOfLiving"] as const) {
    const delta = side[key] * units;
    if (delta === 0) continue;
    const r = changeIndicator(next, key, delta, cause);
    next = r.state;
    nationalEvents.push(...r.events);
  }
  return {
    state: next,
    events: [
      {
        type: "budget.spent",
        visibility: "PUBLIC",
        payload: { billId, reason: bill.title, amount: reserved, ...money(next.world), authorParticipantId: bill.authorParticipantId },
      },
      {
        type: "bill.program_completed",
        visibility: "PUBLIC",
        payload: { billId, title: bill.title, region: bill.regionId, gain: fx.applied },
      },
      ...fx.events,
      ...nationalEvents,
      news("RESULT", `Programa concluído: "${bill.title}". Serviços públicos em ${REGION_LABELS[bill.regionId]} subiram ${fx.applied} pontos.`, cause),
    ],
  };
};

export const legislationCommands = {
  "bill.propose": billProposeHandler,
  "bill.schedule": billScheduleHandler,
  "bill.support": billSupportHandler,
  "bill.amend": billAmendHandler,
  "bill.sanction": billSanctionHandler,
  "bill.veto": billVetoHandler,
} as const;

export const legislationScheduled = {
  "vote.close": voteClose,
  "bill.agenda_expire": agendaExpire,
  "bill.sanction_expire": sanctionExpire,
  "bill.program_complete": programComplete,
} as const;
