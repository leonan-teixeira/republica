import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, LEGISLATION } from "@republica/config";
import {
  type BillProposePayload,
  type Office,
  type RegionId,
  type Sector,
} from "@republica/contracts";
import { defaultCommands, defaultScheduledHandlers, startMatch, tick, processCommand, type Bill, type MatchState } from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;

const startAt = (seed: number): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: ids, config: DEFAULT_MATCH_CONFIG }).state;
const advance = (s: MatchState, months: number): MatchState => tick(s, Math.round(months * MONTH_REAL_MS), defaultScheduledHandlers);

let counter = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++counter).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);

function who(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);
const bill = (s: MatchState, id = "bill-1"): Bill => s.world.bills[id]!;
const code = (r: { result: { error?: { code: string } | undefined } }) => r.result.error?.code;

interface Terms {
  sector: Sector;
  region: RegionId;
  investment: 5 | 10 | 15;
}

/** Projeto de apoio dividido: o resultado depende do sorteio, então os testes usam sementes escolhidas. */
const PASS: Terms = { sector: "HEALTH", region: "CENTRO_OESTE", investment: 5 };
const NO_SUPPORT: Terms = { sector: "INFRASTRUCTURE", region: "NORTE", investment: 10 };
const passesBoth = PASS;

const propose = (s: MatchState, office: Office, t: Terms, extra: Partial<BillProposePayload> = {}) =>
  run(s, who(s, office), "bill.propose", { ...t, durationMonths: 6, ...extra });

/** Protocola, pauta na Câmara (com apoio opcional) e fecha a votação. */
function throughChamber(s: MatchState, t: Terms, support = false) {
  let r = propose(s, "PRESIDENT", t);
  expect(r.result.error).toBeUndefined();
  r = run(r.state, who(r.state, "CHAMBER"), "bill.schedule", { billId: "bill-1" });
  expect(r.result.error).toBeUndefined();
  if (support) {
    r = run(r.state, who(r.state, "CHAMBER"), "bill.support", { billId: "bill-1" });
    expect(r.result.error).toBeUndefined();
  }
  return advance(r.state, LEGISLATION.voteWindowMonths + 0.01);
}
function throughSenate(s: MatchState) {
  const r = run(s, who(s, "SENATE"), "bill.schedule", { billId: "bill-1" });
  expect(r.result.error).toBeUndefined();
  return advance(r.state, LEGISLATION.voteWindowMonths + 0.01);
}

const seedWhere = (pred: (seed: number) => boolean): number => {
  for (let seed = 1; seed <= 500; seed++) if (pred(seed)) return seed;
  throw new Error("nenhuma semente satisfaz o cenário");
};
const stageAfterBoth = (seed: number) => {
  const s = throughChamber(startAt(seed), PASS);
  return s.world.bills["bill-1"]!.stage === "SENATE_REVIEW" ? throughSenate(s).world.bills["bill-1"]!.stage : "CHAMBER_REJECTED";
};
/** Semente em que o projeto passa nas duas casas. */
const SEED = seedWhere((seed) => stageAfterBoth(seed) === "AWAITING_SANCTION");
/** Semente em que a Câmara rejeita mesmo com apoio público. */
const REJECT_SEED = seedWhere((seed) => throughChamber(startAt(seed), NO_SUPPORT, true).world.bills["bill-1"]!.stage === "REJECTED");
const start = (seed = SEED): MatchState => startAt(seed);

