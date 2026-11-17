import { describe, expect, it } from "vitest";
import { GOVERNOR_OFFICES, INSTITUTIONAL_OFFICES, MINISTRY_OFFICES, OFFICES, isGovernor } from "@republica/contracts";
import { assignOffices } from "../src/offices";
import { createRng, nextFloat, nextInt, shuffle } from "../src/rng";

describe("rng", () => {
  it("mesma semente e posição produzem a mesma sequência", () => {
    const run = (seed: number) => {
      let r = createRng(seed);
      const out: number[] = [];
      for (let i = 0; i < 5; i++) {
        let v: number;
        [v, r] = nextFloat(r);
        out.push(v);
      }
      return out;
    };
    expect(run(42)).toEqual(run(42));
    expect(run(42)).not.toEqual(run(43));
  });

  it("retomar da posição persistida continua a mesma sequência", () => {
    let r = createRng(7);
    for (let i = 0; i < 3; i++) [, r] = nextFloat(r);
    const [a] = nextFloat(r);
    const [b] = nextFloat(createRng(7, 3));
    expect(a).toBe(b);
  });

  it("valores ficam em [0,1) e inteiros no intervalo", () => {
    let r = createRng(1);
    for (let i = 0; i < 200; i++) {
      let f: number;
      [f, r] = nextFloat(r);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
    const [n] = nextInt(createRng(1), 6);
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThan(6);
  });

  it("shuffle é permutação e não altera a entrada", () => {
    const input = [1, 2, 3, 4, 5, 6];
    const [out] = shuffle(input, createRng(9));
    expect(input).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...out].sort()).toEqual(input);
  });
});

describe("sorteio de cargos", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

  const humanOffices = (n: number, seed: number) =>
    assignOffices(ids(n), createRng(seed))[0].filter((x) => x.occupant.kind === "HUMAN").map((x) => x.office);

  it("4 humanos: institucionais humanos; ministérios e governadores virtuais", () => {
    expect(humanOffices(4, 5).sort()).toEqual(["CHAMBER", "COURT", "PRESIDENT", "SENATE"]);
    expect(assignOffices(ids(4), createRng(5))[0].filter((x) => x.occupant.kind === "VIRTUAL")).toHaveLength(OFFICES.length - 4);
  });

  it("5 e 6 humanos: institucionais mais governadores sorteados; ministérios sempre virtuais", () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      for (const n of [5, 6]) {
        const offices = humanOffices(n, seed);
        expect(offices).toHaveLength(n);
        for (const o of INSTITUTIONAL_OFFICES) expect(offices).toContain(o);
        const govs = offices.filter((o) => isGovernor(o));
        expect(govs).toHaveLength(n - 4);
        govs.forEach((g) => seen.add(g));
        for (const m of MINISTRY_OFFICES) expect(offices).not.toContain(m);
      }
    }
    // O sorteio alcança todas as regiões.
    expect(seen.size).toBe(GOVERNOR_OFFICES.length);
  });

  it("cada cargo tem um ocupante e cada humano um cargo", () => {
    for (let seed = 0; seed < 50; seed++) {
      const [a] = assignOffices(ids(6), createRng(seed));
      expect(new Set(a.map((x) => x.office)).size).toBe(OFFICES.length);
      const humans = a.flatMap((x) => (x.occupant.kind === "HUMAN" ? [x.occupant.participantId] : []));
      expect(new Set(humans).size).toBe(6);
    }
  });

  it("é determinístico para a mesma semente", () => {
    expect(assignOffices(ids(5), createRng(11))[0]).toEqual(assignOffices(ids(5), createRng(11))[0]);
  });

  it("rejeita quantidade inválida de jogadores", () => {
    expect(() => assignOffices(ids(3), createRng(1))).toThrow();
    expect(() => assignOffices(ids(7), createRng(1))).toThrow();
  });
});
