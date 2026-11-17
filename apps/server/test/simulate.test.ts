import { describe, expect, it } from "vitest";
import { aggregate, formatAggregate, simulateMatch } from "../src/simulate";

describe("simulador de balanceamento", () => {
  it("é determinístico pela semente", () => {
    const a = simulateMatch({ seed: 5, players: 4, months: 8 }).stats;
    const b = simulateMatch({ seed: 5, players: 4, months: 8 }).stats;
    expect(a).toEqual(b);
    expect(a.months).toBe(8);
    expect(a.status).toBe("ACTIVE");
  });

  it("partida só de bots anda: projetos, obras e influência mexem", () => {
    const { stats } = simulateMatch({ seed: 2, players: 6, months: 12 });
    expect(stats.bills.proposed).toBeGreaterThan(0);
    expect(stats.projectsCompleted).toBeGreaterThan(0);
    expect(stats.influence.max).toBeGreaterThan(30);
    expect(Object.values(stats.objectives).reduce((s, o) => s + o.total, 0)).toBe(6);
  });

  it("agrega média, mínimo e máximo e formata em texto", () => {
    const runs = [1, 2].map((seed) => simulateMatch({ seed, players: 4, months: 4 }).stats);
    const agg = aggregate(runs, 4, 4);
    expect(agg.runs).toBe(2);
    const t = agg.metrics["treasury.end"]!;
    expect(t.min).toBeLessThanOrEqual(t.avg);
    expect(t.avg).toBeLessThanOrEqual(t.max);
    expect(agg.statuses).toEqual({ ACTIVE: 2 });
    const text = formatAggregate(agg);
    expect(text).toContain("2 partidas");
    expect(text).toContain("tesouro no fim");
  });
});