describe("protocolo", () => {
  it("protocola com estrutura fixa, autoria pública e prazo de pauta", () => {
    const s = start();
    const r = propose(s, "PRESIDENT", passesBoth, { justification: "Texto livre só informa." });
    expect(r.result.accepted).toBe(true);
    const b = bill(r.state);
    expect(b).toMatchObject({ stage: "CHAMBER_AGENDA", authorParticipantId: who(s, "PRESIDENT"), authorOffice: "PRESIDENT", version: 1 });
    const ev = ofType(r.state, "bill.proposed")[0]!;
    expect(ev.visibility).toBe("PUBLIC");
    expect(ev.payload).toMatchObject({ billId: "bill-1", authorOffice: "PRESIDENT", stage: "CHAMBER_AGENDA" });
    expect((ev.payload as any).deadlineAtGameTimeMs - ev.gameTimeMs).toBe(LEGISLATION.agendaDeadlineMonths * GAME_MONTH_MS);
  });

  it("rejeita valores fora das opções e texto livre como efeito", () => {
    const s = start();
    const me = who(s, "PRESIDENT");
    expect(code(run(s, me, "bill.propose", { ...passesBoth, durationMonths: 6, investment: 7 }))).toBe("INVALID_PAYLOAD");
    expect(code(run(s, me, "bill.propose", { ...passesBoth, durationMonths: 6, effect: "treasury+1000" }))).toBe("INVALID_PAYLOAD");
    expect(code(run(s, me, "bill.propose", { ...passesBoth, durationMonths: 6, justification: "x".repeat(281) }))).toBe("INVALID_PAYLOAD");
  });

  it("STF não protocola, e há limite de projetos abertos por autor", () => {
    let s = start();
    expect(code(propose(s, "COURT", passesBoth))).toBe("FORBIDDEN");
    for (let i = 0; i < LEGISLATION.maxOpenBillsPerAuthor; i++) s = propose(s, "PRESIDENT", passesBoth).state;
    const r = propose(s, "PRESIDENT", passesBoth);
    expect(code(r)).toBe("INVALID_TRANSITION");
    expect(r.result.error!.message).toContain("limite");
  });
});

describe("fluxo completo", () => {
  it("percorre Câmara, Senado, sanção e execução, sem reservar verba duas vezes", () => {
    let s = throughChamber(start(), passesBoth);
    expect(bill(s).stage).toBe("SENATE_REVIEW");
    expect(ofType(s, "vote.closed")[0]!.payload).toMatchObject({ house: "CHAMBER", approved: true, stage: "SENATE_REVIEW" });

    s = throughSenate(s);
    expect(bill(s).stage).toBe("AWAITING_SANCTION");

    const before = s.world;
    const r = run(s, who(s, "PRESIDENT"), "bill.sanction", { billId: "bill-1" });
    expect(r.result.error).toBeUndefined();
    s = r.state;
    const cost = bill(s).investment;
    expect(s.world.treasury).toBe(before.treasury - cost);
    expect(s.world.reserved).toBe(before.reserved + cost);
    expect(bill(s).stage).toBe("ENACTED");
    expect(ofType(s, "bill.sanctioned")[0]!.payload).toMatchObject({ auto: false, funded: true });

    // Sancionar de novo não gasta de novo.
    const again = run(s, who(s, "PRESIDENT"), "bill.sanction", { billId: "bill-1" });
    expect(code(again)).toBe("INVALID_TRANSITION");

    const servicesBefore = s.world.regions[passesBoth.region].publicServices;
    s = advance(s, 6.01);
    expect(bill(s).program!.status).toBe("DONE");
    expect(s.world.reserved).toBe(before.reserved);
    expect(ofType(s, "bill.program_completed")).toHaveLength(1);
    const gain = (ofType(s, "bill.program_completed")[0]!.payload as any).gain as number;
    expect(gain).toBeGreaterThan(0);
    expect(s.world.regions[passesBoth.region].publicServices).toBeGreaterThanOrEqual(servicesBefore + gain - 100);
    // A cadeia de autoria permanece: quem propôs aparece no efeito.
    const upd = ofType(s, "region.updated").filter((e) => (e.payload as any).cause?.type === "bill");
    expect(upd).toHaveLength(1);
    expect(upd[0]!.payload).toMatchObject({ authorParticipantId: who(s, "PRESIDENT"), delta: gain });
  });

  it("conclusão do programa roda uma única vez, mesmo se o evento chegar duas vezes", () => {
    let s = throughSenate(throughChamber(start(), passesBoth));
    s = run(s, who(s, "PRESIDENT"), "bill.sanction", { billId: "bill-1" }).state;
    const handler = defaultScheduledHandlers["bill.program_complete"]!;
    const event = { id: "x", dueAtGameTimeMs: s.clock.gameTimeMs, priority: 1, insertionSequence: 99, type: "bill.program_complete", payload: { billId: "bill-1" }, status: "PENDING" as const };
    const first = handler(s, event);
    expect(first.events.some((e) => e.type === "budget.spent")).toBe(true);
    const second = handler(first.state, event);
    expect(second.events).toHaveLength(0);
    expect(second.state.world.reserved).toBe(first.state.world.reserved);
    expect(second.state.world.regions).toEqual(first.state.world.regions);
  });

  it("o resto do jogo continua durante a tramitação", () => {
    let s = start();
    s = propose(s, "PRESIDENT", passesBoth).state;
    const monthlyBefore = ofType(s, "economy.monthly").length;
    s = advance(s, 1.5);
    expect(ofType(s, "economy.monthly").length).toBeGreaterThan(monthlyBefore);
    expect(bill(s).stage).toBe("CHAMBER_AGENDA");
  });
});

