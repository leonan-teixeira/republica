import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, ELECTION, GAME_MONTH_MS } from "@republica/config";
import { HOSPITAL_CARD_ID } from "@republica/content";
import { OFFICES, PLAYABLE_OFFICES, REGION_IDS, type Office } from "@republica/contracts";
import {
  appendEvents,
  breakTie,
  candidateScore,
  createRng,
  defaultCommands,
  defaultScheduledHandlers,
  deliverCards,
  isVisibleTo,
  matchOffices,
  officeOf,
  processCommand,
  startMatch,
  tick,
  type MatchState,
} from "../src";

const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

const startAt = (seed: number, players = 6): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: ids(players), config: DEFAULT_MATCH_CONFIG }).state;
/** Avança até um instante absoluto, em meses de jogo. */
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
const humansOf = (s: MatchState) => Object.keys(s.world.characters).sort();

describe("calendário eleitoral", () => {
  it("governo até o mês 41, candidaturas até o fim do 43, campanha até o 48", () => {
    let s = startAt(1);
    s = to(s, 40.9);
    expect(s.world.election.phase).toBe("GOVERNMENT");
    expect(ofType(s, "election.opened")).toHaveLength(0);
    s = to(s, 41.01);
    expect(s.world.election.phase).toBe("CANDIDACY");
    expect(ofType(s, "election.opened")[0]!.payload).toMatchObject({ term: 1, candidacyClosesAtGameTimeMs: 43 * GAME_MONTH_MS });
    s = to(s, 42.9);
    expect(s.world.election.phase).toBe("CANDIDACY");
    s = to(s, 43.01);
    expect(s.world.election.phase).toBe("CAMPAIGN");
    expect(s.world.election.races).toHaveLength(PLAYABLE_OFFICES.length);
    s = to(s, 47.9);
    expect(ofType(s, "election.poll")).toHaveLength(4);
    expect(s.world.election.term).toBe(1);
    s = to(s, 48.01);
    expect(s.world.election.term).toBe(2);
    expect(s.world.election.phase).toBe("GOVERNMENT");
  });

  it("o governo continua funcionando durante a campanha", () => {
    let s = to(startAt(1), 44);
    const monthly = ofType(s, "economy.monthly").length;
    const r = run(s, who(s, "PRESIDENT"), "bill.propose", { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 3 });
    expect(r.result.error).toBeUndefined();
    s = to(r.state, 46.5);
    expect(ofType(s, "economy.monthly").length).toBeGreaterThan(monthly);
    expect(ofType(s, "population.updated").length).toBeGreaterThanOrEqual(46);
  });
});

describe("candidaturas", () => {
  it("só dentro do prazo; o humano escolhe um cargo e pode trocar até o fechamento", () => {
    let s = startAt(1);
    const p = humansOf(s)[0]!;
    expect(code(run(to(s, 30), p, "election.register", { office: "SENATE" }))).toBe("INVALID_TRANSITION");
    s = to(s, 41.5);
    s = run(s, p, "election.register", { office: "SENATE" }).state;
    s = run(s, p, "election.register", { office: "COURT" }).state;
    expect(s.world.election.candidacies[p]).toBe("COURT");
    expect(ofType(s, "candidacy.registered")).toHaveLength(2);
    expect(code(run(s, p, "election.register", { office: "NADA" }))).toBe("INVALID_PAYLOAD");
    s = to(s, 43.01);
    expect(s.world.election.races.find((r) => r.office === "COURT")!.candidates).toContainEqual({ kind: "HUMAN", participantId: p });
  });

  it("todo cargo tem candidato virtual, então o humano pode perder", () => {
    const s = to(startAt(1), 43.01);
    for (const race of s.world.election.races) {
      expect(race.candidates.some((c) => c.kind === "VIRTUAL")).toBe(true);
    }
  });

  it("quem não se inscreveu continua candidato ao cargo atual", () => {
    const s = to(startAt(1), 43.01);
    for (const id of humansOf(s)) expect(s.world.election.candidacies[id]).toBe(officeOf(s.world, id));
    expect((ofType(s, "election.candidacies_closed")[0]!.payload as any).autoRegistered).toHaveLength(6);
  });

  it("candidatura restrita impede a inscrição, e a pessoa não concorre, mas segue com função", () => {
    let s = startAt(1);
    const p = humansOf(s)[0]!;
    const c = s.world.characters[p]!;
    s = { ...s, world: { ...s.world, characters: { ...s.world.characters, [p]: { ...c, candidacyRestrictedUntilMs: 60 * GAME_MONTH_MS } } } };
    s = to(s, 41.5);
    const r = run(s, p, "election.register", { office: "SENATE" });
    expect(code(r)).toBe("FORBIDDEN");
    expect(r.result.error!.message).toContain("restrita");
    s = to(s, 43.01);
    expect(s.world.election.candidacies[p]).toBeUndefined();
    expect((ofType(s, "election.candidacies_closed")[0]!.payload as any).restricted).toEqual([p]);
    s = to(s, 48.01);
    expect(officeOf(s.world, p)).not.toBeNull();
  });
});

