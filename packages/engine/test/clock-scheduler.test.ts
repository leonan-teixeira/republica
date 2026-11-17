import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, FAST_TEST_MATCH_CONFIG, GAME_MONTH_MS, speedMultiplier } from "@republica/config";
import { advanceClock, createClock, pauseClock, resumeClock } from "../src/clock";
import { cancel, createScheduler, drainDue, schedule } from "../src/scheduler";

describe("relógio", () => {
  it("120s reais = 1 mês simulado; mandato de 48 meses = 96 min", () => {
    const clock = createClock(speedMultiplier(DEFAULT_MATCH_CONFIG));
    expect(advanceClock(clock, 120_000).gameTimeMs).toBe(GAME_MONTH_MS);
    expect(advanceClock(clock, 96 * 60_000).gameTimeMs).toBe(48 * GAME_MONTH_MS);
  });

  it("modo acelerado: 30s por mês", () => {
    const clock = createClock(speedMultiplier(FAST_TEST_MATCH_CONFIG));
    expect(advanceClock(clock, 30_000).gameTimeMs).toBe(GAME_MONTH_MS);
  });

  it("pausa congela o tempo e retomada continua de onde parou", () => {
    let clock = advanceClock(createClock(1000), 10);
    const at = clock.gameTimeMs;
    clock = pauseClock(clock);
    expect(advanceClock(clock, 5_000).gameTimeMs).toBe(at);
    clock = advanceClock(resumeClock(clock), 10);
    expect(clock.gameTimeMs).toBe(at * 2);
  });

  it("rejeita delta negativo", () => {
    expect(() => advanceClock(createClock(1), -1)).toThrow();
  });
});

describe("scheduler", () => {
  it("ordena por data, prioridade e sequência de inserção", () => {
    let s = createScheduler();
    const add = (dueAtGameTimeMs: number, type: string, priority?: number) => {
      [, s] = schedule(s, { dueAtGameTimeMs, type, ...(priority === undefined ? {} : { priority }) });
    };
    add(100, "c");
    add(50, "b", 5);
    add(50, "a", 1);
    add(50, "b2", 5);
    const [due] = drainDue(s, 100);
    expect(due.map((e) => e.type)).toEqual(["a", "b", "b2", "c"]);
  });

  it("não devolve eventos futuros nem executa o mesmo evento duas vezes", () => {
    let s = createScheduler();
    [, s] = schedule(s, { dueAtGameTimeMs: 10, type: "x" });
    [, s] = schedule(s, { dueAtGameTimeMs: 99, type: "y" });
    const [first, s2] = drainDue(s, 10);
    expect(first.map((e) => e.type)).toEqual(["x"]);
    const [second] = drainDue(s2, 10);
    expect(second).toEqual([]);
  });

  it("cancelados não executam", () => {
    let s = createScheduler();
    const [e, s1] = schedule(s, { dueAtGameTimeMs: 1, type: "x" });
    s = cancel(s1, e.id);
    expect(drainDue(s, 5)[0]).toEqual([]);
  });
});
