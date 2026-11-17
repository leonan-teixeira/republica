import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, ECONOMY, type MatchConfig, INFLUENCE, INTEGRITY, LEGISLATION, POPULATION, toCents } from "@republica/config";
import { BLACKOUT_CARD_ID, HOSPITAL_CARD_ID } from "@republica/content";
import type { Office } from "@republica/contracts";
import { defaultCommands, defaultScheduledHandlers, deliverCards, gainInfluence, isVisibleTo, processCommand, startMatch, tick, type MatchState } from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const start = (seed = 1, config: MatchConfig = QUIET): MatchState => startMatch({ matchId: "m", seed, participantIds: ids, config }).state;
const advance = (s: MatchState, months: number): MatchState => tick(s, Math.round(months * MONTH_REAL_MS), defaultScheduledHandlers);
let counter = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++counter).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);
function who(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
const card = (s: MatchState, pid: string, def: string) => Object.values(s.world.cards).find((c) => c.recipientParticipantId === pid && c.definitionId === def)!;
const inf = (s: MatchState, pid: string) => s.world.characters[pid]!.influence;
/** Ganho passivo pago entre dois estados (meses pares fechados no intervalo). */
const passiveBetween = (before: MatchState, after: MatchState) =>
  after.events.filter((e) => e.sequence >= before.nextEventSequence && e.type === "economy.monthly" && (e.payload as { month: number }).month % INFLUENCE.passiveEveryMonths === 0).length *
  INFLUENCE.passiveGain;

describe("ganho passivo", () => {
  it("todos ganham +1 a cada 2 meses, e cada um só vê a própria influência", () => {
    const s0 = start();
    const s1 = advance(s0, 1);
    for (const id of ids) expect(inf(s1, id)).toBe(INTEGRITY.initialInfluence);
    const s2 = advance(s1, 1);
    for (const id of ids) expect(inf(s2, id)).toBe(INTEGRITY.initialInfluence + INFLUENCE.passiveGain);
    // Na largada cada um recebe a própria influência; depois, um aviso por ganho passivo.
    const atStart = s0.events.filter((e) => e.type === "resources.updated");
    expect(atStart).toHaveLength(ids.length);
    for (const e of atStart) expect(e.payload).toMatchObject({ influence: INTEGRITY.initialInfluence });
    const updates = s2.events.filter((e) => e.type === "resources.updated" && e.sequence >= s1.nextEventSequence);
    expect(updates).toHaveLength(ids.length);
    for (const e of updates) {
      expect(e.visibility).toBe("PARTICIPANT");
      expect(ids.filter((id) => isVisibleTo(e, id))).toEqual(e.audienceIds);
    }
  });

  it("um mandato inteiro parado não basta para o objetivo de influência", () => {
    const s = advance(start(), 47.9);
    const passive = INTEGRITY.initialInfluence + Math.floor(47 / INFLUENCE.passiveEveryMonths) * INFLUENCE.passiveGain;
    expect(inf(s, ids[0]!)).toBe(passive);
    expect(passive).toBeLessThan(70);
  });

  it("nunca passa de 100 nem fica negativo", () => {
    const s = start();
    const full = { ...s, world: { ...s.world, characters: { ...s.world.characters, p1: { ...s.world.characters.p1!, influence: 99 } } } };
    expect(inf(gainInfluence(full, "p1", 5).state, "p1")).toBe(100);
    expect(gainInfluence(gainInfluence(full, "p1", 5).state, "p1", 5).events).toHaveLength(0);
    expect(gainInfluence(s, "virtual:PRESIDENT", 5).state).toBe(s);
  });
});

describe("ganhos por entregar", () => {
  it("obra concluída: +2 para quem executou", () => {
    const s = start();
    const pid = who(s, "PRESIDENT");
    const built = run(s, pid, "card.respond", { cardId: card(s, pid, HOSPITAL_CARD_ID).id, optionId: "build" }).state;
    const before = advance(built, 7.9);
    const after = advance(before, 0.2);
    expect(Object.values(after.world.projects).some((p) => p.status === "COMPLETED")).toBe(true);
    expect(inf(after, pid) - inf(before, pid)).toBe(INFLUENCE.projectCompleted + passiveBetween(before, after));
  });

  it("resposta que encerra a crise: +2; fim natural da crise: nada", () => {
    const atCrisis = advance(start(), 2);
    const pid = who(atCrisis, "PRESIDENT");
    const responded = run(atCrisis, pid, "card.respond", { cardId: card(atCrisis, pid, BLACKOUT_CARD_ID).id, optionId: "generators" }).state;
    const done = advance(responded, 1.05);
    expect(Object.values(done.world.crises)[0]!.status).toBe("ENDED");
    expect(inf(done, pid) - inf(responded, pid)).toBe(INFLUENCE.crisisResolved + passiveBetween(responded, done));

    // Ninguém responde: a crise acaba sozinha e ninguém ganha além do passivo.
    const natural = advance(atCrisis, 12);
    expect(Object.values(natural.world.crises)[0]!.status).toBe("ENDED");
    for (const id of ids) expect(inf(natural, id) - inf(atCrisis, id)).toBe(passiveBetween(atCrisis, natural));
  });

  it("lei sancionada: +3 para o autor, na hora", () => {
    const passes = (seed: number) => {
      let s = start(seed);
      let r = run(s, who(s, "PRESIDENT"), "bill.propose", { sector: "HEALTH", region: "CENTRO_OESTE", investment: 5, durationMonths: 6 });
      r = run(r.state, who(r.state, "CHAMBER"), "bill.schedule", { billId: "bill-1" });
      s = advance(r.state, LEGISLATION.voteWindowMonths + 0.01);
      if (s.world.bills["bill-1"]!.stage !== "SENATE_REVIEW") return null;
      s = advance(run(s, who(s, "SENATE"), "bill.schedule", { billId: "bill-1" }).state, LEGISLATION.voteWindowMonths + 0.01);
      return (s.world.bills["bill-1"]!.stage as string) === "AWAITING_SANCTION" ? s : null;
    };
    let s: MatchState | null = null;
    for (let seed = 1; seed <= 300 && !s; seed++) s = passes(seed);
    expect(s).not.toBeNull();
    const author = who(s!, "PRESIDENT");
    const r = run(s!, who(s!, "PRESIDENT"), "bill.sanction", { billId: "bill-1" });
    expect(r.result.error).toBeUndefined();
    expect(inf(r.state, author) - inf(s!, author)).toBe(INFLUENCE.billSanctionedAuthor);
  });

  it("vencer a eleição: +5 para cada humano eleito, nada para quem perdeu", () => {
    // Semente em que ao menos um humano vence (senão o teste não provaria nada).
    // Metade chega bem avaliada (vence na maioria); a outra passou o mandato parada (perde).
    const boost = (s: MatchState): MatchState => ({
      ...s,
      world: {
        ...s.world,
        characters: Object.fromEntries(
          Object.entries(s.world.characters).map(([id, c]) =>
            ids.indexOf(id) < 3 ? [id, { ...c, trust: 70, approval: Object.fromEntries(Object.keys(c.approval).map((r) => [r, 70])) as typeof c.approval }] : [id, c],
          ),
        ),
      },
    });
    const at = (seed: number) => {
      const s0 = boost(advance(start(seed, DEFAULT_MATCH_CONFIG), 47.9));
      const s1 = advance(s0, 0.2);
      const closed = s1.events.find((e) => e.type === "election.closed");
      const winners = new Set(
        ((closed?.payload as { races: { winner: { kind: string; participantId?: string } }[] } | undefined)?.races ?? [])
          .filter((r) => r.winner.kind === "HUMAN")
          .map((r) => r.winner.participantId!),
      );
      return { s0, s1, winners };
    };
    let found = at(1);
    for (let seed = 2; seed <= 40 && found.winners.size === 0; seed++) found = at(seed);
    const { s0, s1, winners } = found;
    expect(winners.size).toBeGreaterThan(0);
    const passive = passiveBetween(s0, s1);
    for (const id of ids) {
      // Campanha, condenações e cartas não mexem em influência neste intervalo curto.
      const expected = passive + (winners.has(id) ? INFLUENCE.electionWon : 0);
      expect(inf(s1, id) - inf(s0, id)).toBe(expected);
    }
  });
});

describe("confiança por cartas", () => {
  const withTrust = (s: MatchState, pid: string, trust: number): MatchState => ({
    ...s,
    world: { ...s.world, characters: { ...s.world.characters, [pid]: { ...s.world.characters[pid]!, trust } } },
  });
  const publish = (trust: number) => {
    const s0 = start();
    const pid = who(s0, "COURT");
    const dealt = deliverCards(withTrust(s0, pid, trust), "oversight_transparency_request_v1", s0.clock.gameTimeMs, { onlyParticipantId: pid }).state;
    const c = card(dealt, pid, "oversight_transparency_request_v1");
    const r = run(dealt, pid, "card.respond", { cardId: c.id, optionId: "publish" });
    expect(r.result.error).toBeUndefined();
    return r.state.world.characters[pid]!.trust;
  };

  it("cartas sobem a confiança só até o teto; acima dele, não sobe nem cai", () => {
    expect(publish(50)).toBe(52);
    expect(publish(POPULATION.cardTrustCap - 1)).toBe(POPULATION.cardTrustCap);
    expect(publish(POPULATION.cardTrustCap)).toBe(POPULATION.cardTrustCap);
    expect(publish(85)).toBe(85);
  });
});

describe("economia", () => {
  it("receita: com atividade 50 o saldo mensal segue +2; cada +10 de atividade vale +1 crédito", () => {
    const income = (activity: number) => toCents(ECONOMY.incomeBaseCredits) + Math.round((activity * 100) / ECONOMY.incomeActivityDivisor);
    expect(income(50) - toCents(ECONOMY.baseMonthlyCostCredits)).toBe(toCents(2));
    expect(income(60) - income(50)).toBe(toCents(1));
    const s = start();
    const after = advance(s, 1.01);
    expect(after.world.treasury - s.world.treasury).toBe(toCents(2));
  });
});

