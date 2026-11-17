import { describe, expect, it } from "vitest";
import { AGENTS, DEFAULT_MATCH_CONFIG, GAME_MONTH_MS } from "@republica/config";
import { HOSPITAL_CARD_ID } from "@republica/content";
import type { Office } from "@republica/contracts";
import {
  agentDecisions,
  appendEvents,
  applyAgents,
  defaultCommands,
  defaultScheduledHandlers,
  deliverCards,
  isVisibleTo,
  processCommand,
  setConnected,
  startMatch,
  tick,
  type MatchState,
} from "../src";

const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];

const startAt = (seed = 1): MatchState => startMatch({ matchId: "m", seed, participantIds: ids, config: QUIET }).state;
const step = (s: MatchState, realMs: number): MatchState => tick(s, realMs, defaultScheduledHandlers);
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);
function who(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
/** Desconecta um jogador e deixa o relógio andar, em passos de 1 segundo real. */
function away(s: MatchState, pid: string, realSeconds: number): MatchState {
  let st = setConnected(s, pid, false);
  for (let i = 0; i < realSeconds; i++) st = step(st, 1000);
  return st;
}
function give(s: MatchState, office: Office, defId: string) {
  const pid = who(s, office);
  const d = deliverCards(s, defId, s.clock.gameTimeMs, { onlyParticipantId: pid });
  const state = appendEvents(d.state, d.events);
  const card = Object.values(state.world.cards).filter((c) => c.recipientParticipantId === pid && c.definitionId === defId).at(-1)!;
  return { state, pid, cardId: card.id, card };
}
const withAgent = (s: MatchState, pid: string): MatchState => ({ ...s, agents: { ...s.agents, [pid]: true }, connectedHumans: s.connectedHumans.filter((i) => i !== pid) });

describe("ausência e assunção por agente", () => {
  it("só assume depois de 60 segundos reais de ausência, uma única vez e em público", () => {
    const before = away(startAt(), "p1", AGENTS.takeoverAfterRealSeconds - 1);
    expect(before.agents.p1).toBeUndefined();
    expect(ofType(before, "agent.took_over")).toHaveLength(0);

    const after = away(startAt(), "p1", AGENTS.takeoverAfterRealSeconds + 1);
    expect(after.agents.p1).toBe(true);
    const e = ofType(after, "agent.took_over");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ visibility: "PUBLIC", payload: { participantId: "p1" } });

    const longer = step(after, 120_000);
    expect(ofType(longer, "agent.took_over")).toHaveLength(1);
  });

  it("o tempo parado não conta: sem ninguém conectado o jogo pausa e ninguém é substituído", () => {
    let s = startAt();
    for (const id of ids) s = setConnected(s, id, false);
    expect(s.clock.paused).toBe(true);
    s = step(s, 10 * 60_000);
    expect(Object.keys(s.agents)).toHaveLength(0);
    expect(s.offlineMs).toEqual({});
  });

  it("voltar antes dos 60 segundos zera a contagem", () => {
    let s = away(startAt(), "p1", 45);
    s = setConnected(s, "p1", true);
    expect(s.offlineMs.p1).toBe(0);
    s = away(s, "p1", 45);
    expect(s.agents.p1).toBeUndefined(); // 45 s novos, não 90
  });

  it("quem não tinha agente e se reconecta não gera aviso de devolução", () => {
    let s = setConnected(startAt(), "p2", false);
    s = setConnected(s, "p2", true);
    expect(ofType(s, "agent.released")).toHaveLength(0);
  });

  it("reconexão devolve o cargo: o agente sai, avisa e o que ele já fez permanece", () => {
    const { state: given, pid, cardId } = give(startAt(), "ECONOMY", "communication_accountability_v1");
    // Carta quase vencendo: o agente decide sozinho.
    let s = away(given, pid, 61);
    s = step(s, 2.5 * MONTH_REAL_MS);
    // A comunicação expirou ou foi respondida; o ponto é o que acontece na volta.
    s = setConnected(s, pid, true);
    expect(s.agents[pid]).toBeUndefined();
    expect(s.offlineMs[pid]).toBe(0);
    expect(ofType(s, "agent.released")[0]!.payload).toMatchObject({ participantId: pid });
    expect(s.world.cards[cardId]!.status).not.toBe("PENDING"); // decidida ou vencida, não reaberta
    // De volta, o agente não age mais.
    const idle = applyAgents(s, defaultCommands);
    expect(idle).toBe(s);
  });
});

