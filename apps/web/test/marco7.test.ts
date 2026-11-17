import { describe, expect, it } from "vitest";
import { GAME_MONTH_MS } from "@republica/config";
import type { GameEvent } from "@republica/contracts";
import { buildAgenda } from "../src/lib/agenda";
import { buildAlerts } from "../src/lib/alerts";
import { rateIndicator, trendIsBetter, trendOf } from "../src/lib/indicators";
import { REGION_SHAPES, serviceLevel } from "../src/lib/map";
import { selectSession } from "../src/lib/session";
import { HINTS, nextHint, type HintContext } from "../src/lib/tutorial";
import { optionBlock, selectWorld } from "../src/lib/world";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown>, visibility: GameEvent["visibility"] = "PUBLIC", gameTimeMs = 1000): GameEvent => ({
  id: `m:${++seq}`, matchId: "m", sequence: seq, gameTimeMs, type, visibility, audienceIds: [], payload,
});
const name = (id: string) => id;
const M = GAME_MONTH_MS;

const card = (cardId: string, expires: number) =>
  ev("card.delivered", {
    cardId, definitionId: "x", category: "PROJECT", title: `Carta ${cardId}`, situation: "s", region: "SUL", expiresAtGameTimeMs: expires,
    ignoreConsequence: "i", scheme: null, options: [{ id: "a", label: "A", description: "d", publicCostCents: 0, durationMonths: null, requiresWorkSlot: false, schemeAction: null, influenceCost: 0, effects: [] }],
  }, "PARTICIPANT");

describe("agenda", () => {
  it("ordena por prazo e separa o que pede decisão", () => {
    const events = [
      card("c2", 5 * M),
      card("c1", 2 * M),
      ev("promise.made", { promiseId: "pr1", authorParticipantId: "p1", title: "Obra", kind: "PROJECT_DONE", deadlineAtGameTimeMs: 3 * M }),
    ];
    const items = buildAgenda(events, selectWorld(events), "ECONOMY", "p1", name);
    expect(items.map((i) => i.key)).toEqual(["card:c1", "promise:pr1", "card:c2"]);
    expect(items.find((i) => i.kind === "PROMISE")!.needsAction).toBe(false);
  });

  it("o STF vê as tarefas do colegiado; outros cargos não", () => {
    const events = [ev("suspicion.raised", { caseId: "case-1", targetParticipantId: "p9", targetOffice: "ECONOMY", autoOpenAtGameTimeMs: 4 * M })];
    const court = buildAgenda(events, selectWorld(events), "COURT", "p1", name);
    expect(court.map((i) => i.title)).toContain("Caso case-1: abrir investigação");
    expect(buildAgenda(events, selectWorld(events), "CHAMBER", "p2", name)).toHaveLength(0);
  });

  it("não inclui cartas nem esquemas de outras pessoas: só vem de eventos visíveis", () => {
    const text = JSON.stringify(buildAgenda([ev("card.delivered", { cardId: "x" }, "PARTICIPANT")], selectWorld([]), "ECONOMY", "p1", name));
    expect(text).not.toMatch(/scheme|evidence|personalFunds/);
  });
});

describe("alertas", () => {
  const alerts = (events: GameEvent[], opts: { paused?: boolean; gameTime?: number; endsAt?: number | null } = {}) =>
    buildAlerts(events, selectWorld(events), "p1", opts.gameTime ?? 0, opts.paused ?? false, opts.endsAt ?? 48 * M);

  it("avisa de pausa, crise, carta vencendo, tesouro baixo e eleição próxima", () => {
    const events = [
      ev("match.started", { treasury: 1000, reserved: 0, regions: {} }),
      ev("crisis.started", { crisisId: "crisis-1", title: "Greve", region: "SUL", damage: 1 }),
      card("c1", 0.5 * M),
    ];
    const keys = alerts(events, { paused: true, gameTime: 42 * M }).map((a) => a.key);
    expect(keys).toEqual(expect.arrayContaining(["paused", "crisis:crisis-1", "cards-expiring", "treasury", "election"]));
  });

  it("colapso é crítico e o fim da partida encerra os outros alertas", () => {
    const risk = ev("collapse.risk", { indicator: "stability", months: 2, limit: 3 });
    expect(alerts([risk]).find((a) => a.key === "collapse:stability")!.level).toBe("critical");
    const ended = ev("match.ended", { reason: "COLLAPSE", verdict: "COLLAPSE", term: 1, national: {}, ranking: [] });
    expect(alerts([risk, ended])).toHaveLength(1);
  });

  it("caso contra o seu cargo é alerta; contra outro cargo não", () => {
    const mine = [ev("suspicion.raised", { caseId: "case-1", targetParticipantId: "p1", targetOffice: "ECONOMY", autoOpenAtGameTimeMs: 1 })];
    const other = [ev("suspicion.raised", { caseId: "case-1", targetParticipantId: "p2", targetOffice: "ECONOMY", autoOpenAtGameTimeMs: 1 })];
    expect(alerts(mine).some((a) => a.key === "case:case-1")).toBe(true);
    expect(alerts(other).some((a) => a.key === "case:case-1")).toBe(false);
    expect(JSON.stringify(alerts(mine))).toContain("Nada foi provado");
  });
});

