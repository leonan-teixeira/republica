import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS } from "@republica/config";
import { applyAgents, defaultCommands, defaultScheduledHandlers, processCommand, startMatch, tick, type MatchState } from "@republica/engine";
import { analyzeRoom, formatReport, formatRoomList } from "../src/report";
import type { RoomRecord } from "../src/repository";

const ids = ["h1", "b1", "b2", "b3"];
const botIds = ["b1", "b2", "b3"];
let seq = 0;
const cmd = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++seq).padStart(8, "0")}`, matchId: s.matchId, type, payload }, defaultCommands);

/** 12 meses: o humano age no mês 1 e no mês 7, e erra um comando; os bots jogam pelo agente. */
function playedRoom(): RoomRecord {
  let s: MatchState = { ...startMatch({ matchId: "m", seed: 3, participantIds: ids, config: DEFAULT_MATCH_CONFIG, botIds }).state, connectedHumans: ["h1"] };
  const quarter = GAME_MONTH_MS / s.clock.speedMultiplier / 4;
  for (let i = 0; i < 12 * 4; i++) {
    s = applyAgents(tick(s, quarter, defaultScheduledHandlers), defaultCommands);
    if (i === 4 || i === 28) {
      // Vota pausa e retoma: duas ações próprias aceitas em cada momento.
      s = cmd(s, "h1", "pause.vote", { pause: true }).state;
      s = cmd(s, "h1", "pause.vote", { pause: false }).state;
    }
  }
  s = cmd(s, "h1", "continuation.vote", { end: true }).state; // sem votação aberta: recusado pela regra
  return {
    code: "TESTE",
    ownerParticipantId: "h1",
    status: "ACTIVE",
    config: DEFAULT_MATCH_CONFIG,
    participants: ids.map((id) => ({ id, displayName: id === "h1" ? "Ana" : `Bot ${id}`, tokenHash: "x", tokenExpiresAt: 0, ...(id !== "h1" ? { bot: true } : {}) })),
    match: s,
  };
}

describe("relatório de playtest", () => {
  const room = playedRoom();
  const r = analyzeRoom(room)!;
  const ana = r.players.find((p) => p.participantId === "h1")!;

  it("mede a duração e reconhece o registro de ações", () => {
    expect(r.months).toBeGreaterThanOrEqual(11.9);
    expect(r.hasActionLog).toBe(true);
    expect(r.players).toHaveLength(4);
  });

  it("conta só as ações próprias do humano e mede o maior tempo parado", () => {
    expect(ana.bot).toBe(false);
    expect(ana.humanActions).toBe(4);
    expect(ana.agentActions).toBe(0);
    expect(ana.topActions).toEqual([["pause.vote", 4]]);
    // Ações nos meses ~1,25 e ~7,25; fim em ~12: o maior intervalo é o do meio (~6 meses).
    expect(ana.longestIdleMonths).toBeGreaterThanOrEqual(5.5);
    expect(ana.longestIdleMonths).toBeLessThanOrEqual(6.5);
    expect(ana.activeMonthsShare).toBeCloseTo(2 / 12, 2);
    expect(ana.rejected).toEqual({ INVALID_TRANSITION: 1 });
    expect(ana.offices.length).toBeGreaterThan(0);
    expect(ana.approval).not.toBeNull();
  });

  it("bots aparecem como bots, com as ações do agente, e não como ausência", () => {
    const bots = r.players.filter((p) => p.bot);
    expect(bots.map((b) => b.participantId).sort()).toEqual(botIds);
    expect(bots.reduce((n, b) => n + b.agentActions, 0)).toBeGreaterThan(0);
    for (const b of bots) {
      expect(b.humanActions).toBe(0);
      expect(b.takeovers).toBe(0);
    }
  });

  it("cartas entregues batem com respondidas + expiradas + pendentes", () => {
    for (const p of r.players) {
      const pending = Object.values(room.match!.world.cards).filter((c) => c.recipientParticipantId === p.participantId && c.status === "PENDING").length;
      expect(p.cardsResponded + p.cardsExpired + pending).toBeLessThanOrEqual(p.cardsDelivered);
    }
    expect(r.promptsPerMonth).toBeGreaterThan(0);
    expect(r.indicators.length).toBeGreaterThan(0);
  });

  it("o texto traz os pontos principais e nunca segredos", () => {
    const text = formatReport(r);
    expect(text).toContain("Sala TESTE");
    expect(text).toContain("Ana");
    expect(text).toContain("[bot]");
    expect(text).toContain("maior tempo parado");
    expect(text).not.toContain("tokenHash");
    expect(formatRoomList([room])).toContain("1 pessoa(s) + 3 bot(s)");
  });

  it("partida antiga, sem registro de ações, avisa em vez de inventar números", () => {
    const old = playedRoom();
    old.match = { ...old.match!, events: old.match!.events.filter((e) => e.type !== "command.accepted") };
    const rep = analyzeRoom(old)!;
    expect(rep.hasActionLog).toBe(false);
    expect(formatReport(rep)).toContain("sem registro de ações");
  });

  it("sala em lobby não tem relatório", () => {
    expect(analyzeRoom({ ...room, status: "LOBBY", match: null })).toBeNull();
  });
});
