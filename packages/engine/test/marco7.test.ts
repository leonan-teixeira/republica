import { describe, expect, it } from "vitest";
import { DECK, DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, SESSION } from "@republica/config";
import { CARDS, getCard } from "@republica/content";
import { CardDefinitionSchema, OFFICES, type Office } from "@republica/contracts";
import {
  appendEvents,
  defaultCommands,
  defaultScheduledHandlers,
  deliverCards,
  describeEffects,
  isVisibleTo,
  objectiveProgress,
  OBJECTIVES,
  processCommand,
  scoreOf,
  startMatch,
  tick,
  type MatchState,
} from "../src";

const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

const startAt = (seed: number, config = DEFAULT_MATCH_CONFIG, players = 6): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: ids(players), config }).state;
const to = (s: MatchState, month: number): MatchState => {
  const delta = month * GAME_MONTH_MS - s.clock.gameTimeMs;
  return tick(s, Math.ceil((delta / GAME_MONTH_MS) * MONTH_REAL_MS), defaultScheduledHandlers);
};
let counter = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++counter).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);
const code = (r: { result: { error?: { code: string } | undefined } }) => r.result.error?.code;
function who(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
/** Entrega uma carta do baralho a um cargo e devolve o estado e o id da carta. */
function give(s: MatchState, office: Office, defId: string) {
  const pid = who(s, office);
  const d = deliverCards(s, defId, s.clock.gameTimeMs, { onlyParticipantId: pid });
  const state = appendEvents(d.state, d.events);
  const card = Object.values(state.world.cards).filter((c) => c.recipientParticipantId === pid && c.definitionId === defId).at(-1)!;
  return { state, pid, cardId: card.id };
}

describe("baralho de 30 cartas", () => {
  it("tem 30 cartas com a distribuição de 02-SISTEMAS: 8 projetos, 6 crises, 5 investimentos, 4 articulações, 3 fiscalizações, 2 esquemas, 2 comunicações", () => {
    expect(CARDS).toHaveLength(30);
    const count = (c: string) => CARDS.filter((x) => x.category === c).length;
    expect({
      PROJECT: count("PROJECT"),
      CRISIS: count("CRISIS"),
      INVESTMENT: count("INVESTMENT"),
      ARTICULATION: count("ARTICULATION"),
      OVERSIGHT: count("OVERSIGHT"),
      SCHEME: count("SCHEME"),
      COMMUNICATION: count("COMMUNICATION"),
    }).toEqual({ PROJECT: 8, CRISIS: 6, INVESTMENT: 5, ARTICULATION: 4, OVERSIGHT: 3, SCHEME: 2, COMMUNICATION: 2 });
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(30);
  });

  it("toda carta tem opções, custos, expiração, consequência de ignorar e efeitos válidos", () => {
    for (const c of CARDS) {
      expect(CardDefinitionSchema.safeParse(c).success).toBe(true);
      expect(c.options.length).toBeGreaterThanOrEqual(2);
      expect(c.expiresAfterMonths).toBeGreaterThan(0);
      expect(c.ignoreConsequence.length).toBeGreaterThan(10);
      expect(c.eligibleOffices.length).toBeGreaterThan(0);
      if (c.category !== "COMMUNICATION") expect(c.situation).toContain("{region}");
      // Opção que cria obra tem duração e prevê custo; crise tem resposta e dano.
      if (c.category === "CRISIS") {
        expect(c.crisis).toBeDefined();
        expect(c.options.some((o) => o.durationMonths && o.effects.some((e) => e.type === "RESOLVE_CRISIS"))).toBe(true);
      }
      for (const o of c.options) {
        if (o.durationMonths) expect(o.publicCost).toBeGreaterThan(0);
        expect(o.description.length).toBeGreaterThan(5);
      }
    }
  });

  it("cada cargo recebe decisões recorrentes de mais de um tipo", () => {
    const recurring = ["PROJECT", "INVESTMENT", "ARTICULATION", "OVERSIGHT", "COMMUNICATION"];
    for (const office of OFFICES) {
      const mine = CARDS.filter((c) => recurring.includes(c.category) && c.eligibleOffices.includes(office));
      expect(mine.length).toBeGreaterThanOrEqual(4);
      expect(new Set(mine.map((c) => c.category)).size).toBeGreaterThanOrEqual(2);
    }
  });

  it("as consequências aparecem em português a partir dos efeitos estruturados", () => {
    const card = getCard("project_industrial_incentive_v1");
    const text = describeEffects(card.options[0]!, "Sul").join(" | ");
    expect(text).toContain("+4 em atividade econômica");
    expect(text).toContain("+1 em pressão do custo de vida");
    expect(text).toContain("manutenção de 0,4");
    const agreement = describeEffects(getCard("articulation_bancada_agreement_v1").options[0]!, "Sul").join(" ");
    expect(agreement).toContain("apoio das bancadas");
  });

  it("projetos e investimentos mudam indicadores nacionais ao concluir, e o público vê a causa", () => {
    const { state, pid, cardId } = give(startAt(1, QUIET), "PRESIDENT", "project_digitalization_v1");
    const before = state.world.economicActivity;
    const r = run(state, pid, "card.respond", { cardId, optionId: "build" });
    expect(r.result.error).toBeUndefined();
    const done = to(r.state, 4.01);
    expect(done.world.economicActivity).toBe(before + 2);
    expect(done.world.indicators.stability).toBe(71);
    const ev = ofType(done, "indicator.updated").find((e) => (e.payload as any).indicator === "economicActivity")!;
    expect(ev.visibility).toBe("PUBLIC");
    expect(ev.payload).toMatchObject({ delta: 2, cause: { type: "project" } });
  });
});

describe("distribuição mensal de cartas", () => {
  it("todo jogador recebe decisões nos primeiros meses, em privado, sem passar do teto e sem repetir cedo", () => {
    const s = to(startAt(1), 11.5);
    const delivered = ofType(s, "card.delivered").filter((e) => !["SCHEME", "CRISIS"].includes((e.payload as any).category));
    for (const id of ids(6)) {
      expect(delivered.filter((e) => e.audienceIds[0] === id).length).toBeGreaterThanOrEqual(1);
    }
    for (const e of delivered) {
      expect(e.visibility).toBe("PARTICIPANT");
      expect(e.audienceIds).toHaveLength(1);
    }
    // Sem repetição da mesma carta ao mesmo jogador dentro de 12 meses.
    for (const id of ids(6)) {
      const defs = delivered.filter((e) => e.audienceIds[0] === id).map((e) => (e.payload as any).definitionId);
      expect(new Set(defs).size).toBe(defs.length);
    }
  });

  it("não passa de 3 pendentes por distribuição e é determinística com reinício no meio", () => {
    const s = startAt(4);
    const a = to(s, 30);
    for (const id of ids(6)) {
      const open = Object.values(a.world.cards).filter((c) => c.recipientParticipantId === id && c.status === "PENDING" && c.definitionId !== "x").length;
      expect(open).toBeLessThanOrEqual(5); // teto do gabinete
    }
    const mid = JSON.parse(JSON.stringify(to(s, 15))) as MatchState;
    const b = to(mid, 30);
    const brief = (st: MatchState) => JSON.stringify(ofType(st, "card.delivered").map((e) => [e.audienceIds, (e.payload as any).definitionId]));
    expect(brief(b)).toBe(brief(a));
    expect(b.rng).toEqual(a.rng);
  });

  it("recurringCards: false desliga a distribuição e as crises recorrentes", () => {
    const s = to(startAt(1, QUIET), 20);
    expect(ofType(s, "card.delivered").filter((e) => !["SCHEME", "PROJECT", "CRISIS"].includes((e.payload as any).category))).toHaveLength(0);
    expect(ofType(s, "crisis.started").length).toBe(1); // só o apagão do roteiro
  });
});

describe("crises recorrentes", () => {
  it("respeitam o intervalo mínimo em tempo real e nunca repetem a mesma crise aberta", () => {
    const s = to(startAt(2), 48);
    const started = ofType(s, "crisis.started");
    expect(started.length).toBeGreaterThan(3);
    const gapMs = DECK.crisisMinGapRealSeconds * 1000 * s.clock.speedMultiplier;
    for (let i = 1; i < started.length; i++) {
      expect(started[i]!.gameTimeMs - started[i - 1]!.gameTimeMs).toBeGreaterThanOrEqual(gapMs);
    }
    // Em nenhum instante há duas crises abertas da mesma definição.
    const open = new Map<string, string>();
    for (const e of s.events) {
      const p = e.payload as any;
      if (e.type === "crisis.started") {
        const def = s.world.crises[p.crisisId]!.definitionId;
        expect([...open.values()]).not.toContain(def);
        open.set(p.crisisId, def);
      }
      if (e.type === "crisis.resolved") open.delete(p.crisisId);
    }
  });

  it("danos nacionais de uma greve são devolvidos quando ela termina", () => {
    const base = startAt(1, QUIET);
    const trigger = defaultScheduledHandlers["crisis.trigger"]!;
    const out = trigger(base, { id: "x", dueAtGameTimeMs: 0, priority: 2, insertionSequence: 99, type: "crisis.trigger", payload: { definitionId: "crisis_strike_v1" }, status: "PENDING" });
    const started = appendEvents(out.state, out.events);
    expect(started.world.indicators.employment).toBe(47);
    expect(started.world.economicActivity).toBe(48);
    const ended = to(started, 3.01);
    expect(ended.world.indicators.employment).toBe(50);
    expect(ended.world.economicActivity).toBe(50);
    expect(ofType(ended, "indicator.updated").length).toBeGreaterThanOrEqual(4); // dois danos e duas devoluções
  });

  it("responder à crise também devolve os danos nacionais, uma única vez", () => {
    const base = startAt(1, QUIET);
    const trigger = defaultScheduledHandlers["crisis.trigger"]!;
    const out = trigger(base, { id: "x", dueAtGameTimeMs: 0, priority: 2, insertionSequence: 99, type: "crisis.trigger", payload: { definitionId: "crisis_price_spike_v1" }, status: "PENDING" });
    const started = appendEvents(out.state, out.events);
    expect(started.world.indicators.costOfLiving).toBe(56);
    const pid = who(started, "PRESIDENT");
    const card = Object.values(started.world.cards).find((c) => c.recipientParticipantId === pid && c.definitionId === "crisis_price_spike_v1")!;
    const r = run(started, pid, "card.respond", { cardId: card.id, optionId: "respond" });
    expect(r.result.error).toBeUndefined();
    const done = to(r.state, 2.01);
    expect(done.world.indicators.costOfLiving).toBe(50);
    const later = to(done, 8);
    expect(later.world.indicators.costOfLiving).toBe(50); // não devolve de novo no fim natural
  });
});

describe("custos de influência e acordos", () => {
  it("opção com custo de influência desconta, avisa só o dono e recusa sem saldo", () => {
    const { state, pid, cardId } = give(startAt(1, QUIET), "PRESIDENT", "articulation_bancada_agreement_v1");
    const ok = run(state, pid, "card.respond", { cardId, optionId: "close" });
    expect(ok.result.error).toBeUndefined();
    expect(ok.state.world.characters[pid]!.influence).toBe(25);
    const res = ofType(ok.state, "resources.updated").at(-1)!;
    expect(res.visibility).toBe("PARTICIPANT");
    for (const other of ids(6).filter((i) => i !== pid)) expect(isVisibleTo(res, other)).toBe(false);

    const poor = { ...state, world: { ...state.world, characters: { ...state.world.characters, [pid]: { ...state.world.characters[pid]!, influence: 2 } } } };
    const no = run(poor, pid, "card.respond", { cardId, optionId: "close" });
    expect(code(no)).toBe("INSUFFICIENT_FUNDS");
    expect(no.result.error!.message).toContain("Influência insuficiente");
    expect(no.state.world.cards[cardId]!.status).toBe("PENDING"); // não gastou a carta
  });

  const tendencyScore = (s: MatchState) => {
    const e = ofType(s, "vote.opened").at(-1)!.payload as any;
    const rank = { CONTRARIA: 0, INDECISA: 1, FAVORAVEL: 2 } as const;
    return e.tendencies.reduce((sum: number, t: any) => sum + rank[t.tendency as keyof typeof rank], 0);
  };
  const open = (s: MatchState) => {
    const eco = who(s, "PRESIDENT");
    let r = run(s, eco, "bill.propose", { sector: "INFRASTRUCTURE", region: "NORTE", investment: 15, durationMonths: 3 }).state;
    return run(r, who(r, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
  };

  it("acordo ativo melhora a tendência das bancadas para os projetos do autor; ruptura piora; o prazo vence", () => {
    const base = startAt(1, QUIET);
    const eco = who(base, "PRESIDENT");
    const withAgreement = (bonus: number, expiresAtMs: number): MatchState => ({
      ...base,
      world: { ...base.world, characters: { ...base.world.characters, [eco]: { ...base.world.characters[eco]!, agreements: [{ label: "teste", bonus, expiresAtMs }] } } },
    });
    const none = tendencyScore(open(base));
    const good = tendencyScore(open(withAgreement(150, 99 * GAME_MONTH_MS)));
    const bad = tendencyScore(open(withAgreement(-150, 99 * GAME_MONTH_MS)));
    const expired = tendencyScore(open(withAgreement(150, 0)));
    expect(good).toBeGreaterThan(none);
    expect(bad).toBeLessThan(none);
    expect(expired).toBe(none);
  });

  it("fechar o acordo de bancada cria o acordo com validade", () => {
    const { state, pid, cardId } = give(startAt(1, QUIET), "SENATE", "articulation_bancada_agreement_v1");
    const s = run(state, pid, "card.respond", { cardId, optionId: "close" }).state;
    const [a] = s.world.characters[pid]!.agreements;
    expect(a).toMatchObject({ label: "Acordo de bancada", bonus: 40, expiresAtMs: s.clock.gameTimeMs + 6 * GAME_MONTH_MS });
  });
});

describe("objetivos pessoais e pontuação", () => {
  it("cada humano recebe um objetivo; os públicos são anunciados a todos e os secretos só ao dono", () => {
    const s = startAt(3, QUIET);
    const assigned = ofType(s, "objective.assigned");
    expect(assigned).toHaveLength(6);
    for (const e of assigned) {
      const p = e.payload as any;
      const def = OBJECTIVES.find((o) => o.id === p.objective.id)!;
      expect(s.world.characters[p.participantId]!.objective).toBe(def.id);
      for (const id of ids(6)) expect(isVisibleTo(e, id)).toBe(!def.secret || id === p.participantId);
    }
  });

  it("progresso 0 a 100 por objetivo", () => {
    const base = startAt(3, QUIET);
    const pid = "p1";
    const withObj = (objective: string, patch: Record<string, unknown> = {}, world: Record<string, unknown> = {}): MatchState => ({
      ...base,
      world: { ...base.world, ...world, characters: { ...base.world.characters, [pid]: { ...base.world.characters[pid]!, objective, ...patch } } },
    });
    const regions = (v: number) => Object.fromEntries(["NORTE", "NORDESTE", "CENTRO_OESTE", "SUDESTE", "SUL"].map((r) => [r, { publicServices: v }]));
    const k = SESSION.objectives;
    expect(objectiveProgress(withObj("SERVICES", {}, { regions: regions(k.servicesTarget) }).world, pid)).toBe(100);
    expect(objectiveProgress(withObj("SERVICES", {}, { regions: regions((50 + k.servicesTarget) / 2) }).world, pid)).toBeCloseTo(50);
    expect(objectiveProgress(withObj("INFLUENCE", { influence: k.influenceTarget }).world, pid)).toBe(100);
    expect(objectiveProgress(withObj("INFLUENCE", { influence: 30 }).world, pid)).toBe(0);
    expect(objectiveProgress(withObj("CLANDESTINE", { personalFunds: 400 }).world, pid)).toBe(50);
    expect(objectiveProgress(withObj("ELECTION").world, pid)).toBe(0);
    expect(objectiveProgress(withObj("ELECTION", { elections: { ran: 1, won: 0 } }).world, pid)).toBe(40);
    expect(objectiveProgress(withObj("ELECTION", { elections: { ran: 2, won: 1 } }).world, pid)).toBe(100);
    const bill = { sector: "INFRASTRUCTURE", authorParticipantId: pid, executorParticipantId: null, supporters: [], program: { status: "DONE" } };
    expect(objectiveProgress(withObj("INFRASTRUCTURE", {}, { bills: { a: bill } }).world, pid)).toBe(50);
    expect(objectiveProgress(withObj("INFRASTRUCTURE", {}, { bills: { a: bill, b: bill } }).world, pid)).toBe(100);
  });

  it("pontuação: 40% contribuição, 25% confiança, 20% objetivo, 15% trajetória", () => {
    const base = startAt(3, QUIET);
    const pid = "p1";
    const ch = base.world.characters[pid]!;
    const w = {
      ...base.world,
      characters: { ...base.world.characters, [pid]: { ...ch, objective: "INFLUENCE", influence: SESSION.objectives.influenceTarget, trust: 80, elections: { ran: 2, won: 1 } } },
    };
    const s = scoreOf(w, pid, true);
    expect(s).toMatchObject({ contribution: 50, trust: 80, objective: 100, trajectory: 50 });
    expect(s.score).toBeCloseTo(0.4 * 50 + 0.25 * 80 + 0.2 * 100 + 0.15 * 50, 1);
    const partial = scoreOf(w, pid, false);
    expect(partial.score).toBeCloseTo((0.4 * 50 + 0.25 * 80 + 0.15 * 50) / 0.8, 1);
  });
});

describe("fim do mandato e votação da sala", () => {
  const atTermEnd = (seed = 1) => to(startAt(seed, QUIET), 48.01);

  it("o resumo do mandato é público, parcial e não revela objetivos secretos", () => {
    const s = atTermEnd();
    const e = ofType(s, "term.summary")[0]!;
    expect(e.visibility).toBe("PUBLIC");
    const p = e.payload as any;
    expect(p.ranking).toHaveLength(6);
    for (const r of p.ranking) expect(r.objective).toBeNull();
    expect(JSON.stringify(p)).not.toMatch(/CLANDESTINE|personalFunds|influence/);
    const scores = p.ranking.map((r: any) => r.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(p.national).toMatchObject({ lawsEnacted: 0, verdict: expect.any(String) });
    expect(s.world.continuation).toMatchObject({ term: 1 });
  });

  it("maioria estrita por encerrar encerra a partida com resumo final e objetivos revelados", () => {
    let s = atTermEnd();
    for (const id of ["p1", "p2", "p3"]) s = run(s, id, "continuation.vote", { end: true }).state;
    expect(s.status).toBe("ACTIVE"); // 3 de 6 não é maioria estrita
    s = run(s, "p4", "continuation.vote", { end: true }).state;
    expect(s.status).toBe("ENDED");
    const ended = ofType(s, "match.ended")[0]!;
    expect(ended.payload).toMatchObject({ reason: "VOTE", verdict: expect.stringMatching(/GOOD|REGULAR|FRAGILE/) });
    const ranking = (ended.payload as any).ranking;
    expect(ranking).toHaveLength(6);
    for (const r of ranking) expect(r.objective).toMatchObject({ id: expect.any(String), progress: expect.any(Number) });
    expect(ofType(s, "continuation.decided")[0]!.payload).toMatchObject({ decision: "END" });
    // Partida encerrada: sem mais tempo, nem comandos.
    const frozen = tick(s, 10 * MONTH_REAL_MS, defaultScheduledHandlers);
    expect(frozen).toBe(s);
    expect(code(run(s, "p1", "pause.vote", { pause: true }))).toBe("MATCH_NOT_ACTIVE");
  });

  it("maioria por continuar decide na hora; sem maioria, continua no prazo", () => {
    let s = atTermEnd();
    for (const id of ["p1", "p2", "p3", "p4"]) s = run(s, id, "continuation.vote", { end: false }).state;
    expect(s.world.continuation).toBeNull();
    expect(ofType(s, "continuation.decided")[0]!.payload).toMatchObject({ decision: "CONTINUE" });
    expect(code(run(s, "p5", "continuation.vote", { end: true }))).toBe("INVALID_TRANSITION");

    let t = atTermEnd();
    t = run(t, "p1", "continuation.vote", { end: true }).state;
    t = run(t, "p2", "continuation.vote", { end: true }).state;
    t = to(t, 48 + SESSION.continuationVoteMonths + 0.1);
    expect(t.status).toBe("ACTIVE");
    expect(ofType(t, "continuation.decided")[0]!.payload).toMatchObject({ decision: "CONTINUE" });
    expect(t.world.election.term).toBe(2);
  });

  it("só quem tem personagem vota; trocar o voto vale o último", () => {
    let s = atTermEnd();
    expect(code(run(s, "intruso", "continuation.vote", { end: true }))).toBe("FORBIDDEN");
    s = run(s, "p1", "continuation.vote", { end: true }).state;
    s = run(s, "p1", "continuation.vote", { end: false }).state;
    expect(s.world.continuation!.votes).toEqual({ p1: false });
  });
});

describe("colapso coletivo", () => {
  const lowStability = (): MatchState => {
    const s = startAt(1, QUIET);
    return { ...s, world: { ...s.world, indicators: { ...s.world.indicators, stability: 5 } } };
  };

  it("estabilidade abaixo de 10 por 3 meses seguidos encerra em colapso, com avisos antes", () => {
    const s = to(lowStability(), 3.01);
    expect(ofType(s, "collapse.risk").map((e) => (e.payload as any).months)).toEqual([1, 2]);
    expect(s.status).toBe("ENDED");
    const ended = ofType(s, "match.ended")[0]!;
    expect(ended.payload).toMatchObject({ reason: "COLLAPSE", verdict: "COLLAPSE" });
    // Objetivos cumpridos não viram vitória: o veredito é só colapso e as contribuições aparecem.
    expect((ended.payload as any).ranking.every((r: any) => typeof r.contribution === "number")).toBe(true);
  });

  it("a contagem zera se o indicador se recupera antes do terceiro mês", () => {
    let s = to(lowStability(), 2.01);
    expect(s.status).toBe("ACTIVE");
    s = { ...s, world: { ...s.world, indicators: { ...s.world.indicators, stability: 40 } } };
    s = to(s, 3.01);
    expect(s.world.collapse.stability).toBe(0);
    expect(s.status).toBe("ACTIVE");
  });

  it("serviços abaixo de 10 por 3 meses também colapsam", () => {
    const s0 = startAt(1, QUIET);
    const regions = Object.fromEntries(Object.entries(s0.world.regions).map(([k]) => [k, { publicServices: 5 }]));
    const s = to({ ...s0, world: { ...s0.world, regions: regions as any } }, 3.01);
    expect(s.status).toBe("ENDED");
    expect((ofType(s, "match.ended")[0]!.payload as any).reason).toBe("COLLAPSE");
  });
});

describe("bordas da distribuição e das ondas de crise", () => {
  const ev = (type: string, dueAtGameTimeMs: number, payload: unknown = null) => ({ id: "x", dueAtGameTimeMs, priority: 5, insertionSequence: 999, type, payload, status: "PENDING" as const });
  const withRng = (s: MatchState, seed: number): MatchState => ({ ...s, rng: { seed, position: 0 } });
  const deal = defaultScheduledHandlers["deck.deal"]!;
  const wave = defaultScheduledHandlers["crisis.wave"]!;
  const recurringDeliveries = (events: readonly { type?: string; payload?: unknown }[]) =>
    events.filter((e) => e.type === "card.delivered" && !["SCHEME", "CRISIS"].includes((e.payload as any).category));

  it("a chance mensal de receber carta é de cerca de 65% por jogador", () => {
    const base = startAt(1, QUIET, 6);
    // Gabinete vazio de cartas: só a chance decide.
    const clean: MatchState = { ...base, world: { ...base.world, cards: {} } };
    let delivered = 0;
    const trials = 300;
    for (let seed = 1; seed <= trials; seed++) delivered += recurringDeliveries(deal(withRng(clean, seed), ev("deck.deal", 10 * GAME_MONTH_MS)).events).length;
    const rate = delivered / (trials * 6);
    expect(rate).toBeGreaterThan(DECK.dealChancePct / 100 - 0.1);
    expect(rate).toBeLessThan(DECK.dealChancePct / 100 + 0.1);
  });

  it("quem já espera por 3 cartas não recebe mais nenhuma", () => {
    const base = startAt(1, QUIET, 6);
    const pid = who(base, "PRESIDENT");
    const card = (n: number) => ({ id: `card-x${n}`, definitionId: "communication_accountability_v1", recipientParticipantId: pid, recipientOffice: "PRESIDENT" as Office, regionId: "SUL" as const, status: "PENDING" as const, deliveredAtMs: 0, expiresAtMs: 99 * GAME_MONTH_MS, crisisId: null });
    const full: MatchState = { ...base, world: { ...base.world, cards: Object.fromEntries([1, 2, 3].map((n) => [`card-x${n}`, card(n)])) } };
    for (let seed = 1; seed <= 150; seed++) {
      const out = deal(withRng(full, seed), ev("deck.deal", 10 * GAME_MONTH_MS));
      expect(recurringDeliveries(out.events).filter((e: any) => e.audienceIds[0] === pid)).toHaveLength(0);
    }
  });

  it("uma onda de crise adiada pelo intervalo mínimo não cria crise nem perde a onda", () => {
    const base = startAt(1, QUIET, 6);
    const now = 10 * GAME_MONTH_MS;
    const gap = DECK.crisisMinGapRealSeconds * 1000 * base.clock.speedMultiplier;
    const recent: MatchState = { ...base, world: { ...base.world, lastCrisisStartMs: now - 1000 } };
    const out = wave(recent, ev("crisis.wave", now, { index: 3 }));
    expect(out.events).toHaveLength(0);
    expect(Object.keys(out.state.world.crises)).toHaveLength(0);
    const pending = out.state.scheduler.events.filter((e) => e.type === "crisis.wave" && e.status === "PENDING");
    expect(pending.map((e) => e.dueAtGameTimeMs)).toContain(now - 1000 + gap);
  });

  it("nunca sorteia uma crise cuja definição já está aberta", () => {
    const base = startAt(1, QUIET, 6);
    const crises = CARDS.filter((c) => c.category === "CRISIS");
    const [free, ...busy] = crises;
    const open = Object.fromEntries(
      busy.map((c, i) => [`crisis-o${i}`, { id: `crisis-o${i}`, definitionId: c.id, title: c.title, regionId: "SUL", status: "OPEN", startedAtMs: 0, damage: 1, recovered: 0, nationalApplied: [], naturalEndEventId: "none" }]),
    );
    const s: MatchState = { ...base, world: { ...base.world, crises: open as any } };
    for (let seed = 1; seed <= 60; seed++) {
      const out = wave(withRng(s, seed), ev("crisis.wave", 20 * GAME_MONTH_MS, { index: 1 }));
      const started = out.events.filter((e) => e.type === "crisis.started");
      expect(started).toHaveLength(1);
      const newest = Object.values(out.state.world.crises).find((c) => !open[c.id]);
      expect(newest!.definitionId).toBe(free!.id);
    }
  });
});
