import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, INFLUENCE, INTEGRITY } from "@republica/config";
import { SCHEME_CARD_IDS } from "@republica/content";
import type { Office } from "@republica/contracts";
import {
  appendEvents,
  defaultCommands,
  defaultScheduledHandlers,
  deliverCards,
  discoveryRisk,
  isVisibleTo,
  processCommand,
  projectSnapshot,
  scheduleAt,
  startMatch,
  tick,
  type CaseRecord,
  type MatchState,
  type Scheme,
} from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
/** Sem cartas e crises recorrentes: isola o que cada teste quer provar. */
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;

const startAt = (seed: number): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: ids, config: QUIET }).state;
const advance = (s: MatchState, months: number): MatchState => tick(s, Math.round(months * MONTH_REAL_MS), defaultScheduledHandlers);
/** Sem sorteios de descoberta: isola a decisão do colegiado. */
const noAudit = { ...defaultScheduledHandlers, "integrity.audit": (s: MatchState) => ({ state: s, events: [] }) };
const advanceQuiet = (s: MatchState, months: number): MatchState => tick(s, Math.round(months * MONTH_REAL_MS), noAudit);

let counter = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++counter).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);

function who(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);
const code = (r: { result: { error?: { code: string } | undefined } }) => r.result.error?.code;
const kickback = SCHEME_CARD_IDS[0];

/** Entrega a proposta reservada de contrato ao cargo e devolve o id da carta. */
function offer(s: MatchState, office: Office, defId: string = kickback) {
  const pid = who(s, office);
  const d = deliverCards(s, defId, s.clock.gameTimeMs, { onlyParticipantId: pid });
  const state = appendEvents(d.state, d.events);
  const card = Object.values(state.world.cards).filter((c) => c.recipientParticipantId === pid && c.definitionId === defId).at(-1)!;
  return { state, pid, cardId: card.id };
}
const respond = (s: MatchState, pid: string, cardId: string, optionId: string) => run(s, pid, "card.respond", { cardId, optionId });

/** Estado com um caso em investigação, injetado direto, para testar a decisão do colegiado. */
function withOpenCase(base: MatchState, office: Office, strength: number, evidence = 1) {
  const pid = who(base, office);
  const now = base.clock.gameTimeMs;
  const scheme: Scheme = { id: "scheme-1", participantId: pid, cardId: "c", title: "Oferta reservada: contrato sem concorrência", advantage: 400, strength, status: "INVESTIGATED", caseId: "case-1", acceptedAtMs: 0 };
  const [closeId, withClose] = scheduleAt(base, now + 3 * GAME_MONTH_MS, "case.close", { caseId: "case-1" }, 7);
  const record: CaseRecord = { id: "case-1", schemeId: "scheme-1", targetParticipantId: pid, targetOffice: office, stage: "INVESTIGATION", openedAtMs: now, autoOpenEventId: null, closeEventId: closeId, evidence, courtVote: null, decision: null };
  const w = withClose.world;
  const c = w.characters[pid]!;
  return {
    pid,
    state: {
      ...withClose,
      world: {
        ...w,
        counters: { ...w.counters, scheme: 1, case: 1 },
        schemes: { "scheme-1": scheme },
        cases: { "case-1": record },
        characters: { ...w.characters, [pid]: { ...c, personalFunds: 400, influence: 33 } },
      },
    } as MatchState,
  };
}

