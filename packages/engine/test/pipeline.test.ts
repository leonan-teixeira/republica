import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_MATCH_CONFIG } from "@republica/config";
import { OFFICES } from "@republica/contracts";
import { startMatch } from "../src/match";
import { pauseVoteHandler, setConnected } from "../src/pause";
import {
  processCommand,
  tick,
  type CommandRegistry,
  type MatchState,
  type ScheduledRegistry,
} from "../src/pipeline";
import { schedule } from "../src/scheduler";

const ids = ["p1", "p2", "p3", "p4"];
const fresh = (): MatchState =>
  startMatch({ matchId: "match-1", seed: 1, participantIds: ids, config: DEFAULT_MATCH_CONFIG }).state;

// Contador de comando: efeito observável para testar idempotência.
const registry: CommandRegistry = {
  "pause.vote": pauseVoteHandler,
  "test.bump": {
    schema: z.strictObject({ by: z.number() }),
    handle: ({ state, payload }) => ({
      accepted: true,
      state: { ...state, rng: { ...state.rng, position: state.rng.position + payload.by } },
      events: [{ type: "test.bumped", visibility: "PUBLIC", payload }],
    }),
  },
};

const cmd = (commandId: string, type: string, payload: unknown, matchId = "match-1") => ({
  commandId,
  matchId,
  type,
  payload,
});

describe("início de partida", () => {
  it("gera match.started e um office.assigned por cargo, com sequência única crescente", () => {
    const s = fresh();
    expect(s.events[0]?.type).toBe("match.started");
    expect(s.events.filter((e) => e.type === "office.assigned")).toHaveLength(OFFICES.length);
    expect(s.events.map((e) => e.sequence)).toEqual(s.events.map((_, i) => i + 1));
    expect(s.nextEventSequence).toBe(s.events.length + 1);
  });

  it("mesma semente => mesmo sorteio", () => {
    const a = startMatch({ matchId: "m", seed: 9, participantIds: ids, config: DEFAULT_MATCH_CONFIG });
    const b = startMatch({ matchId: "m", seed: 9, participantIds: ids, config: DEFAULT_MATCH_CONFIG });
    expect(a.assignments).toEqual(b.assignments);
  });
});

describe("idempotência", () => {
  it("reenvio com mesmo commandId e conteúdo devolve o recibo sem reaplicar", () => {
    const s0 = fresh();
    const c = cmd("cmd-0001", "test.bump", { by: 3 });
    const r1 = processCommand(s0, "p1", c, registry);
    const r2 = processCommand(r1.state, "p1", c, registry);
    expect(r1.result.accepted).toBe(true);
    expect(r2.result).toEqual(r1.result);
    expect(r2.state.rng.position).toBe(s0.rng.position + 3);
    expect(r2.state.events).toHaveLength(r1.state.events.length);
  });

  it("mesmo commandId com conteúdo diferente => COMMAND_ID_CONFLICT", () => {
    const r1 = processCommand(fresh(), "p1", cmd("cmd-0001", "test.bump", { by: 3 }), registry);
    const r2 = processCommand(r1.state, "p1", cmd("cmd-0001", "test.bump", { by: 4 }), registry);
    expect(r2.result.error?.code).toBe("COMMAND_ID_CONFLICT");
    expect(r2.state.rng.position).toBe(r1.state.rng.position);
  });

  it("commandId é por ator", () => {
    const r1 = processCommand(fresh(), "p1", cmd("cmd-0001", "test.bump", { by: 1 }), registry);
    const r2 = processCommand(r1.state, "p2", cmd("cmd-0001", "test.bump", { by: 1 }), registry);
    expect(r2.result.accepted).toBe(true);
    expect(r2.state.rng.position).toBe(fresh().rng.position + 2);
  });
});