describe("regras do agente", () => {
  const acted = (s: MatchState) => ofType(s, "agent.acted");

  it("prioriza prazos: não decide carta longe do vencimento, decide perto", () => {
    const { state, pid, cardId } = give(startAt(), "PRESIDENT", "communication_accountability_v1");
    const s = withAgent(state, pid);
    expect(applyAgents(s, defaultCommands)).toBe(s); // prazo de 2 meses: ainda cedo
    const near = step(s, 1.2 * MONTH_REAL_MS); // falta menos de 1 mês
    const done = applyAgents(near, defaultCommands);
    expect(done.world.cards[cardId]!.status).toBe("ANSWERED");
    expect(acted(done)).toHaveLength(1);
  });

  it("crise não espera o prazo, e o agente usa o mesmo pipeline com recibo e autoria do jogador", () => {
    const { state, pid, cardId } = give(startAt(), "PUBLIC_SERVICES", "crisis_flood_v1");
    const crisis = { ...state, world: { ...state.world, crises: { ...state.world.crises } } };
    const s = withAgent(crisis, pid);
    const done = applyAgents(s, defaultCommands);
    expect(done.world.cards[cardId]!.status).toBe("ANSWERED");
    const key = Object.keys(done.receipts).find((k) => k.startsWith(`${pid}:agent-`));
    expect(key).toBeDefined();
    expect(done.receipts[key!]!.result.accepted).toBe(true);
    expect(Object.values(done.world.projects).at(-1)!.executorParticipantId).toBe(pid);
  });

  it("recusa ofertas reservadas e nunca cria esquema", () => {
    const { state, pid, cardId } = give(startAt(), "ECONOMY", "scheme_contract_kickback_v1");
    const near = step(withAgent(state, pid), 1.5 * MONTH_REAL_MS);
    const done = applyAgents(near, defaultCommands);
    expect(Object.keys(done.world.schemes)).toHaveLength(0);
    expect(done.world.characters[pid]!.personalFunds).toBe(0);
    expect(done.world.cards[cardId]!.status).toBe("ANSWERED"); // recusou: a carta foi tratada
  });

  it("respeita o orçamento e as posições de trabalho: sem folga, não gasta", () => {
    const { state, pid, cardId } = give(startAt(), "PUBLIC_SERVICES", "project_sanitation_v1");
    const poor = withAgent({ ...state, world: { ...state.world, treasury: 2_500 } }, pid); // 25 − 11 < reserva de 20
    const near = step(poor, 2.2 * MONTH_REAL_MS);
    const out = applyAgents({ ...near, world: { ...near.world, treasury: 2_500 } }, defaultCommands);
    expect(out.world.cards[cardId]!.status).toBe("PENDING");
    // (O apagão do roteiro, em crise, pode ser respondido: o que não pode é a obra de saneamento.)
    expect(Object.values(out.world.projects).filter((p) => p.definitionId === "project_sanitation_v1")).toHaveLength(0);

    const rich = withAgent({ ...state, world: { ...state.world, treasury: 10_000 } }, pid);
    const busy = step({ ...rich, world: { ...rich.world, offices: { ...rich.world.offices, PUBLIC_SERVICES: { ...rich.world.offices.PUBLIC_SERVICES, busySlots: 2 } } } }, 2.2 * MONTH_REAL_MS);
    const idle = applyAgents(busy, defaultCommands);
    expect(idle.world.cards[cardId]!.status).toBe("PENDING");
    // Nem tenta: não gasta comando nem enche o recibo com recusas.
    expect(idle.agentSeq).toBe(busy.agentSeq);
    // Com folga de verba e de posição, o mesmo agente executa a obra.
    const free = step(rich, 2.2 * MONTH_REAL_MS);
    expect(applyAgents({ ...free, world: { ...free.world, treasury: 10_000 } }, defaultCommands).world.cards[cardId]!.status).toBe("ANSWERED");
  });

  it("não escolhe a opção que piora as coisas: sem influência para negociar, deixa a ruptura de aliança vencer", () => {
    const { state, pid, cardId } = give(startAt(), "PRESIDENT", "articulation_alliance_break_v1");
    const poor = { ...state, world: { ...state.world, characters: { ...state.world.characters, [pid]: { ...state.world.characters[pid]!, influence: 5 } } } };
    const near = step(withAgent(poor, pid), 1.2 * MONTH_REAL_MS);
    const out = applyAgents(near, defaultCommands);
    expect(out.world.characters[pid]!.agreements).toHaveLength(0);
    expect(out.world.cards[cardId]!.status).toBe("PENDING");
  });

  it("faz no máximo 3 decisões por passada, em ordem de prazo", () => {
    let s = startAt();
    const pid = who(s, "PRESIDENT");
    const cardIds: string[] = [];
    for (const def of ["communication_accountability_v1", "communication_national_interview_v1", "articulation_bancada_agreement_v1", "articulation_conditional_support_v1"]) {
      const d = deliverCards(s, def, s.clock.gameTimeMs, { onlyParticipantId: pid });
      s = appendEvents(d.state, d.events);
    }
    for (const c of Object.values(s.world.cards)) if (c.recipientParticipantId === pid && c.status === "PENDING") cardIds.push(c.id);
    const near = step(withAgent(s, pid), 1.2 * MONTH_REAL_MS);
    const out = applyAgents({ ...near, world: { ...near.world, treasury: 10_000 } }, defaultCommands);
    const answered = cardIds.filter((id) => out.world.cards[id]!.status === "ANSWERED");
    expect(agentDecisions({ ...near, world: { ...near.world, treasury: 10_000 } }, pid).length).toBeGreaterThan(AGENTS.maxCommandsPerPass);
    expect(out.agentSeq - near.agentSeq).toBe(AGENTS.maxCommandsPerPass); // só 3 tentativas por passada
    expect(answered).toHaveLength(AGENTS.maxCommandsPerPass);
  });

  it("guarda uma reserva de influência: só negocia se sobrar pelo menos 10 depois do custo", () => {
    const { state, pid, cardId } = give(startAt(), "PRESIDENT", "articulation_bancada_agreement_v1"); // custa 5 de influência
    const withInfluence = (n: number) => ({ ...state, world: { ...state.world, characters: { ...state.world.characters, [pid]: { ...state.world.characters[pid]!, influence: n } } } });
    const run = (n: number) => applyAgents(step(withAgent(withInfluence(n), pid), 1.2 * MONTH_REAL_MS), defaultCommands).world.cards[cardId]!.status;
    expect(run(12)).toBe("PENDING"); // 12 - 5 < 10
    expect(run(30)).toBe("ANSWERED");
  });

  it("nunca propõe leis, promete, registra candidatura nem faz campanha", () => {
    const s = withAgent(startAt(), "p1");
    const later = applyAgents(step(s, 3 * MONTH_REAL_MS), defaultCommands);
    expect(Object.keys(later.world.bills)).toHaveLength(0);
    expect(Object.keys(later.world.promises)).toHaveLength(0);
    expect(later.world.election.candidacies.p1).toBeUndefined();
  });

  it("a Câmara pauta o projeto perto do arquivamento; o Presidente sanciona com verba", () => {
    let s = startAt();
    const eco = who(s, "ECONOMY");
    s = processCommand(s, eco, { commandId: "cmd-00000001", matchId: "m", type: "bill.propose", payload: { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 3 } }, defaultCommands).state;
    const chamber = who(s, "CHAMBER");
    const early = withAgent(s, chamber);
    expect(agentDecisions(early, chamber).filter((d) => d.type === "bill.schedule")).toHaveLength(0); // longe do prazo
    const late = step(early, 1.8 * MONTH_REAL_MS); // faltam cerca de 0,2 mês para arquivar
    const decisions = agentDecisions(late, chamber).filter((d) => d.type === "bill.schedule");
    expect(decisions).toHaveLength(1);
    const scheduled = applyAgents(late, defaultCommands);
    expect(scheduled.world.bills["bill-1"]!.stage).toBe("CHAMBER_VOTE");

    // Sanção: projeto aguardando, Presidente com agente.
    const pres = who(s, "PRESIDENT");
    const awaiting = withAgent(
      { ...s, world: { ...s.world, bills: { "bill-1": { ...s.world.bills["bill-1"]!, stage: "AWAITING_SANCTION" as const } } } },
      pres,
    );
    expect(agentDecisions(awaiting, pres).map((d) => d.type)).toContain("bill.sanction");
    const poor = { ...awaiting, world: { ...awaiting.world, treasury: 0 } };
    expect(agentDecisions(poor, pres).map((d) => d.type)).not.toContain("bill.sanction");
  });

  it("o que o agente fez é contado só ao dono, em privado, para ele ler na volta", () => {
    const { state, pid } = give(startAt(), "PRESIDENT", "communication_accountability_v1");
    const done = applyAgents(step(withAgent(state, pid), 1.2 * MONTH_REAL_MS), defaultCommands);
    const e = ofType(done, "agent.acted")[0]!;
    expect(e.visibility).toBe("PARTICIPANT");
    expect((e.payload as any).summary).toContain("O agente virtual");
    for (const other of ids.filter((i) => i !== pid)) expect(isVisibleTo(e, other)).toBe(false);
  });

  it("é determinístico: mesma história, mesmas decisões", () => {
    const play = () => {
      const { state, pid } = give(startAt(3), "ECONOMY", "project_digitalization_v1");
      const s = applyAgents(step(withAgent({ ...state, world: { ...state.world, treasury: 9_000 } }, pid), 2.5 * MONTH_REAL_MS), defaultCommands);
      return JSON.stringify([ofType(s, "agent.acted").map((e) => e.payload), s.agentSeq, s.rng]);
    };
    expect(play()).toBe(play());
  });

  it("relógio pausado ou partida encerrada: o agente não faz nada", () => {
    const { state, pid } = give(startAt(), "PRESIDENT", "communication_accountability_v1");
    const near = step(withAgent(state, pid), 1.5 * MONTH_REAL_MS);
    const paused = { ...near, clock: { ...near.clock, paused: true } };
    expect(applyAgents(paused, defaultCommands)).toBe(paused);
    const ended = { ...near, status: "ENDED" as const };
    expect(applyAgents(ended, defaultCommands)).toBe(ended);
  });

  it("vota por continuar quando a sala decide o fim do mandato", () => {
    let s = tick(startAt(), 48.01 * MONTH_REAL_MS, defaultScheduledHandlers);
    expect(s.world.continuation).not.toBeNull();
    s = withAgent(s, "p2");
    const done = applyAgents(s, defaultCommands);
    expect(done.world.continuation!.votes.p2).toBe(false);
  });
});

void HOSPITAL_CARD_ID;
void GAME_MONTH_MS;