describe("campanha e pesquisas", () => {
  const campaignState = (seed = 1) => to(startAt(seed), 43.01);

  it("começa com 3 recursos; ato regional custa 1 e dá +12 só na região; mídia custa 2 e dá +5 em todas", () => {
    let s = campaignState();
    const p = humansOf(s)[0]!;
    expect(s.world.election.campaign[p]!.units).toBe(ELECTION.initialCampaignUnits);
    s = run(s, p, "campaign.act", { action: "RALLY", region: "SUL" }).state;
    expect(s.world.election.campaign[p]!.points.SUL).toBe(12);
    expect(s.world.election.campaign[p]!.points.NORTE).toBe(0);
    s = run(s, p, "campaign.act", { action: "MEDIA" }).state;
    expect(s.world.election.campaign[p]!.points).toMatchObject({ SUL: 17, NORTE: 5 });
    expect(s.world.election.campaign[p]!.units).toBe(0);
    const broke = run(s, p, "campaign.act", { action: "RALLY", region: "SUL" });
    expect(code(broke)).toBe("INSUFFICIENT_FUNDS");
    expect(broke.result.error!.message).toContain("insuficientes");
  });

  it("validações: precisa estar em campanha, concorrer, escolher região no ato e não na mídia", () => {
    const early = startAt(1);
    expect(code(run(early, humansOf(early)[0]!, "campaign.act", { action: "MEDIA" }))).toBe("INVALID_TRANSITION");
    const s = campaignState();
    const p = humansOf(s)[0]!;
    expect(code(run(s, p, "campaign.act", { action: "RALLY" }))).toBe("INVALID_PAYLOAD");
    expect(code(run(s, p, "campaign.act", { action: "MEDIA", region: "SUL" }))).toBe("INVALID_PAYLOAD");
    expect(code(run(s, "ninguem", "campaign.act", { action: "MEDIA" }))).toBe("FORBIDDEN");
  });

  it("campanha melhora a nota; recursos chegam todo mês; os recursos são privados, a ação é pública", () => {
    let s = campaignState();
    const p = humansOf(s)[0]!;
    const race = s.world.election.races.find((r) => r.office === s.world.election.candidacies[p])!;
    const cand = race.candidates.find((c) => c.kind === "HUMAN" && c.participantId === p)!;
    const before = candidateScore(s.world, race, cand, "SUL");
    const acted = run(s, p, "campaign.act", { action: "RALLY", region: "SUL" });
    s = acted.state;
    expect(candidateScore(s.world, race, cand, "SUL") - before).toBeCloseTo(ELECTION.weights.campaign * ELECTION.campaign.rallyPoints, 5);

    expect(ofType(s, "campaign.acted")[0]).toMatchObject({ visibility: "PUBLIC" });
    const units = ofType(s, "campaign.units").at(-1)!;
    expect(units.visibility).toBe("PARTICIPANT");
    for (const other of humansOf(s).filter((i) => i !== p)) expect(isVisibleTo(units, other)).toBe(false);

    s = to(s, 44.01);
    expect(s.world.election.campaign[p]!.units).toBe(ELECTION.initialCampaignUnits - 1 + ELECTION.monthlyCampaignUnits);
  });

  it("pesquisas têm margem de erro, não passam de estimativas e não expõem dados privados", () => {
    const s = to(campaignState(), 44.01);
    const poll = ofType(s, "election.poll")[0]!;
    expect(poll.visibility).toBe("PUBLIC");
    const p = poll.payload as any;
    expect(p.marginPoints).toBe(ELECTION.pollMarginPoints);
    expect(p.races).toHaveLength(PLAYABLE_OFFICES.length);
    for (const race of p.races) {
      const sum = race.estimates.reduce((a: number, e: any) => a + e.estimate, 0);
      expect(sum).toBeGreaterThan(99);
      expect(sum).toBeLessThan(101);
    }
    expect(JSON.stringify(poll)).not.toMatch(/influence|personalFunds|scheme|evidence|units/);
    expect(JSON.stringify(ofType(s, "feed.created").at(-1)!.payload)).toContain("não o resultado");
  });
});