describe("proposta clandestina", () => {
  it("chega ao mês 3 a um único humano elegível, em privado, e se repete a cada 5 meses", () => {
    const s = advance(startAt(1), 3.01);
    const offers = ofType(s, "card.delivered").filter((e) => (e.payload as any).category === "SCHEME");
    expect(offers).toHaveLength(1);
    const e = offers[0]!;
    expect(e.visibility).toBe("PARTICIPANT");
    expect(e.audienceIds).toHaveLength(1);
    const owner = e.audienceIds[0]!;
    for (const id of ids) expect(isVisibleTo(e, id)).toBe(id === owner);
    expect((e.payload as any).scheme).toMatchObject({ riskLabel: expect.any(String), conduct: expect.any(String) });

    const later = advance(s, 5);
    expect(ofType(later, "card.delivered").filter((x) => (x.payload as any).category === "SCHEME")).toHaveLength(2);
  });

  it("aceitar cria esquema privado, evidência só no servidor e ganho pessoal", () => {
    const o = offer(startAt(1), "PRESIDENT");
    const r = respond(o.state, o.pid, o.cardId, "accept");
    expect(r.result.error).toBeUndefined();
    const s = r.state;
    const me = s.world.characters[o.pid]!;
    expect(me.personalFunds).toBe(400);
    expect(me.influence).toBe(32); // 30 + influenceGain 2
    expect(Object.values(s.world.schemes)).toHaveLength(1);
    expect(Object.values(s.world.schemes)[0]).toMatchObject({ status: "HIDDEN", strength: 45, participantId: o.pid });

    const accepted = ofType(s, "scheme.accepted")[0]!;
    expect(accepted.visibility).toBe("PARTICIPANT");
    const evidence = ofType(s, "evidence.created")[0]!;
    expect(evidence.visibility).toBe("SERVER_ONLY");
    for (const id of ids) expect(isVisibleTo(evidence, id)).toBe(false);

    // Ninguém além do dono vê qualquer rastro, nem no snapshot.
    const other = ids.find((i) => i !== o.pid)!;
    const seen = projectSnapshot(s, other).events;
    const text = JSON.stringify(seen);
    for (const needle of ["scheme.accepted", "evidence.created", "scheme-1", "kickback"]) {
      expect(text).not.toContain(needle);
    }
    // Recursos: o outro só recebe os próprios, nunca os do dono do esquema.
    for (const e of seen.filter((x) => x.type === "resources.updated")) expect(e.audienceIds).toEqual([other]);
    const mine = JSON.stringify(projectSnapshot(s, o.pid).events);
    expect(mine).toContain("scheme.accepted");
    expect(mine).not.toContain("evidence.created");
  });

  it("recusar ou deixar expirar não cria nada", () => {
    const o = offer(startAt(1), "PRESIDENT");
    const refused = respond(o.state, o.pid, o.cardId, "refuse").state;
    expect(Object.values(refused.world.schemes)).toHaveLength(0);
    expect(refused.world.characters[o.pid]!.personalFunds).toBe(0);

    const expired = advance(o.state, 2.01);
    expect(Object.values(expired.world.schemes)).toHaveLength(0);
    expect(expired.world.cards[o.cardId]!.status).toBe("EXPIRED");
  });

  it("denunciar rende confiança e influência e gera aviso anônimo", () => {
    const o = offer(startAt(1), "PRESIDENT");
    const s = respond(o.state, o.pid, o.cardId, "report").state;
    const me = s.world.characters[o.pid]!;
    expect(me.trust).toBe(50 + INTEGRITY.reportTrustGain);
    expect(me.influence).toBe(30 + INTEGRITY.reportInfluenceGain);
    expect(Object.values(s.world.schemes)).toHaveLength(0);
    const text = JSON.stringify(ofType(s, "feed.created").at(-1)!.payload);
    expect(text).toContain("denúncia");
    expect(text).not.toMatch(/Ministro|Presidente/); // não revela quem recebeu a oferta
  });

  it("só o destinatário responde à carta", () => {
    const o = offer(startAt(1), "PRESIDENT");
    expect(code(respond(o.state, who(o.state, "CHAMBER"), o.cardId, "accept"))).toBe("FORBIDDEN");
  });
});

