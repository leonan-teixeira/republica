import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, ECONOMY, GAME_MONTH_MS } from "@republica/config";
import { OFFICES, REGION_IDS } from "@republica/contracts";
import {
  applyAgents,
  defaultCommands,
  defaultScheduledHandlers,
  isVisibleTo,
  processCommand,
  projectSnapshot,
  startMatch,
  tick,
  type MatchState,
} from "../src";

const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;
const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
const startAt = (seed: number, config = DEFAULT_MATCH_CONFIG): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: ids, config }).state;
const ofType = (s: MatchState, t: string) => s.events.filter((e) => e.type === t);

/** Todos os jogadores em piloto automático (agentes), com o relógio andando. */
const autopilot = (s: MatchState): MatchState => ({ ...s, connectedHumans: [], agents: Object.fromEntries(ids.map((i) => [i, true])) });
const stepAuto = (s: MatchState, realMs: number): MatchState => applyAgents(tick(s, realMs, defaultScheduledHandlers), defaultCommands);

/** Regras que nunca podem ser quebradas, em qualquer instante. */
function invariants(s: MatchState): string[] {
  const w = s.world;
  const bad: string[] = [];
  if (w.treasury < 0) bad.push(`tesouro negativo: ${w.treasury}`);
  const reservedProjects = Object.values(w.projects).filter((p) => p.status === "ACTIVE").reduce((n, p) => n + p.reserved, 0);
  const reservedPrograms = Object.values(w.bills).reduce((n, b) => n + (b.program?.status === "ACTIVE" ? b.program.reserved : 0), 0);
  if (w.reserved !== reservedProjects + reservedPrograms) bad.push(`reserva ${w.reserved} != ${reservedProjects} + ${reservedPrograms}`);
  for (const v of [w.economicActivity, w.indicators.employment, w.indicators.costOfLiving, w.indicators.stability]) {
    if (v < 0 || v > 100) bad.push(`indicador fora de 0..100: ${v}`);
  }
  for (const r of REGION_IDS) if (w.regions[r].publicServices < 0 || w.regions[r].publicServices > 100) bad.push(`região ${r} fora de 0..100`);
  const holders = OFFICES.map((o) => w.offices[o].holder);
  const humans = holders.flatMap((h) => (h.kind === "HUMAN" ? [h.participantId] : []));
  if (new Set(humans).size !== humans.length) bad.push("humano em dois cargos");
  for (const o of OFFICES) {
    const slots = w.offices[o].busySlots;
    if (slots < 0 || slots > ECONOMY.workSlotsPerOffice) bad.push(`posições de ${o}: ${slots}`);
  }
  for (const id of ids) {
    const pending = Object.values(w.cards).filter((c) => c.recipientParticipantId === id && c.status === "PENDING").length;
    if (pending > ECONOMY.maxPendingCardsPerOffice) bad.push(`${id} com ${pending} cartas pendentes`);
  }
  const seq = s.events.map((e) => e.sequence);
  if (seq.some((n, i) => n !== i + 1)) bad.push("sequência de eventos com lacuna");
  if (new Set(s.events.map((e) => e.id)).size !== s.events.length) bad.push("evento duplicado");
  return bad;
}

describe("invariantes em partidas longas (piloto automático, 100 meses)", () => {
  for (const seed of [1, 2, 3, 4]) {
    it(`semente ${seed}: nada se gasta duas vezes e nenhuma regra quebra`, () => {
      let s = autopilot(startAt(seed));
      for (let i = 0; i < 100 * 4 && s.status === "ACTIVE"; i++) {
        s = stepAuto(s, 0.25 * MONTH_REAL_MS);
        // A sala decidida por agentes sempre continua; encerramento só por colapso.
        const bad = invariants(s);
        expect(bad, `mês ${(s.clock.gameTimeMs / GAME_MONTH_MS).toFixed(2)}`).toEqual([]);
      }
      expect(s.clock.gameTimeMs).toBeGreaterThan(50 * GAME_MONTH_MS); // passou por eleição e mandato novo
    });
  }

  it("mesma semente e mesma sequência dão exatamente a mesma partida", () => {
    const play = () => {
      let s = autopilot(startAt(5));
      for (let i = 0; i < 60 * 4; i++) s = stepAuto(s, 0.25 * MONTH_REAL_MS);
      return JSON.stringify({ events: s.events, rng: s.rng, world: s.world });
    };
    expect(play()).toBe(play());
  });
});