describe("bancadas e presidência da casa", () => {
  it("votos vêm das bancadas: projeto sem apoio é rejeitado mesmo com apoio público da presidência", () => {
    let s = startAt(REJECT_SEED);
    s = propose(s, "PRESIDENT", NO_SUPPORT).state;
    s = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
    const sup = run(s, who(s, "CHAMBER"), "bill.support", { billId: "bill-1" });
    expect(sup.result.error).toBeUndefined();
    s = advance(sup.state, LEGISLATION.voteWindowMonths + 0.01);
    expect(bill(s).stage).toBe("REJECTED");
    const closed = ofType(s, "vote.closed")[0]!.payload as any;
    expect(closed.approved).toBe(false);
    expect(closed.results).toHaveLength(5);
    expect(closed.publicSupport).toBe(true);
    expect(closed.yes).toBeLessThanOrEqual(2);
  });

  it("apoio público só vale uma vez, só da presidência da casa e só durante a votação", () => {
    let s = start();
    s = propose(s, "PRESIDENT", passesBoth).state;
    expect(code(run(s, who(s, "CHAMBER"), "bill.support", { billId: "bill-1" }))).toBe("INVALID_TRANSITION");
    s = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
    expect(code(run(s, who(s, "SENATE"), "bill.support", { billId: "bill-1" }))).toBe("FORBIDDEN");
    expect(code(run(s, who(s, "PRESIDENT"), "bill.support", { billId: "bill-1" }))).toBe("FORBIDDEN");
    const ok = run(s, who(s, "CHAMBER"), "bill.support", { billId: "bill-1" });
    expect(ok.result.accepted).toBe(true);
    expect(code(run(ok.state, who(s, "CHAMBER"), "bill.support", { billId: "bill-1" }))).toBe("ALREADY_PROCESSED");
  });

  it("só a presidência da Câmara pauta e só uma votação por casa por vez", () => {
    let s = start();
    s = propose(s, "PRESIDENT", passesBoth).state;
    s = propose(s, "PRESIDENT", passesBoth).state;
    expect(code(run(s, who(s, "SENATE"), "bill.schedule", { billId: "bill-1" }))).toBe("FORBIDDEN");
    expect(code(run(s, who(s, "PRESIDENT"), "bill.schedule", { billId: "bill-1" }))).toBe("FORBIDDEN");
    s = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
    const second = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-2" });
    expect(code(second)).toBe("INVALID_TRANSITION");
    expect(second.result.error!.message).toContain("votação em andamento");
    // Depois que a primeira fecha, a segunda pode ser pautada.
    s = advance(s, LEGISLATION.voteWindowMonths + 0.01);
    expect(run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-2" }).result.accepted).toBe(true);
  });

  it("a votação é determinística para a mesma semente e os mesmos comandos", () => {
    const play = () => {
      const s = throughChamber(start(SEED), passesBoth);
      return JSON.stringify(ofType(s, "vote.closed").map((e) => e.payload));
    };
    expect(play()).toBe(play());
  });
});

describe("prazos", () => {
  it("sem pauta na Câmara em 2 meses: arquivamento público", () => {
    let s = propose(start(), "PRESIDENT", passesBoth).state;
    s = advance(s, LEGISLATION.agendaDeadlineMonths + 0.01);
    expect(bill(s).stage).toBe("ARCHIVED");
    expect(ofType(s, "bill.archived")[0]!).toMatchObject({ visibility: "PUBLIC", payload: { reason: "NO_AGENDA", house: "CHAMBER" } });
    // Pauta fora do prazo é recusada.
    expect(code(run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }))).toBe("INVALID_TRANSITION");
  });

  it("sem pauta no Senado em 2 meses: arquivamento", () => {
    let s = throughChamber(start(), passesBoth);
    s = advance(s, LEGISLATION.agendaDeadlineMonths + 0.01);
    expect(bill(s).stage).toBe("ARCHIVED");
    expect(ofType(s, "bill.archived")[0]!.payload).toMatchObject({ house: "SENATE" });
  });

  it("pautar a tempo cancela o arquivamento", () => {
    let s = propose(start(), "PRESIDENT", passesBoth).state;
    s = advance(s, 1);
    s = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
    s = advance(s, 1.5);
    expect(ofType(s, "bill.archived")).toHaveLength(0);
    expect(bill(s).stage).not.toBe("ARCHIVED");
  });

  it("sem sanção em 1 mês: sanção automática, com verba reservada", () => {
    let s = throughSenate(throughChamber(start(), passesBoth));
    const reservedBefore = s.world.reserved;
    s = advance(s, LEGISLATION.sanctionMonths + 0.01);
    expect(bill(s).stage).toBe("ENACTED");
    expect(ofType(s, "bill.sanctioned")[0]!.payload).toMatchObject({ auto: true, funded: true });
    expect(s.world.reserved).toBe(reservedBefore + bill(s).investment);
  });

  it("sanção automática sem verba: a lei vigora sem programa e nada é gasto", () => {
    let s = throughSenate(throughChamber(start(), passesBoth));
    s = { ...s, world: { ...s.world, treasury: 0 } };
    const before = s.world;
    s = advance(s, LEGISLATION.sanctionMonths + 0.01);
    expect(bill(s).stage).toBe("ENACTED");
    expect(bill(s).program!.status).toBe("UNFUNDED");
    expect(ofType(s, "bill.sanctioned")[0]!.payload).toMatchObject({ auto: true, funded: false });
    expect(s.world.reserved).toBe(before.reserved);
    s = advance(s, 13);
    expect(ofType(s, "bill.program_completed")).toHaveLength(0);
  });

  it("votação fecha uma única vez mesmo avançando muitos meses de uma vez", () => {
    let s = propose(start(), "PRESIDENT", passesBoth).state;
    s = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
    s = advance(s, 20);
    expect(ofType(s, "vote.closed")).toHaveLength(1);
  });
});

