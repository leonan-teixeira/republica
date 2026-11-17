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