describe("descoberta com sorteio persistido", () => {
  const accepted = (seed: number) => {
    const o = offer(startAt(seed), "PRESIDENT");
    return { ...o, state: respond(o.state, o.pid, o.cardId, "accept").state };
  };

  it("risco: 5% base, +15 com investigação, +5 por outro esquema, teto de 80", () => {
    const { state, pid } = accepted(1);
    const s1 = Object.values(state.world.schemes)[0]!;
    expect(discoveryRisk(state.world, s1)).toBe(5);

    const plus = (n: number): MatchState => {
      const extra = Object.fromEntries(Array.from({ length: n }, (_, i) => [`scheme-x${i}`, { ...s1, id: `scheme-x${i}` }]));
      return { ...state, world: { ...state.world, schemes: { ...state.world.schemes, ...extra } } };
    };
    expect(discoveryRisk(plus(2).world, s1)).toBe(15);
    expect(discoveryRisk(plus(30).world, s1)).toBe(80);

    const investigated = {
      ...state,
      world: { ...state.world, cases: { "case-1": { id: "case-1", schemeId: s1.id, targetParticipantId: pid, targetOffice: "PRESIDENT", stage: "INVESTIGATION" } as CaseRecord } },
    } as MatchState;
    expect(discoveryRisk(investigated.world, s1)).toBe(20);
  });

  it("a suspeita aparece publicamente sem culpa, valor ou conduta", () => {
    let found: MatchState | null = null;
    for (let seed = 1; seed < 80 && !found; seed++) {
      const s = advance(accepted(seed).state, 40);
      if (ofType(s, "suspicion.raised").length > 0) found = s;
    }
    expect(found).not.toBeNull();
    const s = found!;
    const e = ofType(s, "suspicion.raised")[0]!;
    expect(e.visibility).toBe("PUBLIC");
    expect(e.payload).toMatchObject({ caseId: "case-1", targetOffice: "PRESIDENT" });
    // Tudo o que foi publicado antes de uma eventual decisão.
    const decidedAt = ofType(s, "investigation.concluded")[0]?.sequence ?? Infinity;
    const publicText = JSON.stringify(s.events.filter((x) => x.sequence < decidedAt && x.visibility === "PUBLIC" && ["suspicion.raised", "investigation.opened", "evidence.revealed", "feed.created"].includes(x.type)));
    expect(publicText).toContain("apenas suspeita");
    for (const forbidden of ["condenado", "condenou", "culpa", '"advantage"', "contrato sem concorrência", "evidence.created"]) expect(publicText).not.toContain(forbidden);
  });

  it("reiniciar o servidor no meio não muda um sorteio já ocorrido", () => {
    const base = accepted(3).state;
    const straight = advance(base, 30);
    const half = advance(base, 12);
    const restored = JSON.parse(JSON.stringify(half)) as MatchState; // salvo e recarregado
    const resumed = advance(restored, 18);
    const brief = (st: MatchState) => JSON.stringify(st.events.filter((e) => ["suspicion.raised", "evidence.revealed", "investigation.opened", "investigation.concluded"].includes(e.type)));
    expect(brief(resumed)).toBe(brief(straight));
    expect(resumed.rng).toEqual(straight.rng);
  });
});

describe("investigação", () => {
  /** Estado com um caso em suspeita, injetado. */
  function withSuspicion(base: MatchState, office: Office) {
    const pid = who(base, office);
    const now = base.clock.gameTimeMs;
    const [autoId, withAuto] = scheduleAt(base, now + GAME_MONTH_MS, "case.auto_open", { caseId: "case-1" }, 7);
    const scheme: Scheme = { id: "scheme-1", participantId: pid, cardId: "c", title: "t", advantage: 400, strength: 45, status: "SUSPECTED", caseId: "case-1", acceptedAtMs: 0 };
    const record: CaseRecord = { id: "case-1", schemeId: "scheme-1", targetParticipantId: pid, targetOffice: office, stage: "SUSPICION", openedAtMs: now, autoOpenEventId: autoId, closeEventId: null, evidence: 0, courtVote: null, decision: null };
    return { pid, state: { ...withAuto, world: { ...withAuto.world, counters: { ...withAuto.world.counters, scheme: 1, case: 1 }, schemes: { "scheme-1": scheme }, cases: { "case-1": record } } } as MatchState };
  }

  it("a presidência do STF abre a investigação; ela fica pública e agenda a decisão", () => {
    const { state } = withSuspicion(startAt(1), "PRESIDENT");
    const r = run(state, who(state, "COURT"), "investigation.open", { caseId: "case-1" });
    expect(r.result.error).toBeUndefined();
    expect(r.state.world.cases["case-1"]!.stage).toBe("INVESTIGATION");
    expect(r.state.world.schemes["scheme-1"]!.status).toBe("INVESTIGATED");
    expect(ofType(r.state, "investigation.opened")[0]).toMatchObject({ visibility: "PUBLIC", payload: { exOfficio: false } });
    // A abertura manual cancela a de ofício: abre uma única vez.
    const later = advance(r.state, 1.5);
    expect(ofType(later, "investigation.opened")).toHaveLength(1);
  });

  it("sem ação do STF, a suspeita vira investigação de ofício em 1 mês", () => {
    const { state } = withSuspicion(startAt(1), "PRESIDENT");
    const s = advance(state, 1.01);
    expect(s.world.cases["case-1"]!.stage).toBe("INVESTIGATION");
    expect(ofType(s, "investigation.opened")[0]!.payload).toMatchObject({ exOfficio: true, byParticipantId: null });
  });

  it("só o STF abre; impedido se o caso é dele; só na fase de suspeita", () => {
    const { state } = withSuspicion(startAt(1), "PRESIDENT");
    expect(code(run(state, who(state, "CHAMBER"), "investigation.open", { caseId: "case-1" }))).toBe("FORBIDDEN");
    expect(code(run(state, who(state, "COURT"), "investigation.open", { caseId: "nada" }))).toBe("INVALID_PAYLOAD");
    const own = withSuspicion(startAt(1), "COURT");
    const blocked = run(own.state, own.pid, "investigation.open", { caseId: "case-1" });
    expect(code(blocked)).toBe("FORBIDDEN");
    expect(blocked.result.error!.message).toContain("impedido");
    const opened = run(state, who(state, "COURT"), "investigation.open", { caseId: "case-1" }).state;
    expect(code(run(opened, who(opened, "COURT"), "investigation.open", { caseId: "case-1" }))).toBe("INVALID_TRANSITION");
  });
});

