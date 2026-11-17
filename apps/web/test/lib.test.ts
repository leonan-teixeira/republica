import { describe, expect, it } from "vitest";
import { GAME_MONTH_MS } from "@republica/config";
import type { GameEvent } from "@republica/contracts";
import { describeGameTime, interpolateGameTime } from "../src/lib/calendar";
import { gameReducer, initialGame, type ClientGame, type GameSnapshotMessage } from "../src/lib/gameState";
import { selectFeed, selectMyOffice, selectOffices } from "../src/lib/selectors";

const ev = (sequence: number, type = "x", payload: unknown = null): GameEvent => ({
  id: `m:${sequence}`,
  matchId: "m",
  sequence,
  gameTimeMs: 0,
  type,
  visibility: "PUBLIC",
  audienceIds: [],
  payload,
});

describe("calendário", () => {
  it("início do mandato: dia 1 de janeiro, ano 1", () => {
    const d = describeGameTime(0);
    expect([d.day, d.monthName, d.year, d.termProgress]).toEqual([1, "Janeiro", 1, 0]);
  });

  it("um mês depois, fevereiro; um ano depois, ano 2", () => {
    expect(describeGameTime(GAME_MONTH_MS).monthName).toBe("Fevereiro");
    expect(describeGameTime(12 * GAME_MONTH_MS).year).toBe(2);
  });

  it("fim do mandato: no último instante falta 1 mês; aos 48 meses começa o mandato 2", () => {
    const last = describeGameTime(48 * GAME_MONTH_MS - 1);
    expect([last.term, last.monthsRemaining]).toEqual([1, 1]);
    expect(last.termProgress).toBeGreaterThan(0.99);
    const next = describeGameTime(48 * GAME_MONTH_MS);
    expect([next.term, next.termProgress, next.monthsRemaining]).toEqual([2, 0, 48]);
  });

  it("dia nunca passa de 30 e tempo negativo vira zero", () => {
    expect(describeGameTime(GAME_MONTH_MS - 1).day).toBe(30);
    expect(describeGameTime(-5).day).toBe(1);
  });

  it("interpolação avança com a velocidade e congela pausado", () => {
    const a = { gameTimeMs: 1000, paused: false, speedMultiplier: 10 };
    expect(interpolateGameTime(a, 100, 150)).toBe(1500);
    expect(interpolateGameTime({ ...a, paused: true }, 100, 150)).toBe(1000);
    expect(interpolateGameTime(a, 100, 50)).toBe(1000);
  });
});

describe("reducer do cliente", () => {
  const snap = (over: Partial<GameSnapshotMessage> = {}): GameSnapshotMessage => ({
    matchId: "m",
    version: 1,
    lastSequence: 3,
    clock: { gameTimeMs: 0, paused: false, speedMultiplier: 1 },
    events: [ev(1), ev(2), ev(3)],
    ...over,
  });
  const base = (): ClientGame => gameReducer(initialGame, { type: "snapshot", message: snap(), now: 0 });

  it("snapshot define o estado", () => {
    expect(base().cursor).toBe(3);
    expect(base().events).toHaveLength(3);
  });

  it("aplica atualização contígua", () => {
    const s = gameReducer(base(), {
      type: "update",
      message: { matchId: "m", version: 2, fromSequence: 3, lastSequence: 4, events: [ev(4)] },
    });
    expect(s.cursor).toBe(4);
    expect(s.events.map((e) => e.sequence)).toEqual([1, 2, 3, 4]);
  });

  it("ignora duplicados", () => {
    const msg = { matchId: "m", version: 2, fromSequence: 3, lastSequence: 4, events: [ev(4)] };
    const once = gameReducer(base(), { type: "update", message: msg });
    const twice = gameReducer(once, { type: "update", message: msg });
    expect(twice).toBe(once);
  });

  it("lote sem eventos visíveis só avança o cursor", () => {
    const s = gameReducer(base(), {
      type: "update",
      message: { matchId: "m", version: 2, fromSequence: 3, lastSequence: 5, events: [] },
    });
    expect(s.cursor).toBe(5);
    expect(s.events).toHaveLength(3);
  });

  it("detecta lacuna e pede novo snapshot sem aplicar", () => {
    const s = gameReducer(base(), {
      type: "update",
      message: { matchId: "m", version: 3, fromSequence: 5, lastSequence: 6, events: [ev(6)] },
    });
    expect(s.needsResync).toBe(true);
    expect(s.events).toHaveLength(3);
    const fixed = gameReducer(s, { type: "snapshot", message: snap({ lastSequence: 6, events: [ev(1), ev(6)] }), now: 1 });
    expect(fixed.needsResync).toBe(false);
  });

  it("relógio atualiza âncora; versão antiga é ignorada", () => {
    const s = gameReducer(base(), {
      type: "clock",
      message: { matchId: "m", version: 1, gameTimeMs: 500, paused: true, speedMultiplier: 1 },
      now: 9,
    });
    expect(s.clock?.paused).toBe(true);
    expect(s.clockReceivedAt).toBe(9);
    const stale = gameReducer(s, {
      type: "clock",
      message: { matchId: "m", version: 0, gameTimeMs: 0, paused: false, speedMultiplier: 1 },
      now: 10,
    });
    expect(stale).toBe(s);
  });
});

describe("seletores", () => {
  const events = [
    ev(1, "office.assigned", { office: "PRESIDENT", occupant: { kind: "HUMAN", participantId: "p1", characterId: "c1" } }),
    ev(2, "office.assigned", { office: "ECONOMY", occupant: { kind: "VIRTUAL", characterId: "v" } }),
    ev(3, "clock.paused", { reason: "SERVER_RESTART" }),
    ev(4, "scheme.offered", { secret: 1 }),
  ];

  it("reconstrói cargos e encontra o meu", () => {
    const seats = selectOffices(events);
    expect(seats.map((s) => s.office)).toEqual(["PRESIDENT", "ECONOMY"]);
    expect(selectMyOffice(seats, "p1")).toBe("PRESIDENT");
    expect(selectMyOffice(seats, "zzz")).toBeNull();
  });

  it("feed em português, mais recente primeiro, ignorando eventos sem texto", () => {
    const feed = selectFeed(events, (id) => (id === "p1" ? "Ana" : id));
    expect(feed.map((f) => f.sequence)).toEqual([3, 2, 1]);
    expect(feed[2]?.text).toBe("Presidente da República: Ana.");
    expect(feed[0]?.text).toContain("reiniciado");
  });
});