describe("indicadores legíveis", () => {
  it("palavras além da cor, e o custo de vida é invertido", () => {
    expect(rateIndicator("employment", 80)).toEqual({ level: "good", label: "Bom" });
    expect(rateIndicator("employment", 55).label).toBe("Regular");
    expect(rateIndicator("employment", 40).level).toBe("warn");
    expect(rateIndicator("employment", 20).level).toBe("critical");
    expect(rateIndicator("costOfLiving", 20).level).toBe("good"); // menor é melhor
    expect(rateIndicator("costOfLiving", 85).level).toBe("critical");
    expect(rateIndicator("stability", 35).level).toBe("critical");
  });

  it("tendência e se ela é boa", () => {
    expect(trendOf(50, 52)).toEqual({ trend: "up", delta: 2 });
    expect(trendOf(50, 50.1).trend).toBe("flat");
    expect(trendOf(undefined, 50).trend).toBe("flat");
    expect(trendIsBetter("employment", "up")).toBe(true);
    expect(trendIsBetter("costOfLiving", "up")).toBe(false);
    expect(trendIsBetter("costOfLiving", "down")).toBe(true);
    expect(trendIsBetter("employment", "flat")).toBeNull();
  });
});

describe("mapa", () => {
  it("cinco regiões com forma própria e faixas de serviço", () => {
    expect(Object.keys(REGION_SHAPES).sort()).toEqual(["CENTRO_OESTE", "NORDESTE", "NORTE", "SUDESTE", "SUL"]);
    for (const s of Object.values(REGION_SHAPES)) expect(s.path.startsWith("M")).toBe(true);
    expect([20, 40, 50, 70, 90].map(serviceLevel)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("tutorial contextual", () => {
  const ctx = (over: Partial<HintContext> = {}): HintContext => ({
    office: "ECONOMY", pendingCards: 1, answeredAny: false, billsCount: 0, monthsToElection: 30, electionPhase: "GOVERNMENT", ended: false, ...over,
  });

  it("a primeira ação aparece sozinha e a dica some quando dispensada", () => {
    expect(nextHint(ctx(), new Set())!.id).toBe("first-card");
    expect(nextHint(ctx(), new Set(["first-card"]))!.id).toBe("propose");
    expect(nextHint(ctx({ office: "COURT" }), new Set(["first-card"]))).toBeNull(); // o STF não protocola leis
    expect(nextHint(ctx({ pendingCards: 0 }), new Set())!.id).toBe("waiting");
  });

  it("segue o jogo: Congresso depois da primeira carta e eleição quando se aproxima", () => {
    expect(nextHint(ctx({ answeredAny: true, pendingCards: 0 }), new Set())!.id).toBe("congress");
    expect(nextHint(ctx({ answeredAny: true, billsCount: 1, monthsToElection: 6 }), new Set(["opinion"]))!.id).toBe("election-near");
    expect(nextHint(ctx({ answeredAny: true, billsCount: 1, electionPhase: "CANDIDACY" }), new Set(["opinion"]))!.id).toBe("election-open");
  });

  it("não aparece depois do fim da partida; todas as dicas têm id único e texto", () => {
    expect(nextHint(ctx({ ended: true }), new Set())).toBeNull();
    expect(new Set(HINTS.map((h) => h.id)).size).toBe(HINTS.length);
    for (const h of HINTS) expect(h.text.length).toBeGreaterThan(20);
  });
});

describe("sessão", () => {
  it("resumo parcial, votação de continuidade e fim da partida", () => {
    const summary = ev("term.summary", { term: 1, national: { verdict: "REGULAR", index: 55 }, ranking: [] });
    const opened = ev("continuation.opened", { term: 1, closesAtGameTimeMs: 99 });
    const voted = ev("continuation.voted", { participantId: "p1", end: true });
    let s = selectSession([summary, opened, voted]);
    expect(s.continuation!.votes).toEqual({ p1: true });
    expect(s.termSummary!.term).toBe(1);
    s = selectSession([summary, opened, voted, ev("continuation.decided", { decision: "CONTINUE" })]);
    expect(s.continuation).toBeNull();
    s = selectSession([opened, ev("match.ended", { reason: "VOTE", verdict: "GOOD", term: 1, national: {}, ranking: [] })]);
    expect(s.ended).toMatchObject({ reason: "VOTE", verdict: "GOOD" });
  });

  it("objetivo secreto só aparece para quem recebeu o evento privado", () => {
    const pub = ev("objective.assigned", { participantId: "p1", objective: { id: "SERVICES", label: "L", description: "d", secret: false } });
    const priv = ev("objective.assigned", { participantId: "p2", objective: { id: "INFLUENCE", label: "I", description: "d", secret: true } }, "PARTICIPANT");
    expect(Object.keys(selectSession([pub]).objectives)).toEqual(["p1"]);
    expect(Object.keys(selectSession([pub, priv]).objectives).sort()).toEqual(["p1", "p2"]);
  });
});

describe("custo de influência na carta", () => {
  it("explica a falta de influência e desabilita a opção", () => {
    const world = selectWorld([ev("resources.updated", { influence: 2, personalFunds: 0, candidacyRestrictedUntilMs: null }, "PARTICIPANT")]);
    const option = { id: "a", label: "A", description: "d", publicCostCents: 0, durationMonths: null, requiresWorkSlot: false, schemeAction: null, influenceCost: 5, effects: [] };
    const block = optionBlock(option as any, world, 0, 2);
    expect(block!.reason).toContain("Influência insuficiente");
    expect(optionBlock({ ...option, influenceCost: 1 } as any, world, 0, 2)).toBeNull();
  });
});
