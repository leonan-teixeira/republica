import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, ECONOMY, toCents } from "@republica/config";
import { BLACKOUT_CARD_ID, HOSPITAL_CARD_ID } from "@republica/content";
import {
  appendEvents,
  deliverCards,
  defaultCommands,
  defaultScheduledHandlers,
  isVisibleTo,
  processCommand,
  projectSnapshot,
  startMatch,
  tick,
  type MatchState,
  type Project,
} from "../src";
import { GOVERNOR_OFFICES, GOVERNOR_REGION, type Office } from "@republica/contracts";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
/** Tesouro inicial e saldo mensal com atividade 50, em centésimos (vêm da configuração). */
const T0 = toCents(ECONOMY.initialTreasuryCredits);
const INCOME = toCents(ECONOMY.incomeBaseCredits) + Math.round((50 * 100) / ECONOMY.incomeActivityDivisor);
const NET = INCOME - toCents(ECONOMY.baseMonthlyCostCredits);
/** Sem cartas e crises recorrentes: isola o que cada teste quer provar. */
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;

const start = (seed = 1, participants = ids): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: participants, config: QUIET }).state;

const advance = (s: MatchState, months: number): MatchState =>
  tick(s, months * MONTH_REAL_MS, defaultScheduledHandlers);

let counter = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown, commandId?: string) =>
  processCommand(s, actor, { commandId: commandId ?? `cmd-${String(++counter).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);

function holder(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
const cardsOf = (s: MatchState, participantId: string, definitionId: string) =>
  Object.values(s.world.cards).filter((c) => c.recipientParticipantId === participantId && c.definitionId === definitionId);
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);
const withTreasury = (s: MatchState, treasury: number): MatchState => ({ ...s, world: { ...s.world, treasury } });

/** Abre a obra do hospital pelo ocupante do cargo; devolve estado e id do projeto. */
function buildHospital(s: MatchState, office: Office) {
  const pid = holder(s, office);
  const card = cardsOf(s, pid, HOSPITAL_CARD_ID)[0]!;
  const r = run(s, pid, "card.respond", { cardId: card.id, optionId: "build" });
  expect(r.result.error).toBeUndefined();
  const project = Object.values(r.state.world.projects).at(-1) as Project;
  return { ...r, pid, card, project };
}

describe("entrega de cartas", () => {
  it("hospital vai aos humanos elegíveis, em regiões diferentes, de forma privada", () => {
    const s = start();
    const pres = cardsOf(s, holder(s, "PRESIDENT"), HOSPITAL_CARD_ID);
    // Governadores com jogador também recebem, sempre na própria região.
    const govs = GOVERNOR_OFFICES.filter((o) => s.world.offices[o].holder.kind === "HUMAN");
    expect(govs).toHaveLength(2);
    expect(pres).toHaveLength(1);
    for (const g of govs) {
      const mine = cardsOf(s, holder(s, g), HOSPITAL_CARD_ID);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.regionId).toBe(GOVERNOR_REGION[g]);
    }

    const delivered = ofType(s, "card.delivered");
    expect(delivered).toHaveLength(3);
    for (const e of delivered) {
      const [owner] = e.audienceIds;
      expect(isVisibleTo(e, owner!)).toBe(true);
      expect(ids.filter((p) => p !== owner).some((p) => isVisibleTo(e, p))).toBe(false);
    }
    const other = holder(s, "CHAMBER");
    expect(JSON.stringify(projectSnapshot(s, other))).not.toContain("card.delivered");
  });

  it("com 4 jogadores só o presidente recebe o hospital (ministério virtual)", () => {
    const s = start(1, ids.slice(0, 4));
    expect(ofType(s, "card.delivered")).toHaveLength(1);
    expect(cardsOf(s, holder(s, "PRESIDENT"), HOSPITAL_CARD_ID)).toHaveLength(1);
  });
});

describe("hospital: reserva, execução e conclusão", () => {
  it("reserva o custo integral, ocupa uma posição e publica o fato", () => {
    const { state, project } = buildHospital(start(), "PRESIDENT");
    expect(state.world.treasury).toBe(T0 - 1_200);
    expect(state.world.reserved).toBe(1_200);
    expect(state.world.treasury + state.world.reserved).toBe(T0); // reserva não é segunda despesa
    expect(state.world.offices.PRESIDENT.busySlots).toBe(1);

    const reserved = ofType(state, "budget.reserved").at(-1)!;
    expect(reserved.visibility).toBe("PUBLIC");
    expect(reserved.payload).toMatchObject({ projectId: project.id, amount: 1_200, treasury: T0 - 1_200, reserved: 1_200 });
    expect(ofType(state, "feed.created").at(-1)!.payload).toMatchObject({ source: { type: "project", id: project.id } });
  });

  it("conclui em 8 meses, uma única vez, com consequência regional pública", () => {
    const built = buildHospital(start(), "PRESIDENT");
    let s = advance(built.state, 8);
    expect(s.world.projects[built.project.id]!.status).toBe("COMPLETED");
    expect(s.world.reserved).toBe(0);
    expect(s.world.offices.PRESIDENT.busySlots).toBe(0);

    const effect = s.events.find(
      (e) => e.type === "region.updated" && (e.payload as any).cause.id === built.project.id,
    )!;
    expect(effect.visibility).toBe("PUBLIC");
    expect(effect.payload).toMatchObject({ region: built.project.regionId, delta: 8, authorParticipantId: built.pid });

    s = advance(s, 12);
    expect(s.events.filter((e) => e.type === "project.completed")).toHaveLength(1);
    expect(s.events.filter((e) => e.type === "budget.spent" && (e.payload as any).projectId === built.project.id)).toHaveLength(1);
    expect(s.world.reserved).toBe(0);
  });

  it("o handler de conclusão é idempotente por si só, mesmo se o evento for entregue de novo", () => {
    const built = buildHospital(start(), "PRESIDENT");
    const done = advance(built.state, 8);
    const duplicate = {
      id: "dup", dueAtGameTimeMs: done.clock.gameTimeMs, priority: 1, insertionSequence: 999,
      type: "project.complete", payload: { projectId: built.project.id }, status: "PENDING" as const,
    };
    const again = defaultScheduledHandlers["project.complete"]!(done, duplicate);
    expect(again.events).toHaveLength(0);
    expect(again.state.world).toBe(done.world);

    // Obra cancelada também não conclui, mesmo sem a ajuda do scheduler.
    const other = buildHospital(start(), "PRESIDENT");
    const cancelled = run(other.state, other.pid, "project.cancel", { projectId: other.project.id }).state;
    const out = defaultScheduledHandlers["project.complete"]!(cancelled, {
      ...duplicate, payload: { projectId: other.project.id },
    });
    expect(out.events).toHaveLength(0);
    expect(out.state.world.treasury).toBe(cancelled.world.treasury);
  });

  it("depois de concluído, a manutenção entra na economia mensal", () => {
    const built = buildHospital(start(), "PRESIDENT");
    const s = advance(built.state, 9);
    const months = s.events.filter((e) => e.type === "economy.monthly").map((e) => e.payload as any);
    expect(months.find((m) => m.month === 8).upkeep).toBe(0);
    expect(months.find((m) => m.month === 9).upkeep).toBe(30);
  });

  it("mesmo comando reenviado não gasta duas vezes", () => {
    const s = start();
    const pid = holder(s, "PRESIDENT");
    const card = cardsOf(s, pid, HOSPITAL_CARD_ID)[0]!;
    const first = run(s, pid, "card.respond", { cardId: card.id, optionId: "build" }, "cmd-replay-1");
    const second = run(first.state, pid, "card.respond", { cardId: card.id, optionId: "build" }, "cmd-replay-1");
    expect(second.result).toEqual(first.result);
    expect(second.state.world.treasury).toBe(T0 - 1_200);
    expect(Object.keys(second.state.world.projects)).toHaveLength(1);
  });

  it("responder de novo com outro commandId é recusado", () => {
    const built = buildHospital(start(), "PRESIDENT");
    const again = run(built.state, built.pid, "card.respond", { cardId: built.card.id, optionId: "build" });
    expect(again.result.error?.code).toBe("ALREADY_PROCESSED");
    expect(again.state.world.treasury).toBe(T0 - 1_200);
  });
});

describe("pedidos concorrentes e limites", () => {
  it("dois pedidos que não cabem no orçamento: só o primeiro passa", () => {
    let s = withTreasury(start(), 1_500); // 15 créditos, cada obra custa 12
    const a = buildHospital(s, "PRESIDENT");
    s = a.state;
    const pidB = holder(s, GOVERNOR_OFFICES.find((o) => s.world.offices[o].holder.kind === "HUMAN")!);
    const cardB = cardsOf(s, pidB, HOSPITAL_CARD_ID)[0]!;
    const b = run(s, pidB, "card.respond", { cardId: cardB.id, optionId: "build" });

    expect(b.result.accepted).toBe(false);
    expect(b.result.error?.code).toBe("INSUFFICIENT_FUNDS");
    expect(b.result.error?.message).toContain("Verba insuficiente");
    expect(b.state.world.treasury).toBe(300);
    expect(b.state.world.reserved).toBe(1_200);
    expect(b.state.world.treasury + b.state.world.reserved).toBe(1_500);
    expect(Object.keys(b.state.world.projects)).toHaveLength(1);
  });

  it("sem posição de trabalho livre: avisa e não gasta", () => {
    let s = start();
    s = { ...s, world: { ...s.world, offices: { ...s.world.offices, PRESIDENT: { ...s.world.offices.PRESIDENT, busySlots: 2 } } } };
    const pid = holder(s, "PRESIDENT");
    const card = cardsOf(s, pid, HOSPITAL_CARD_ID)[0]!;
    const r = run(s, pid, "card.respond", { cardId: card.id, optionId: "build" });
    expect(r.result.error?.code).toBe("NO_WORK_SLOT");
    expect(r.result.error?.message).toContain("posições de trabalho");
    expect(r.state.world.treasury).toBe(T0);
  });

  it("não responde a carta de outro gabinete", () => {
    const s = start();
    const card = cardsOf(s, holder(s, "PRESIDENT"), HOSPITAL_CARD_ID)[0]!;
    const r = run(s, holder(s, "CHAMBER"), "card.respond", { cardId: card.id, optionId: "build" });
    expect(r.result.error?.code).toBe("FORBIDDEN");
  });

  it("carta expira após 3 meses e resposta tardia é rejeitada", () => {
    let s = advance(start(), 3);
    expect(ofType(s, "card.expired").length).toBeGreaterThanOrEqual(2);
    const pid = holder(s, "PRESIDENT");
    const card = cardsOf(s, pid, HOSPITAL_CARD_ID)[0]!;
    expect(card.status).toBe("EXPIRED");
    const r = run(s, pid, "card.respond", { cardId: card.id, optionId: "build" });
    expect(r.result.error?.code).toBe("DEADLINE_EXPIRED");
    s = r.state;
    expect(s.world.treasury).toBeGreaterThan(0);
  });

  it("recusar a carta não custa nada", () => {
    const s = start();
    const pid = holder(s, "PRESIDENT");
    const card = cardsOf(s, pid, HOSPITAL_CARD_ID)[0]!;
    const r = run(s, pid, "card.respond", { cardId: card.id, optionId: "decline" });
    expect(r.result.accepted).toBe(true);
    expect(r.state.world.treasury).toBe(T0);
    expect(Object.keys(r.state.world.projects)).toHaveLength(0);
  });
});

describe("cancelamento", () => {
  it("devolve a reserva menos a multa, libera a posição e a obra nunca conclui", () => {
    const built = buildHospital(start(), "PRESIDENT");
    let s = advance(built.state, 1); // +2 créditos da economia
    const r = run(s, built.pid, "project.cancel", { projectId: built.project.id });
    expect(r.result.accepted).toBe(true);
    s = r.state;
    expect(s.world.reserved).toBe(0);
    expect(s.world.treasury).toBe(T0 - 1_200 + NET + 1_080); // multa de 10% = 120
    expect(s.world.offices.PRESIDENT.busySlots).toBe(0);
    expect(ofType(s, "budget.released").at(-1)!.payload).toMatchObject({ refund: 1_080, penalty: 120 });

    s = advance(s, 12);
    expect(ofType(s, "project.completed")).toHaveLength(0);
    expect(s.world.projects[built.project.id]!.status).toBe("CANCELLED");
  });

  it("não cancela duas vezes nem obra alheia", () => {
    const built = buildHospital(start(), "PRESIDENT");
    const other = run(built.state, holder(built.state, "CHAMBER"), "project.cancel", { projectId: built.project.id });
    expect(other.result.error?.code).toBe("FORBIDDEN");
    const once = run(built.state, built.pid, "project.cancel", { projectId: built.project.id });
    const twice = run(once.state, built.pid, "project.cancel", { projectId: built.project.id });
    expect(twice.result.error?.code).toBe("INVALID_TRANSITION");
    expect(twice.state.world.treasury).toBe(once.state.world.treasury);
  });
});

describe("crise: apagão", () => {
  const atCrisis = () => advance(start(), 2);
  const crisisOf = (s: MatchState) => Object.values(s.world.crises)[0]!;
  const blackoutCard = (s: MatchState, office: Office) => cardsOf(s, holder(s, office), BLACKOUT_CARD_ID)[0]!;

  it("começa no mês 2, atinge uma região de forma pública e entrega cartas privadas", () => {
    const s = atCrisis();
    const crisis = crisisOf(s);
    expect(crisis.status).toBe("OPEN");
    expect(s.world.regions[crisis.regionId].publicServices).toBe(50 - 8);

    const started = ofType(s, "crisis.started")[0]!;
    expect(started.visibility).toBe("PUBLIC");
    expect(started.payload).toMatchObject({ region: crisis.regionId, damage: 8 });
    // Presidência e, se tiver jogador, só o governador da região atingida.
    const gov = GOVERNOR_OFFICES.find((o) => GOVERNOR_REGION[o] === crisis.regionId)!;
    const expected = 1 + (s.world.offices[gov].holder.kind === "HUMAN" ? 1 : 0);
    expect(ofType(s, "card.delivered").filter((e) => (e.payload as any).definitionId === BLACKOUT_CARD_ID)).toHaveLength(expected);
    expect(ofType(s, "feed.created").some((e) => (e.payload as any).source.id === crisis.id)).toBe(true);
  });

  it("o primeiro gabinete que responde assume; os outros perdem o objeto", () => {
    // Semente em que o governador da região atingida é jogador: dois gabinetes recebem a crise.
    const govOf = (st: MatchState) => GOVERNOR_OFFICES.find((o) => GOVERNOR_REGION[o] === crisisOf(st).regionId)!;
    let s = atCrisis();
    for (let seed = 2; seed <= 60 && s.world.offices[govOf(s)].holder.kind !== "HUMAN"; seed++) s = advance(start(seed), 2);
    expect(s.world.offices[govOf(s)].holder.kind).toBe("HUMAN");
    const crisis = crisisOf(s);
    const presCard = blackoutCard(s, "PRESIDENT");
    const govCard = blackoutCard(s, govOf(s));

    const first = run(s, holder(s, "PRESIDENT"), "card.respond", { cardId: presCard.id, optionId: "generators" });
    expect(first.result.accepted).toBe(true);
    s = first.state;
    expect(s.world.crises[crisis.id]!.status).toBe("MITIGATING");
    expect(s.world.regions[crisis.regionId].publicServices).toBe(50 - 8 + 5);
    expect(s.world.treasury).toBe(T0 + 2 * NET - 300);
    // Os outros gabinetes que receberam a carta da crise perdem o objeto.
    const dealt = ofType(s, "card.delivered").filter((e) => (e.payload as any).definitionId === BLACKOUT_CARD_ID).length;
    expect(ofType(s, "card.voided").length).toBe(dealt - 1);

    const second = run(s, holder(s, govOf(s)), "card.respond", { cardId: govCard.id, optionId: "generators" });
    expect(second.result.error?.code).toBe("INVALID_TRANSITION");
    expect(second.state.world.treasury).toBe(s.world.treasury);
  });

  it("a resposta conclui em 1 mês e restaura a região uma única vez", () => {
    let s = atCrisis();
    const crisis = crisisOf(s);
    const r = run(s, holder(s, "PRESIDENT"), "card.respond", { cardId: blackoutCard(s, "PRESIDENT").id, optionId: "generators" });
    s = advance(r.state, 1);
    expect(s.world.crises[crisis.id]!.status).toBe("ENDED");
    expect(s.world.regions[crisis.regionId].publicServices).toBe(50);
    expect(s.world.offices.PRESIDENT.busySlots).toBe(0);

    s = advance(s, 6); // o fim natural, cancelado, não pode restaurar de novo
    // Descontado o investimento do governo regional (agente) que cai no mês 8.
    const regional = ofType(s, "region.updated")
      .filter((e) => (e.payload as any).region === crisis.regionId && (e.payload as any).cause?.type === "governor")
      .reduce((sum, e) => sum + (e.payload as any).delta, 0);
    expect(s.world.regions[crisis.regionId].publicServices - regional).toBe(50);
    expect(ofType(s, "crisis.resolved")).toHaveLength(1);
  });

  it("sem resposta, a crise segue o curso natural por 4 meses", () => {
    let s = atCrisis();
    const crisis = crisisOf(s);
    s = advance(s, 3);
    expect(s.world.regions[crisis.regionId].publicServices).toBe(42);
    expect(s.world.crises[crisis.id]!.status).toBe("OPEN");
    s = advance(s, 1);
    expect(s.world.crises[crisis.id]!.status).toBe("ENDED");
    expect(s.world.regions[crisis.regionId].publicServices).toBe(50);
  });

  it("cancelar a resposta devolve a crise ao curso natural", () => {
    let s = atCrisis();
    const crisis = crisisOf(s);
    const r = run(s, holder(s, "PRESIDENT"), "card.respond", { cardId: blackoutCard(s, "PRESIDENT").id, optionId: "generators" });
    const project = Object.values(r.state.world.projects)[0]!;
    s = run(r.state, holder(s, "PRESIDENT"), "project.cancel", { projectId: project.id }).state;
    expect(s.world.crises[crisis.id]!.status).toBe("OPEN");
    s = advance(s, 4);
    expect(s.world.crises[crisis.id]!.status).toBe("ENDED");
    expect(s.world.regions[crisis.regionId].publicServices).toBe(50);
  });
});

describe("limite de cartas por gabinete", () => {
  const pending = (s: MatchState, pid: string) => Object.values(s.world.cards).filter((c) => c.recipientParticipantId === pid && c.status === "PENDING");
  const queued = (s: MatchState, pid: string) => Object.values(s.world.cards).filter((c) => c.recipientParticipantId === pid && c.status === "QUEUED");

  it("a sexta carta não crítica fica em fila, sem evento ao jogador", () => {
    let s = start();
    const pid = holder(s, "PRESIDENT");
    for (let i = 0; i < 5; i++) s = deliverCards(s, HOSPITAL_CARD_ID, 0).state;
    expect(pending(s, pid)).toHaveLength(5);
    expect(queued(s, pid)).toHaveLength(1);
    const delivered = ofType(s, "card.delivered").length;
    const d = deliverCards(s, HOSPITAL_CARD_ID, 0);
    s = appendEvents(d.state, d.events);
    expect(queued(s, pid)).toHaveLength(2);
    expect(ofType(s, "card.delivered").length).toBe(delivered); // fila não notifica
  });

  it("ao responder uma carta, a mais antiga da fila entra com prazo novo", () => {
    let s = start();
    const pid = holder(s, "PRESIDENT");
    for (let i = 0; i < 5; i++) s = deliverCards(s, HOSPITAL_CARD_ID, 0).state;
    const first = pending(s, pid)[0]!;
    const r = run(s, pid, "card.respond", { cardId: first.id, optionId: "decline" });
    expect(r.result.error).toBeUndefined();
    expect(queued(r.state, pid)).toHaveLength(0);
    expect(pending(r.state, pid)).toHaveLength(5);
    expect(ofType(r.state, "card.delivered").at(-1)!.audienceIds).toEqual([pid]);
  });

  it("carta que expira abre vaga para a fila; crise nunca entra em fila", () => {
    let s = start();
    const pid = holder(s, "PRESIDENT");
    for (let i = 0; i < 5; i++) s = deliverCards(s, HOSPITAL_CARD_ID, 0).state;
    s = advance(s, 3.01);
    expect(ofType(s, "card.expired").length).toBeGreaterThan(0);
    expect(queued(s, pid)).toHaveLength(0);
    // Com gabinete cheio, a crise ainda é entregue.
    let full = start();
    for (let i = 0; i < 6; i++) full = deliverCards(full, HOSPITAL_CARD_ID, 0).state;
    full = deliverCards(full, BLACKOUT_CARD_ID, 0, { regionId: "SUL", crisisId: "crisis-x" }).state;
    const crisisCards = Object.values(full.world.cards).filter((c) => c.definitionId === BLACKOUT_CARD_ID && c.recipientParticipantId === holder(full, "PRESIDENT"));
    expect(crisisCards.every((c) => c.status === "PENDING")).toBe(true);
  });
});

describe("economia mensal", () => {
  it("receita 10, custo base 8: +2 créditos por mês com atividade 50", () => {
    const s = advance(start(), 1);
    expect(s.world.treasury).toBe(T0 + NET);
    const e = ofType(s, "economy.monthly")[0]!;
    expect(e.payload).toMatchObject({ month: 1, income: INCOME, baseCost: 800, upkeep: 0, net: NET });
  });

  const done = (id: string, startedAtMs: number, maintenance: number): Project => ({
    id, cardId: "c", definitionId: HOSPITAL_CARD_ID, optionId: "build", title: `Obra ${id}`,
    regionId: "SUL", executorParticipantId: "p1", executorOffice: "PRESIDENT", crisisId: null,
    cost: 0, reserved: 0, maintenance, usesWorkSlot: false, status: "COMPLETED",
    startedAtMs, completesAtMs: startedAtMs, completionEventId: "none",
  });

  it("nunca deixa saldo negativo silencioso: registra a insuficiência", () => {
    let s = start();
    // Atividade muito baixa: a receita não cobre o custo base e não há programa para suspender.
    s = { ...s, world: { ...s.world, treasury: 100, economicActivity: -1_000 } };
    s = advance(s, 1);
    expect(s.world.treasury).toBe(0);
    expect(ofType(s, "budget.shortfall")[0]!.payload).toMatchObject({ shortfall: -(100 + toCents(ECONOMY.incomeBaseCredits) - 10_000 - 800) }) // em centavos: 100 + (500 - 10_000) - 800;
    expect(ofType(s, "feed.created").some((e) => (e.payload as any).category === "CRITICISM")).toBe(true);
  });

  it("sem caixa, suspende o programa opcional mais recente e só o necessário", () => {
    let s = start();
    const projects = { "project-a": done("project-a", 1_000, 150), "project-b": done("project-b", 2_000, 150) };
    s = { ...s, world: { ...s.world, treasury: 0, projects, economicActivity: 10 * (10 - ECONOMY.incomeBaseCredits) } }; // receita 10
    s = advance(s, 1);
    expect(s.world.projects["project-b"]!.status).toBe("SUSPENDED");
    expect(s.world.projects["project-a"]!.status).toBe("COMPLETED");
    expect(s.world.treasury).toBe(50); // 0 + 1000 - 800 - 150 (só a obra A segue cobrada)
    expect(ofType(s, "budget.shortfall")).toHaveLength(0);
    expect(ofType(s, "project.suspended")[0]!.payload).toMatchObject({ projectId: "project-b", region: "SUL", penalty: 2 });
    expect(s.world.regions.SUL.publicServices).toBe(48);
    expect(ofType(s, "economy.monthly")[0]!.payload).toMatchObject({ upkeep: 150, suspended: 1 });
  });

  it("programa suspenso não é cobrado de novo nem suspenso de novo", () => {
    let s = start();
    const projects = { "project-a": done("project-a", 1_000, 150), "project-b": done("project-b", 2_000, 150) };
    s = { ...s, world: { ...s.world, treasury: 0, projects, economicActivity: 10 * (10 - ECONOMY.incomeBaseCredits) } }; // receita 10
    s = advance(s, 4);
    expect(ofType(s, "project.suspended")).toHaveLength(1);
    expect(s.world.projects["project-b"]!.status).toBe("SUSPENDED");
  });

  it("com caixa suficiente, nada é suspenso", () => {
    let s = start();
    s = { ...s, world: { ...s.world, projects: { "project-a": done("project-a", 1_000, 150) } } };
    s = advance(s, 3);
    expect(ofType(s, "project.suspended")).toHaveLength(0);
  });

  it("fecha 48 meses no primeiro mandato e segue no mandato seguinte, sem duplicar meses", () => {
    const s = advance(start(), 48.5);
    expect(ofType(s, "economy.monthly")).toHaveLength(48);
    const later = advance(s, 12);
    const months = ofType(later, "economy.monthly").map((e) => (e.payload as any).month);
    expect(months).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    expect(later.scheduler.events.filter((e) => e.type === "economy.monthly" && e.status === "PENDING")).toHaveLength(1);
  });
});

describe("tempo, pausa e determinismo", () => {
  it("pausa congela a obra; retomar continua de onde parou", () => {
    const built = buildHospital(start(), "PRESIDENT");
    let s = built.state;
    for (const p of ids.slice(0, 4)) s = run(s, p, "pause.vote", { pause: true }).state;
    expect(s.clock.paused).toBe(true);
    s = advance(s, 10);
    expect(s.world.projects[built.project.id]!.status).toBe("ACTIVE");
    for (const p of ids.slice(0, 4)) s = run(s, p, "pause.vote", { pause: false }).state;
    expect(s.clock.paused).toBe(false);
    s = advance(s, 8);
    expect(s.world.projects[built.project.id]!.status).toBe("COMPLETED");
  });

  it("mesma semente e mesmas ações produzem o mesmo estado", () => {
    const play = () => {
      let s = start(7);
      const pid = holder(s, "PRESIDENT");
      const card = cardsOf(s, pid, HOSPITAL_CARD_ID)[0]!;
      s = run(s, pid, "card.respond", { cardId: card.id, optionId: "build" }, "cmd-det-0001").state;
      return JSON.stringify(advance(s, 14));
    };
    expect(play()).toBe(play());
  });

  it("estado inteiro sobrevive a JSON (persistência) e continua igual", () => {
    const s = advance(buildHospital(start(), "PRESIDENT").state, 3);
    const restored = JSON.parse(JSON.stringify(s)) as MatchState;
    expect(JSON.stringify(advance(restored, 10))).toBe(JSON.stringify(advance(s, 10)));
  });
});