describe("pausa e prazos", () => {
  it("com o relógio pausado nada vence; ao retomar, vence na data certa", () => {
    let s = startAt(1);
    s = tick(s, 1.5 * MONTH_REAL_MS, defaultScheduledHandlers);
    const monthly = ofType(s, "economy.monthly").length;
    s = { ...s, clock: { ...s.clock, paused: true } };
    const frozen = tick(s, 20 * MONTH_REAL_MS, defaultScheduledHandlers);
    expect(frozen.clock.gameTimeMs).toBe(s.clock.gameTimeMs);
    expect(ofType(frozen, "economy.monthly")).toHaveLength(monthly);
    expect(frozen.events).toHaveLength(s.events.length);

    const resumed = tick({ ...frozen, clock: { ...frozen.clock, paused: false } }, 0.6 * MONTH_REAL_MS, defaultScheduledHandlers);
    expect(ofType(resumed, "economy.monthly").length).toBe(monthly + 1); // o mês 2 vence aos 2,0, não antes
  });

  it("voto recebido no instante exato do encerramento é recusado", () => {
    let s = startAt(1);
    const eco = (s.world.offices.PRESIDENT.holder as { participantId: string }).participantId;
    const chamber = (s.world.offices.CHAMBER.holder as { participantId: string }).participantId;
    const run = (st: MatchState, who: string, type: string, payload: unknown) =>
      processCommand(st, who, { commandId: `c-${Math.random().toString(16).slice(2)}-${type}`, matchId: "m", type, payload }, defaultCommands);
    s = run(s, eco, "bill.propose", { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 3 }).state;
    s = run(s, chamber, "bill.schedule", { billId: "bill-1" }).state;
    const closes = s.world.bills["bill-1"]!.vote!.closesAtMs;
    const exact: MatchState = { ...s, clock: { ...s.clock, gameTimeMs: closes } };
    const late = run(exact, chamber, "bill.support", { billId: "bill-1" });
    expect(late.result.accepted).toBe(false);
    expect(late.result.error!.code).toBe("DEADLINE_EXPIRED");
    const before: MatchState = { ...s, clock: { ...s.clock, gameTimeMs: closes - 1 } };
    expect(run(before, chamber, "bill.support", { billId: "bill-1" }).result.accepted).toBe(true);
  });
});

describe("informação privada", () => {
  it("em uma partida longa, nenhum jogador recebe evento que não é público nem dele, e nada reservado sai do servidor", () => {
    let s = autopilot(startAt(2));
    for (let i = 0; i < 60 * 4; i++) s = stepAuto(s, 0.25 * MONTH_REAL_MS);
    const kinds = new Set(s.events.map((e) => e.visibility));
    expect(kinds.has("PARTICIPANT")).toBe(true);
    for (const e of s.events) {
      if (e.visibility === "PUBLIC") expect(e.audienceIds).toEqual([]);
      if (e.visibility === "PARTICIPANT") expect(e.audienceIds.length).toBeGreaterThan(0);
    }
    for (const id of ids) {
      const snap = projectSnapshot(s, id);
      for (const e of snap.events) {
        expect(isVisibleTo(e, id)).toBe(true);
        expect(e.visibility).not.toBe("SERVER_ONLY");
        if (e.visibility !== "PUBLIC") expect(e.audienceIds).toContain(id);
      }
      const text = JSON.stringify(snap);
      expect(text).not.toContain("evidence.created");
      expect(text).not.toContain('"seed"');
    }
  });
});

describe("reinício", () => {
  it("salvar e recarregar no meio não duplica eventos nem execuções agendadas, e termina igual", () => {
    const base = autopilot(startAt(3));
    let straight = base;
    for (let i = 0; i < 50 * 4; i++) straight = stepAuto(straight, 0.25 * MONTH_REAL_MS);

    let half = base;
    for (let i = 0; i < 25 * 4; i++) half = stepAuto(half, 0.25 * MONTH_REAL_MS);
    let resumed = JSON.parse(JSON.stringify(half)) as MatchState; // gravado e recarregado
    for (let i = 0; i < 25 * 4; i++) resumed = stepAuto(resumed, 0.25 * MONTH_REAL_MS);

    expect(invariants(resumed)).toEqual([]);
    expect(JSON.stringify(resumed.events)).toBe(JSON.stringify(straight.events));
    const executed = resumed.scheduler.events.filter((e) => e.status === "EXECUTED").map((e) => e.id);
    expect(new Set(executed).size).toBe(executed.length);
  });

  it("repetir comandos já confirmados depois do reinício não muda nada", () => {
    let s = startAt(1);
    const pres = (s.world.offices.PRESIDENT.holder as { participantId: string }).participantId;
    const env = { commandId: "cmd-00000001", matchId: "m", type: "pause.vote", payload: { pause: true } };
    s = processCommand(s, pres, env, defaultCommands).state;
    const restored = JSON.parse(JSON.stringify(s)) as MatchState;
    const again = processCommand(restored, pres, env, defaultCommands);
    expect(again.state.events).toHaveLength(restored.events.length);
    expect(again.result).toEqual(restored.receipts[`${pres}:cmd-00000001`]!.result);
  });
});