describe("sanção e veto", () => {
  const awaiting = () => throughSenate(throughChamber(start(), passesBoth));

  it("só a Presidência sanciona ou veta", () => {
    const s = awaiting();
    expect(code(run(s, who(s, "CHAMBER"), "bill.sanction", { billId: "bill-1" }))).toBe("FORBIDDEN");
    expect(code(run(s, who(s, "SENATE"), "bill.veto", { billId: "bill-1" }))).toBe("FORBIDDEN");
  });

  it("veto encerra o projeto e cancela a sanção automática", () => {
    let s = awaiting();
    const r = run(s, who(s, "PRESIDENT"), "bill.veto", { billId: "bill-1" });
    expect(r.result.accepted).toBe(true);
    s = advance(r.state, 3);
    expect(bill(s).stage).toBe("VETOED");
    expect(ofType(s, "bill.sanctioned")).toHaveLength(0);
    expect(ofType(s, "bill.vetoed")[0]!.visibility).toBe("PUBLIC");
  });

  it("sancionar sem verba é recusado com explicação; vetar continua possível", () => {
    let s = awaiting();
    s = { ...s, world: { ...s.world, treasury: 100 } };
    const r = run(s, who(s, "PRESIDENT"), "bill.sanction", { billId: "bill-1" });
    expect(code(r)).toBe("INSUFFICIENT_FUNDS");
    expect(r.result.error!.message).toContain("Verba insuficiente");
    expect(bill(r.state).stage).toBe("AWAITING_SANCTION");
    expect(run(r.state, who(s, "PRESIDENT"), "bill.veto", { billId: "bill-1" }).result.accepted).toBe(true);
  });
});