describe("apuração", () => {
  const closed = (seed: number, players = 6) => to(startAt(seed, players), 48.01);

  it("1000 votos por cargo, 200 por região; vence quem tem mais votos", () => {
    const s = closed(1);
    const e = ofType(s, "election.closed")[0]!;
    expect(e.visibility).toBe("PUBLIC");
    const races = (e.payload as any).races as any[];
    expect(races).toHaveLength(PLAYABLE_OFFICES.length);
    for (const r of races) {
      const total = r.totals.reduce((a: number, t: any) => a + t.votes, 0);
      expect(total).toBe(REGION_IDS.length * ELECTION.votersPerRegion);
      for (const reg of REGION_IDS) expect(r.totals.reduce((a: number, t: any) => a + t.byRegion[reg], 0)).toBe(ELECTION.votersPerRegion);
      const top = Math.max(...r.totals.map((t: any) => t.votes));
      const winnerVotes = r.totals.find((t: any) => JSON.stringify(t.candidate) === JSON.stringify(r.winner)).votes;
      expect(winnerVotes).toBe(top);
    }
  });

  it("o candidato pode perder e pode ganhar (depende da nota e do sorteio)", () => {
    let wins = 0;
    let losses = 0;
    // Quem passou o mandato parado perde para o adversário médio; quem chega bem avaliado
    // (aqui, aprovação e confiança 65) ganha na maioria, mas nem sempre.
    const good = (s: MatchState): MatchState => ({
      ...s,
      world: {
        ...s.world,
        characters: Object.fromEntries(
          Object.entries(s.world.characters).map(([id, c]) => [id, { ...c, trust: 65, approval: Object.fromEntries(Object.keys(c.approval).map((r) => [r, 65])) as typeof c.approval }]),
        ),
      },
    });
    for (let seed = 1; seed <= 25; seed++) {
      const s = seed % 2 === 0 ? to(good(to(startAt(seed), 47.9)), 48.01) : closed(seed);
      for (const r of (ofType(s, "election.closed")[0]!.payload as any).races) {
        for (const t of r.totals) {
          if (t.candidate.kind !== "HUMAN") continue;
          if (JSON.stringify(t.candidate) === JSON.stringify(r.winner)) wins++;
          else losses++;
        }
      }
    }
    expect(wins).toBeGreaterThan(0);
    expect(losses).toBeGreaterThan(0);
  });

  it("campanha pesa: quem investe tudo em um ato regional ganha mais votos naquela região, em média", () => {
    let withCampaign = 0;
    let without = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const base = to(startAt(seed), 43.01);
      const p = humansOf(base)[0]!;
      let boosted = base;
      for (let i = 0; i < 3; i++) boosted = run(boosted, p, "campaign.act", { action: "RALLY", region: "SUL" }).state;
      const votesFor = (s: MatchState) => {
        const e = ofType(to(s, 48.01), "election.closed")[0]!.payload as any;
        const race = e.races.find((r: any) => r.totals.some((t: any) => t.candidate.participantId === p));
        return race.totals.find((t: any) => t.candidate.participantId === p).byRegion.SUL as number;
      };
      withCampaign += votesFor(boosted);
      without += votesFor(base);
    }
    expect(withCampaign).toBeGreaterThan(without);
  });

  it("desempate: confiança, depois entregas, depois sorteio com a semente", () => {
    const rng = createRng(9);
    const byTrust = breakTie(["a", "b"], (x) => (x === "a" ? 60 : 50), () => 50, rng);
    expect([byTrust.winner, byTrust.tieBreak, byTrust.rng]).toEqual(["a", "TRUST", rng]); // não gasta RNG
    const byDel = breakTie(["a", "b"], () => 50, (x) => (x === "b" ? 70 : 60), rng);
    expect([byDel.winner, byDel.tieBreak]).toEqual(["b", "DELIVERIES"]);
    const draw = breakTie(["a", "b"], () => 50, () => 50, rng);
    expect(draw.tieBreak).toBe("DRAW");
    expect(draw.rng.position).toBe(rng.position + 1);
    // Mesmo sorteio com a mesma semente e posição.
    expect(breakTie(["a", "b"], () => 50, () => 50, createRng(9)).winner).toBe(draw.winner);
    expect(breakTie(["a"], () => 1, () => 1, rng).tieBreak).toBeNull();
  });

  it("mesma semente e mesmo histórico dão o mesmo resultado, mesmo com reinício no meio", () => {
    const a = closed(5);
    const b = closed(5);
    const mid = JSON.parse(JSON.stringify(to(startAt(5), 45))) as MatchState; // salvo e recarregado
    const c = to(mid, 48.01);
    const brief = (s: MatchState) => JSON.stringify(ofType(s, "election.closed").map((e) => e.payload));
    expect(brief(a)).toBe(brief(b));
    expect(brief(c)).toBe(brief(a));
    expect(c.rng).toEqual(a.rng);
  });
});