describe("colegiado e consequências", () => {
  const decide = (strength: number, vote?: "CONDEMN" | "ACQUIT") => {
    const { state, pid } = withOpenCase(startAt(2), "PRESIDENT", strength);
    let s = state;
    if (vote) {
      const r = run(s, who(s, "COURT"), "court.vote", { caseId: "case-1", vote });
      expect(r.result.error).toBeUndefined();
      s = r.state;
    }
    return { s: advanceQuiet(s, 3.01), pid };
  };

  it("evidência fraca: absolvição, e a suspeita é desfeita (+3 de confiança)", () => {
    const { s, pid } = decide(45);
    expect(s.world.cases["case-1"]!.decision).toBe("ACQUITTED");
    expect(s.world.characters[pid]!.trust).toBe(50 + INTEGRITY.acquittalTrustGain);
    expect(ofType(s, "scheme.exposed")).toHaveLength(0);
    const text = JSON.stringify(ofType(s, "feed.created").at(-1)!.payload);
    expect(text).toContain("absolveu");
  });

  it("evidência média: o voto do jogador do STF é o que decide, e ele só escolhe entre as opções", () => {
    expect(decide(65).s.world.cases["case-1"]!.decision).toBe("ACQUITTED"); // sem voto: 2 de 5
    expect(decide(65, "ACQUIT").s.world.cases["case-1"]!.decision).toBe("ACQUITTED");
    expect(decide(65, "CONDEMN").s.world.cases["case-1"]!.decision).toBe("GUILTY"); // 3 de 5
    const { state } = withOpenCase(startAt(2), "PRESIDENT", 65);
    expect(code(run(state, who(state, "COURT"), "court.vote", { caseId: "case-1", vote: "TALVEZ" }))).toBe("INVALID_PAYLOAD");
  });

  it("evidência forte condena mesmo com voto contrário do jogador", () => {
    expect(decide(85, "ACQUIT").s.world.cases["case-1"]!.decision).toBe("GUILTY"); // 4 virtuais
  });

  it("condenação: perda de confiança e influência, multa, restrição, esquema exposto, e o jogador continua", () => {
    const { s, pid } = decide(85);
    const me = s.world.characters[pid]!;
    expect(me.trust).toBe(50 - INTEGRITY.guiltyTrustLoss);
    // Ganho passivo dos meses decorridos até a decisão entra na conta.
    const passive = ofType(s, "economy.monthly").filter((e) => (e.payload as { month: number }).month % INFLUENCE.passiveEveryMonths === 0).length * INFLUENCE.passiveGain;
    expect(me.influence).toBe(33 + passive - INTEGRITY.guiltyInfluenceLoss); // 33 injetado em withOpenCase
    expect(me.personalFunds).toBe(200); // multa de 50% de 400
    expect(me.candidacyRestrictedUntilMs).toBe(s.clock.gameTimeMs - 0.01 * MONTH_REAL_MS * s.clock.speedMultiplier + INTEGRITY.restrictionMonths * GAME_MONTH_MS);
    expect(s.world.indicators.stability).toBe(70 - INTEGRITY.guiltyStabilityLoss);

    const concluded = ofType(s, "investigation.concluded")[0]!;
    expect(concluded.visibility).toBe("PUBLIC");
    expect(concluded.payload).toMatchObject({ decision: "GUILTY", consequences: { fine: 200 } });
    expect((concluded.payload as any).votes).toHaveLength(5);
    // Só agora o esquema é público.
    expect(ofType(s, "scheme.exposed")[0]).toMatchObject({ visibility: "PUBLIC", payload: { advantage: 400 } });

    // Participação continua: cargo mantido e ações liberadas.
    expect(s.world.offices.PRESIDENT.holder).toEqual({ kind: "HUMAN", participantId: pid });
    const after = run(s, pid, "bill.propose", { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 3 });
    expect(after.result.error).toBeUndefined();
  });

  it("o voto do STF fica reservado até a decisão e vale uma vez", () => {
    const { state } = withOpenCase(startAt(2), "PRESIDENT", 65);
    const court = who(state, "COURT");
    const r = run(state, court, "court.vote", { caseId: "case-1", vote: "CONDEMN" });
    const rec = ofType(r.state, "court.vote_recorded")[0]!;
    expect(rec.visibility).toBe("PARTICIPANT");
    for (const id of ids.filter((i) => i !== court)) expect(isVisibleTo(rec, id)).toBe(false);
    expect(code(run(r.state, court, "court.vote", { caseId: "case-1", vote: "ACQUIT" }))).toBe("ALREADY_PROCESSED");
    expect(code(run(state, who(state, "CHAMBER"), "court.vote", { caseId: "case-1", vote: "CONDEMN" }))).toBe("FORBIDDEN");
  });

  it("impedido: quem preside o STF não vota no próprio caso", () => {
    const { state, pid } = withOpenCase(startAt(2), "COURT", 65);
    expect(code(run(state, pid, "court.vote", { caseId: "case-1", vote: "ACQUIT" }))).toBe("FORBIDDEN");
  });

  it("a decisão acontece uma única vez", () => {
    const { s } = decide(85);
    const again = advanceQuiet(s, 6);
    expect(ofType(again, "investigation.concluded")).toHaveLength(1);
    expect(again.world.characters[who(s, "PRESIDENT")]!.trust).toBe(35);
  });
});