describe("validação", () => {
  it("rejeita envelope com campos extras (ex.: actorId)", () => {
    const r = processCommand(fresh(), "p1", { ...cmd("cmd-0001", "test.bump", { by: 1 }), actorId: "p2" }, registry);
    expect(r.result.error?.code).toBe("INVALID_PAYLOAD");
  });

  it("rejeita payload inválido e ação desconhecida", () => {
    expect(processCommand(fresh(), "p1", cmd("cmd-0001", "test.bump", { by: "x" }), registry).result.error?.code).toBe(
      "INVALID_PAYLOAD",
    );
    expect(processCommand(fresh(), "p1", cmd("cmd-0002", "nope", {}), registry).result.error?.code).toBe(
      "INVALID_PAYLOAD",
    );
  });

  it("rejeita partida incorreta", () => {
    const r = processCommand(fresh(), "p1", cmd("cmd-0001", "test.bump", { by: 1 }, "outra"), registry);
    expect(r.result.error?.code).toBe("FORBIDDEN");
  });
});

describe("pausa coletiva", () => {
  const vote = (s: MatchState, who: string, pause: boolean, n: number) =>
    processCommand(s, who, cmd(`cmd-${who}-${n}`, "pause.vote", { pause }), registry);

  it("exige maioria estrita dos conectados (3 de 4; 2 de 4 não basta)", () => {
    let s = fresh();
    s = vote(s, "p1", true, 1).state;
    s = vote(s, "p2", true, 1).state;
    expect(s.clock.paused).toBe(false);
    s = vote(s, "p3", true, 1).state;
    expect(s.clock.paused).toBe(true);
    expect(s.events.at(-1)?.type).toBe("clock.paused");
  });

  it("pausado bloqueia comandos comuns mas aceita voto de retomada", () => {
    let s = fresh();
    for (const p of ["p1", "p2", "p3"]) s = vote(s, p, true, 1).state;
    expect(processCommand(s, "p1", cmd("cmd-0009", "test.bump", { by: 1 }), registry).result.error?.code).toBe(
      "MATCH_PAUSED",
    );
    s = vote(s, "p1", false, 2).state;
    s = vote(s, "p2", false, 2).state;
    expect(s.clock.paused).toBe(true);
    s = vote(s, "p3", false, 2).state;
    expect(s.clock.paused).toBe(false);
  });

  it("sem humanos conectados pausa sozinho; reconectar não retoma sem voto", () => {
    let s = fresh();
    for (const p of ids) s = setConnected(s, p, false);
    expect(s.clock.paused).toBe(true);
    s = setConnected(s, "p1", true);
    expect(s.clock.paused).toBe(true);
    s = vote(s, "p1", false, 3).state;
    expect(s.clock.paused).toBe(false);
  });

  it("não-conectado não vota", () => {
    const s = { ...fresh(), connectedHumans: ["p1", "p2"] };
    expect(vote(s, "p3", true, 1).result.error?.code).toBe("FORBIDDEN");
  });
});

describe("tick e eventos agendados", () => {
  const scheduled: ScheduledRegistry = {
    "test.fire": (state, event) => ({
      state,
      events: [{ type: "test.fired", visibility: "PUBLIC", payload: event.payload }],
    }),
  };

  it("pausa congela prazos: evento só vence após retomar", () => {
    let s = fresh();
    [, s] = (() => {
      const [e, sched] = schedule(s.scheduler, { dueAtGameTimeMs: 1000, type: "test.fire" });
      return [e, { ...s, scheduler: sched }] as const;
    })();
    s = { ...s, clock: { ...s.clock, speedMultiplier: 1, paused: true } };
    s = tick(s, 5000, scheduled);
    expect(s.events.some((e) => e.type === "test.fired")).toBe(false);
    s = { ...s, clock: { ...s.clock, paused: false } };
    s = tick(s, 1000, scheduled);
    expect(s.events.filter((e) => e.type === "test.fired")).toHaveLength(1);
  });

  it("evento vencido é processado uma única vez e usa o tempo de vencimento", () => {
    let s = fresh();
    const [, sched] = schedule(s.scheduler, { dueAtGameTimeMs: 500, type: "test.fire" });
    s = { ...s, scheduler: sched, clock: { ...s.clock, speedMultiplier: 1 } };
    s = tick(s, 900, scheduled);
    s = tick(s, 900, scheduled);
    const fired = s.events.filter((e) => e.type === "test.fired");
    expect(fired).toHaveLength(1);
    expect(fired[0]?.gameTimeMs).toBe(500);
  });
});