describe("apuração única", () => {
  it("o evento de apuração não reaplica a sucessão se chegar duas vezes", () => {
    const base = to(startAt(1), 47.99);
    const handler = defaultScheduledHandlers["election.close"]!;
    const ev = { id: "x", dueAtGameTimeMs: 48 * GAME_MONTH_MS, priority: 9, insertionSequence: 999, type: "election.close", payload: null, status: "PENDING" as const };
    const first = handler(base, ev);
    expect(first.events.some((e) => e.type === "election.closed")).toBe(true);
    const second = handler(first.state, ev);
    expect(second.events).toHaveLength(0);
    expect(second.state.world.election.term).toBe(2);
    expect(second.state.world.termMonths).toBe(96);
  });
});

describe("matching para redistribuição", () => {
  it("ninguém recebe o cargo que disputou e as atribuições são distintas", () => {
    const humans = [
      { participantId: "a", exclude: "PRESIDENT" as Office },
      { participantId: "b", exclude: "SENATE" as Office },
      { participantId: "c", exclude: "COURT" as Office },
    ];
    const remaining: Office[] = ["PRESIDENT", "SENATE", "COURT", "ECONOMY"];
    for (let seed = 1; seed <= 40; seed++) {
      const r = matchOffices(humans, remaining, createRng(seed));
      expect(r.relaxed).toBe(false);
      expect(r.assignment.size).toBe(3);
      expect(new Set(r.assignment.values()).size).toBe(3);
      for (const h of humans) expect(r.assignment.get(h.participantId)).not.toBe(h.exclude);
    }
  });

  it("não é guloso: acha a única atribuição completa mesmo quando a ordem enganaria", () => {
    // a só aceita ECONOMY ou COURT; b só aceita COURT: o único completo é a=ECONOMY, b=COURT.
    const humans = [
      { participantId: "a", exclude: "SENATE" as Office },
      { participantId: "b", exclude: "ECONOMY" as Office },
    ];
    for (let seed = 1; seed <= 20; seed++) {
      const r = matchOffices(humans, ["ECONOMY", "COURT"], createRng(seed));
      expect(r.relaxed).toBe(false);
      expect(r.assignment.get("a")).toBe("ECONOMY");
      expect(r.assignment.get("b")).toBe("COURT");
    }
  });

  it("sem atribuição válida, relaxa a exclusão para ninguém ficar sem função", () => {
    const r = matchOffices([{ participantId: "a", exclude: "SENATE" }], ["SENATE"], createRng(1));
    expect(r.relaxed).toBe(true);
    expect(r.assignment.get("a")).toBe("SENATE");
  });

  it("sorteia entre as válidas com a semente: determinístico e variado", () => {
    const humans = [{ participantId: "a", exclude: "PRESIDENT" as Office }];
    const remaining: Office[] = ["CHAMBER", "SENATE", "COURT", "ECONOMY", "PUBLIC_SERVICES"];
    const pick = (seed: number) => matchOffices(humans, remaining, createRng(seed)).assignment.get("a");
    expect(pick(3)).toBe(pick(3));
    expect(new Set(Array.from({ length: 30 }, (_, i) => pick(i + 1))).size).toBeGreaterThan(1);
  });
});