describe("bordas do colegiado e da auditoria", () => {
  const closeEvent = { id: "x", dueAtGameTimeMs: 0, priority: 7, insertionSequence: 99, type: "case.close", payload: { caseId: "case-1" }, status: "PENDING" as const };

  it("condena com 4 votos virtuais quando a evidência atinge o último limiar", () => {
    const { state } = withOpenCase(startAt(2), "PRESIDENT", 85);
    const s = advanceQuiet(state, 3.01);
    const votes = (ofType(s, "investigation.concluded")[0]!.payload as any).votes as { member: string; vote: string }[];
    expect(votes.filter((v) => v.member.startsWith("Membro virtual") && v.vote === "CONDEMN")).toHaveLength(4);
    expect(votes.find((v) => v.member === "Presidência do STF")!.vote).toBe("ABSENT");
  });

  it("o evento de decisão não reaplica consequências se chegar duas vezes", () => {
    const { state, pid } = withOpenCase(startAt(2), "PRESIDENT", 85);
    const handler = defaultScheduledHandlers["case.close"]!;
    const first = handler(state, closeEvent);
    expect(first.events.some((e) => e.type === "investigation.concluded")).toBe(true);
    const second = handler(first.state, closeEvent);
    expect(second.events).toHaveLength(0);
    expect(second.state.world.characters[pid]!.trust).toBe(first.state.world.characters[pid]!.trust);
  });

  it("esquema oculto não é sorteado enquanto o personagem tem caso em andamento", () => {
    const { state, pid } = withOpenCase(startAt(2), "PRESIDENT", 45);
    const hidden: Scheme = { id: "scheme-2", participantId: pid, cardId: "c", title: "t", advantage: 300, strength: 45, status: "HIDDEN", caseId: null, acceptedAtMs: 0 };
    const withHidden = { ...state, world: { ...state.world, counters: { ...state.world.counters, scheme: 2 }, schemes: { ...state.world.schemes, "scheme-2": hidden } } } as MatchState;
    const audit = defaultScheduledHandlers["integrity.audit"]!;
    const ev = { ...closeEvent, type: "integrity.audit", payload: null };
    for (let seed = 1; seed <= 300; seed++) {
      const out = audit({ ...withHidden, rng: { seed, position: 0 } }, ev);
      expect(Object.keys(out.state.world.cases)).toEqual(["case-1"]);
      expect(out.state.world.schemes["scheme-2"]!.status).toBe("HIDDEN");
    }
  });
});