describe("autorização de todos os comandos", () => {
  const payloads: Record<string, unknown> = {
    "card.respond": { cardId: "card-1", optionId: "build" },
    "project.cancel": { projectId: "project-1" },
    "bill.propose": { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 3 },
    "bill.schedule": { billId: "bill-1" },
    "bill.support": { billId: "bill-1" },
    "bill.amend": { billId: "bill-1", changes: { investment: 10 } },
    "bill.sanction": { billId: "bill-1" },
    "bill.veto": { billId: "bill-1" },
    "feed.publish": { template: "EXPLAIN", subjectType: "project", subjectId: "project-1" },
    "investigation.open": { caseId: "case-1" },
    "court.vote": { caseId: "case-1", vote: "CONDEMN" },
    "election.register": { office: "SENATE" },
    "campaign.act": { action: "MEDIA" },
    "continuation.vote": { end: true },
    "tax.set": { tax: "INCOME", level: 2 },
    "governor.tax": { level: 2 },
    "governor.invest": { credits: 1 },
    "minister.nominate": { ministry: "SAUDE", name: "Fulana de Tal" },
    "minister.appoint": { ministry: "SAUDE", nominationId: "TECH" },
    "minister.dismiss": { ministry: "SAUDE" },
  };

  it("quem não é jogador da partida não consegue executar nenhum comando", () => {
    const s = startAt(1);
    for (const [type, payload] of Object.entries(payloads)) {
      const r = processCommand(s, "intruso", { commandId: `cmd-${type}-0001`, matchId: "m", type, payload }, defaultCommands);
      expect(r.result.accepted, type).toBe(false);
      expect(r.state.events, type).toHaveLength(s.events.length);
    }
    expect(Object.keys(payloads).sort()).toEqual(Object.keys(defaultCommands).filter((k) => k !== "pause.vote").sort());
  });

  it("jogador sem o cargo certo é recusado nos comandos de cargo", () => {
    let s = startAt(1);
    const run = (who: string, type: string, payload: unknown) =>
      processCommand(s, who, { commandId: `cmd-${who}-${type}-9`, matchId: "m", type, payload }, defaultCommands);
    const holder = (o: (typeof OFFICES)[number]) => (s.world.offices[o].holder as { participantId: string }).participantId;
    s = processCommand(s, holder("PRESIDENT"), { commandId: "cmd-prop-0001", matchId: "m", type: "bill.propose", payload: payloads["bill.propose"] }, defaultCommands).state;
    expect(run(holder("COURT"), "bill.propose", payloads["bill.propose"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("SENATE"), "bill.schedule", payloads["bill.schedule"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("PRESIDENT"), "bill.schedule", payloads["bill.schedule"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("CHAMBER"), "bill.sanction", payloads["bill.sanction"]).result.accepted).toBe(false);
    expect(run(holder("CHAMBER"), "investigation.open", payloads["investigation.open"]).result.accepted).toBe(false);
    expect(run(holder("PRESIDENT"), "court.vote", payloads["court.vote"]).result.accepted).toBe(false);
    expect(run(holder("PRESIDENT"), "campaign.act", payloads["campaign.act"]).result.accepted).toBe(false);
    // Impostos: federal só a Presidência; estadual e caixa da região só o Governador.
    expect(run(holder("CHAMBER"), "tax.set", payloads["tax.set"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("PRESIDENT"), "governor.tax", payloads["governor.tax"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("SENATE"), "governor.invest", payloads["governor.invest"]).result.error!.code).toBe("FORBIDDEN");
    // Ministérios: só a Presidência nomeia e demite; sem partido não indica.
    expect(run(holder("CHAMBER"), "minister.appoint", payloads["minister.appoint"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("CHAMBER"), "minister.dismiss", payloads["minister.dismiss"]).result.error!.code).toBe("FORBIDDEN");
    expect(run(holder("CHAMBER"), "minister.nominate", payloads["minister.nominate"]).result.error!.code).toBe("FORBIDDEN");
  });
});
