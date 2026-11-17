import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS } from "@republica/config";
import { applyAgents, defaultCommands, defaultScheduledHandlers, processCommand, setConnected, startMatch, tick, type MatchState } from "../src";

const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const ids = ["p1", "p2", "p3", "p4"];
const bots = ["p2", "p3", "p4"];
const start = (botIds: string[] = bots): MatchState =>
  startMatch({ matchId: "m", seed: 7, participantIds: ids, config: QUIET, botIds }).state;
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);

describe("bots do lobby", () => {
  it("começam com o agente virtual, em público e marcados como bot", () => {
    const s = start();
    expect(s.agents).toEqual({ p2: true, p3: true, p4: true });
    expect(s.bots).toEqual({ p2: true, p3: true, p4: true });
    const took = ofType(s, "agent.took_over");
    expect(took.map((e) => (e.payload as { participantId: string }).participantId)).toEqual(bots);
    for (const e of took) expect(e).toMatchObject({ visibility: "PUBLIC", payload: { bot: true } });
    expect(took.every((e) => (e.payload as { office: unknown }).office !== null)).toBe(true);
  });

  it("sem bots, nada muda (partida igual à de antes)", () => {
    const a = startMatch({ matchId: "m", seed: 7, participantIds: ids, config: QUIET }).state;
    const b = start([]);
    expect(b).toEqual(a);
    expect(a.bots).toBeUndefined();
  });

  it("ignora botIds que não são participantes", () => {
    const s = start(["p2", "intruso"]);
    expect(s.agents).toEqual({ p2: true });
  });

  it("bot nunca devolve o cargo, nem se 'conectar'", () => {
    const s = setConnected(start(), "p2", true);
    expect(s.agents.p2).toBe(true);
    expect(ofType(s, "agent.released")).toHaveLength(0);
  });

  it("a partida não pausa com só um humano conectado e os bots seguem agindo", () => {
    let s: MatchState = { ...start(), connectedHumans: ["p1"] };
    for (let i = 0; i < 10; i++) s = tick(s, GAME_MONTH_MS / s.clock.speedMultiplier / 4, defaultScheduledHandlers);
    expect(s.clock.paused).toBe(false);
    expect(s.clock.gameTimeMs).toBeGreaterThan(2 * GAME_MONTH_MS);
  });

  it("numa partida normal de um ano, os bots decidem cartas sozinhos e só eles agem", () => {
    let s: MatchState = {
      ...startMatch({ matchId: "m", seed: 3, participantIds: ids, config: DEFAULT_MATCH_CONFIG, botIds: bots }).state,
      connectedHumans: ["p1"],
    };
    const realMonth = GAME_MONTH_MS / s.clock.speedMultiplier;
    for (let i = 0; i < 12 * 4; i++) s = applyAgents(tick(s, realMonth / 4, defaultScheduledHandlers), defaultCommands);
    expect(s.agentSeq).toBeGreaterThan(0);
    const actors = new Set(Object.keys(s.receipts).filter((k) => k.includes(":agent-")).map((k) => k.split(":")[0]));
    expect(actors.size).toBeGreaterThan(0);
    for (const a of actors) expect(bots).toContain(a);
  });

  const runYear = (s0: MatchState): MatchState => {
    let s: MatchState = { ...s0, connectedHumans: ["p1"] };
    const realMonth = GAME_MONTH_MS / s.clock.speedMultiplier;
    for (let i = 0; i < 12 * 4; i++) s = applyAgents(tick(s, realMonth / 4, defaultScheduledHandlers), defaultCommands);
    return s;
  };

  it("bots protocolam projetos, escalonados, e as leis tramitam pela Câmara e pelo Senado", () => {
    const s = runYear(start());
    const proposed = ofType(s, "bill.proposed").map((e) => e.payload as { authorParticipantId: string; investment: number });
    expect(proposed.length).toBeGreaterThanOrEqual(3);
    for (const p of proposed) expect(bots).toContain(p.authorParticipantId);
    // Mais de um bot propõe (não fica tudo num só), e os projetos variam de setor e região.
    expect(new Set(proposed.map((p) => p.authorParticipantId)).size).toBeGreaterThan(1);
    const terms = ofType(s, "bill.proposed").map((e) => {
      const p = e.payload as { sector: string; region: string };
      return `${p.sector}:${p.region}`;
    });
    expect(new Set(terms).size).toBeGreaterThanOrEqual(Math.min(3, terms.length));
    // Nenhum bot fica com dois projetos abertos ao mesmo tempo.
    const stages = Object.values(s.world.bills);
    for (const b of bots) expect(stages.filter((x) => x.authorParticipantId === b && !["ENACTED", "VETOED", "REJECTED", "ARCHIVED"].includes(x.stage)).length).toBeLessThanOrEqual(1);
    // Os projetos chegam a votação (pautados pelos bots que presidem as casas) e nenhum é arquivado por falta de pauta.
    const scheduled = ofType(s, "agent.acted").filter((e) => (e.payload as { commandType: string }).commandType === "bill.schedule");
    expect(scheduled.length).toBeGreaterThan(0);
    expect(stages.some((b) => b.stage !== "CHAMBER_AGENDA")).toBe(true);
    expect(ofType(s, "bill.archived")).toHaveLength(0);
  });

  it("bot que preside a Câmara pauta na hora o projeto do humano", () => {
    // Semente em que um bot preside a Câmara e o humano tem cargo que propõe.
    let s: MatchState | null = null;
    for (let seed = 1; seed <= 50 && !s; seed++) {
      const c = startMatch({ matchId: "m", seed, participantIds: ids, config: QUIET, botIds: bots }).state;
      const chamber = c.world.offices.CHAMBER.holder;
      const human = c.world.offices.COURT.holder;
      if (chamber.kind === "HUMAN" && bots.includes(chamber.participantId) && !(human.kind === "HUMAN" && human.participantId === "p1")) s = c;
    }
    expect(s).not.toBeNull();
    let r = processCommand({ ...s!, connectedHumans: ["p1"] }, "p1", { commandId: "cmd-00000001", matchId: "m", type: "bill.propose", payload: { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 6 } }, defaultCommands).state;
    expect(r.world.bills["bill-1"]!.stage).toBe("CHAMBER_AGENDA");
    r = applyAgents(r, defaultCommands);
    expect(r.world.bills["bill-1"]!.stage).toBe("CHAMBER_VOTE");
  });

  it("agente de jogador ausente (não bot) nunca protocola projeto", () => {
    const s0 = start([]);
    const s = runYear({ ...s0, agents: { p2: true, p3: true, p4: true } });
    expect(ofType(s, "bill.proposed")).toHaveLength(0);
  });

  it("na votação de continuidade, a maioria conta só as pessoas", () => {
    const s = start();
    const open: MatchState = { ...s, world: { ...s.world, continuation: { term: 1, closesAtMs: s.clock.gameTimeMs + GAME_MONTH_MS, votes: {} } } };
    const r = processCommand(open, "p1", { commandId: "cmd-00000001", matchId: "m", type: "continuation.vote", payload: { end: true } }, defaultCommands);
    expect(r.result.error).toBeUndefined();
    expect(r.state.status).toBe("ENDED");
  });

  it("sem bots, um voto em quatro não decide", () => {
    const s = start([]);
    const open: MatchState = { ...s, world: { ...s.world, continuation: { term: 1, closesAtMs: s.clock.gameTimeMs + GAME_MONTH_MS, votes: {} } } };
    const r = processCommand(open, "p1", { commandId: "cmd-00000001", matchId: "m", type: "continuation.vote", payload: { end: true } }, defaultCommands);
    expect(r.state.status).toBe("ACTIVE");
  });
});