describe("sucessão", () => {
  it("todos os humanos ficam com exatamente um cargo, e cada cargo com um ocupante, para 4, 5 e 6 jogadores", () => {
    for (const players of [4, 5, 6]) {
      for (let seed = 1; seed <= 12; seed++) {
        const s = to(startAt(seed, players), 48.01);
        const held = OFFICES.map((o) => s.world.offices[o].holder);
        const humanIds = held.flatMap((h) => (h.kind === "HUMAN" ? [h.participantId] : []));
        expect(new Set(humanIds).size).toBe(humanIds.length); // ninguém em dois cargos
        expect([...humanIds].sort()).toEqual(ids(players)); // todos têm função
      }
    }
  });

  it("vencedores humanos ficam no cargo disputado; derrotados trocam de cargo", () => {
    let sawDefeat = false;
    for (let seed = 1; seed <= 25; seed++) {
      const s = to(startAt(seed), 48.01);
      const before = to(startAt(seed), 47.99);
      const e = ofType(s, "election.closed")[0]!.payload as any;
      for (const r of e.races) {
        if (r.winner.kind === "HUMAN") expect(s.world.offices[r.office as Office].holder).toEqual({ kind: "HUMAN", participantId: r.winner.participantId });
      }
      for (const id of ids(6)) {
        const disputed = before.world.election.candidacies[id]!;
        const won = e.races.some((r: any) => r.winner.participantId === id);
        if (!won && !e.relaxedMatching) {
          sawDefeat = true;
          expect(officeOf(s.world, id)).not.toBe(disputed);
        }
      }
    }
    expect(sawDefeat).toBe(true);
  });

  it("começa o mandato 2: seis novas atribuições públicas, calendário seguinte e economia contínua", () => {
    const s = to(startAt(1), 49.5);
    expect(s.world.election).toMatchObject({ term: 2, phase: "GOVERNMENT" });
    expect(s.world.termMonths).toBe(96);
    expect(ofType(s, "term.started")[0]!.payload).toMatchObject({ term: 2 });
    const assigned = ofType(s, "office.assigned");
    expect(assigned.slice(-OFFICES.length).map((e) => (e.payload as any).office).sort()).toEqual([...OFFICES].sort());
    expect(ofType(s, "economy.monthly").map((e) => (e.payload as any).month).at(-1)).toBe(49);
    const later = to(s, 89.01);
    expect(later.world.election.phase).toBe("CANDIDACY"); // próxima eleição
  });

  it("o histórico do personagem e a confiança atravessam a sucessão", () => {
    const base = to(startAt(1), 47.5);
    const p = humansOf(base)[0]!;
    const marked = { ...base, world: { ...base.world, characters: { ...base.world.characters, [p]: { ...base.world.characters[p]!, promisesKept: 3, personalFunds: 777 } } } };
    const s = to(marked, 48.5);
    expect(s.world.characters[p]!.promisesKept).toBe(3);
    expect(s.world.characters[p]!.personalFunds).toBe(777);
    expect(s.world.characters[p]!.trust).toBeGreaterThan(0);
  });

  it("obras seguem o cargo: o novo ocupante assume e a obra conclui uma única vez", () => {
    // Procura semente em que o Presidente muda e há obra ativa dele.
    let found: { seed: number } | null = null;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      const s0 = startAt(seed);
      const pres = who(s0, "PRESIDENT");
      const card = Object.values(s0.world.cards).find((c) => c.recipientParticipantId === pres && c.definitionId === HOSPITAL_CARD_ID)!;
      let s = run(s0, pres, "card.respond", { cardId: card.id, optionId: "build" }).state;
      const projectId = Object.keys(s.world.projects)[0]!;
      // Obra longa: segura a posição de trabalho durante a eleição.
      s = { ...s, world: { ...s.world, projects: { ...s.world.projects, [projectId]: { ...s.world.projects[projectId]!, completesAtMs: 55 * GAME_MONTH_MS } } } };
      s = { ...s, scheduler: { ...s.scheduler, events: s.scheduler.events.map((e) => (e.type === "project.complete" ? { ...e, dueAtGameTimeMs: 55 * GAME_MONTH_MS } : e)) } };
      const after = to(s, 48.01);
      const holder = after.world.offices.PRESIDENT.holder;
      if (holder.kind === "HUMAN" && holder.participantId !== pres) {
        found = { seed };
        expect(after.world.projects[projectId]!.executorParticipantId).toBe(holder.participantId);
        expect(after.world.offices.PRESIDENT.busySlots).toBe(1); // a posição de trabalho fica com o cargo
        const done = to(after, 56);
        expect(done.world.projects[projectId]!.status).toBe("COMPLETED");
        expect(ofType(done, "project.completed")).toHaveLength(1);
        expect(done.world.offices.PRESIDENT.busySlots).toBe(0);
      }
    }
    expect(found).not.toBeNull();
  });

  it("investigações continuam na sucessão e decidem no prazo", () => {
    const base = to(startAt(1), 47);
    const p = who(base, "PRESIDENT");
    const record = { id: "case-1", schemeId: "scheme-1", targetParticipantId: p, targetOffice: "PRESIDENT" as Office, stage: "INVESTIGATION" as const, openedAtMs: base.clock.gameTimeMs, autoOpenEventId: null, closeEventId: null, evidence: 1, courtVote: null, decision: null };
    const scheme = { id: "scheme-1", participantId: p, cardId: "c", title: "t", advantage: 400, strength: 85, status: "INVESTIGATED" as const, caseId: "case-1", acceptedAtMs: 0 };
    const injected = { ...base, world: { ...base.world, counters: { ...base.world.counters, scheme: 1, case: 1 }, schemes: { "scheme-1": scheme }, cases: { "case-1": record } } } as MatchState;
    const withClose = { ...injected, scheduler: { ...injected.scheduler, nextSequence: injected.scheduler.nextSequence + 1, events: [...injected.scheduler.events, { id: "sched-case", dueAtGameTimeMs: 50 * GAME_MONTH_MS, priority: 7, insertionSequence: injected.scheduler.nextSequence, type: "case.close", payload: { caseId: "case-1" }, status: "PENDING" as const }] } };
    const s = to(withClose, 51);
    expect(s.world.election.term).toBe(2);
    expect(s.world.cases["case-1"]!.decision).toBe("GUILTY");
    expect(ofType(s, "investigation.concluded")).toHaveLength(1);
  });

  it("carta pendente de um cargo que mudou de mãos passa ao novo ocupante", () => {
    let found = false;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      let s = to(startAt(seed), 47);
      const old = who(s, "PRESIDENT");
      const d = deliverCards(s, HOSPITAL_CARD_ID, s.clock.gameTimeMs, { onlyParticipantId: old });
      s = appendEvents(d.state, d.events);
      const pending = Object.values(s.world.cards).filter((c) => c.recipientParticipantId === old && c.status === "PENDING" && c.recipientOffice === "PRESIDENT").at(-1)!;
      const after = to(s, 48.01);
      const holder = after.world.offices.PRESIDENT.holder;
      if (holder.kind === "HUMAN" && holder.participantId !== old) {
        found = true;
        expect(after.world.cards[pending.id]!.status).toBe("VOID");
        const voided = ofType(after, "card.voided").find((e) => (e.payload as any).cardId === pending.id)!;
        expect(voided.audienceIds).toEqual([old]);
        const moved = Object.values(after.world.cards).find((c) => c.recipientParticipantId === holder.participantId && c.status === "PENDING" && c.definitionId === HOSPITAL_CARD_ID && c.id !== pending.id)!;
        expect(moved).toBeDefined();
        expect(ofType(after, "card.delivered").some((e) => e.audienceIds[0] === holder.participantId && (e.payload as any).cardId === moved.id)).toBe(true);
        // O prazo original continua valendo para o novo ocupante.
        expect(to(after, 50.5).world.cards[moved.id]!.status).toBe("EXPIRED");
      }
    }
    expect(found).toBe(true);
  });
});