describe("emenda no Senado", () => {
  const inReview = () => throughChamber(start(), passesBoth);

  it("emenda altera termos, sobe a versão e devolve à Câmara com novo prazo", () => {
    const s = inReview();
    const r = run(s, who(s, "SENATE"), "bill.amend", { billId: "bill-1", changes: { investment: 10 }, justification: "Ampliar o programa." });
    expect(r.result.error).toBeUndefined();
    const b = bill(r.state);
    expect(b).toMatchObject({ stage: "CHAMBER_AGENDA", version: 2, returns: 1, investment: 1000 });
    expect(ofType(r.state, "bill.amended")[0]!.payload).toMatchObject({
      byOffice: "SENATE",
      before: { investment: passesBoth.investment * 100 },
      after: { investment: 1000 },
    });
  });

  it("só o Senado emenda, só na revisão, e a emenda precisa mudar algo", () => {
    const s = inReview();
    expect(code(run(s, who(s, "CHAMBER"), "bill.amend", { billId: "bill-1", changes: { investment: 5 } }))).toBe("FORBIDDEN");
    expect(code(run(s, who(s, "SENATE"), "bill.amend", { billId: "bill-1", changes: {} }))).toBe("INVALID_PAYLOAD");
    expect(code(run(s, who(s, "SENATE"), "bill.amend", { billId: "bill-1", changes: { durationMonths: 6 } }))).toBe("INVALID_PAYLOAD");
    const fresh = propose(start(), "PRESIDENT", passesBoth).state;
    expect(code(run(fresh, who(fresh, "SENATE"), "bill.amend", { billId: "bill-1", changes: { investment: 5 } }))).toBe("INVALID_TRANSITION");
  });

  it("depois de duas devoluções o Senado não emenda mais", () => {
    /** Câmara aprova três vezes (original e duas emendas); devolve o estado na revisão ou null. */
    const reviewAfterTwoReturns = (seed: number): MatchState | null => {
      let s = throughChamber(startAt(seed), PASS);
      for (const inv of [10, 5] as const) {
        if (bill(s).stage !== "SENATE_REVIEW") return null;
        const am = run(s, who(s, "SENATE"), "bill.amend", { billId: "bill-1", changes: { investment: inv } });
        expect(am.result.error).toBeUndefined();
        s = run(am.state, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
        s = advance(s, LEGISLATION.voteWindowMonths + 0.01);
      }
      return bill(s).stage === "SENATE_REVIEW" ? s : null;
    };
    const seed = seedWhere((x) => reviewAfterTwoReturns(x) !== null);
    const s = reviewAfterTwoReturns(seed)!;
    expect(bill(s).returns).toBe(LEGISLATION.maxReturns);
    const blocked = run(s, who(s, "SENATE"), "bill.amend", { billId: "bill-1", changes: { region: "NORTE" } });
    expect(code(blocked)).toBe("INVALID_TRANSITION");
    expect(blocked.result.error!.message).toContain("voltou à Câmara");
    // O Senado ainda pode votar como está.
    expect(run(s, who(s, "SENATE"), "bill.schedule", { billId: "bill-1" }).result.accepted).toBe(true);
  });

  it("projeto devolvido que a Câmara não repauta é arquivado", () => {
    let s = inReview();
    s = run(s, who(s, "SENATE"), "bill.amend", { billId: "bill-1", changes: { investment: 5 } }).state;
    s = advance(s, LEGISLATION.agendaDeadlineMonths + 0.01);
    expect(bill(s).stage).toBe("ARCHIVED");
  });
});

describe("idempotência e pausa", () => {
  it("repetir o mesmo commandId não protocola duas vezes", () => {
    const s = start();
    const env = { commandId: "same-cmd-0001", matchId: "m", type: "bill.propose", payload: { ...passesBoth, durationMonths: 6 } };
    const a = processCommand(s, who(s, "PRESIDENT"), env, defaultCommands);
    const b = processCommand(a.state, who(s, "PRESIDENT"), env, defaultCommands);
    expect(Object.keys(b.state.world.bills)).toHaveLength(1);
    expect(b.result).toEqual(a.result);
  });
});
