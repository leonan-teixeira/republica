import { describe, expect, it } from "vitest";
import type { GameEvent } from "@republica/contracts";
import { selectFeed } from "../src/lib/selectors";
import { busySlots, formatCredits, optionBlock, selectWorld } from "../src/lib/world";

let seq = 0;
const ev = (type: string, payload: unknown): GameEvent => ({
  id: `m:${++seq}`,
  matchId: "m",
  sequence: seq,
  gameTimeMs: 0,
  type,
  visibility: "PUBLIC",
  audienceIds: [],
  payload,
});

const card = (cardId: string) => ({
  cardId,
  definitionId: "d",
  category: "PROJECT",
  title: "Hospital regional",
  situation: "s",
  region: "SUL",
  expiresAtGameTimeMs: 1,
  ignoreConsequence: "c",
  options: [
    { id: "build", label: "Construir", description: "d", publicCostCents: 1200, durationMonths: 8, requiresWorkSlot: true },
    { id: "decline", label: "Não", description: "d", publicCostCents: 0, durationMonths: null, requiresWorkSlot: false },
  ],
});

const started = (id: string, executor: string) =>
  ev("project.started", {
    projectId: id, title: "Hospital regional", label: "Construir", region: "SUL", executorOffice: "PRESIDENT",
    executorParticipantId: executor, cost: 1200, completesAtGameTimeMs: 99, usesWorkSlot: true,
  });

describe("selectWorld", () => {
  const base = () => [
    ev("match.started", { treasury: 10000, reserved: 0, regions: { NORTE: 50, NORDESTE: 50, CENTRO_OESTE: 50, SUDESTE: 50, SUL: 50 } }),
  ];

  it("tesouro e regiões seguem os eventos mais recentes", () => {
    const w = selectWorld([
      ...base(),
      ev("budget.reserved", { treasury: 8800, reserved: 1200 }),
      ev("region.updated", { region: "SUL", after: 42 }),
      ev("economy.monthly", { treasury: 9000, reserved: 1200 }),
    ]);
    expect([w.treasuryCents, w.reservedCents, w.regions.SUL, w.regions.NORTE]).toEqual([9000, 1200, 42, 50]);
  });

  it("projeto ativo, depois concluído; cancelado sai da contagem de posições", () => {
    let events = [...base(), started("project-1", "p1"), started("project-2", "p1")];
    expect(busySlots(selectWorld(events), "p1")).toBe(2);
    expect(busySlots(selectWorld(events), "p2")).toBe(0);
    events = [...events, ev("project.completed", { projectId: "project-1" }), ev("project.cancelled", { projectId: "project-2" })];
    const w = selectWorld(events);
    expect(w.projects.map((p) => p.status)).toEqual(["COMPLETED", "CANCELLED"]);
    expect(busySlots(w, "p1")).toBe(0);
  });

  it("cartas pendentes: sai da lista ao responder, expirar ou perder o objeto", () => {
    const events = [
      ...base(),
      ev("card.delivered", card("card-1")),
      ev("card.delivered", card("card-2")),
      ev("card.delivered", card("card-3")),
      ev("card.responded", { cardId: "card-1" }),
      ev("card.expired", { cardId: "card-2" }),
    ];
    expect(selectWorld(events).pendingCards.map((c) => c.cardId)).toEqual(["card-3"]);
    expect(selectWorld([...events, ev("card.voided", { cardId: "card-3" })]).pendingCards).toEqual([]);
  });

  it("crise ativa até ser resolvida", () => {
    const e = [...base(), ev("crisis.started", { crisisId: "crisis-1", title: "Apagão", region: "NORTE" })];
    expect(selectWorld(e).crises[0]?.active).toBe(true);
    expect(selectWorld([...e, ev("crisis.resolved", { crisisId: "crisis-1" })]).crises[0]?.active).toBe(false);
  });
});

describe("impedimentos explicados", () => {
  const w = selectWorld([ev("match.started", { treasury: 1000, reserved: 0, regions: {} })]);
  const [build, decline] = card("c").options as [any, any];

  it("verba insuficiente", () => {
    expect(optionBlock(build, w, 0, 2)?.reason).toContain("Verba insuficiente");
    expect(optionBlock(build, w, 0, 2)?.reason).toContain("12");
  });

  it("sem posição de trabalho tem prioridade e explica o limite", () => {
    const rich = selectWorld([ev("match.started", { treasury: 50000, reserved: 0, regions: {} })]);
    expect(optionBlock(build, rich, 2, 2)?.reason).toContain("2/2");
    expect(optionBlock(build, rich, 1, 2)).toBeNull();
  });

  it("opção gratuita nunca é bloqueada por verba", () => {
    expect(optionBlock(decline, w, 0, 2)).toBeNull();
  });

  it("formata créditos", () => {
    expect([formatCredits(1200), formatCredits(30), formatCredits(1080)]).toEqual(["12", "0,3", "10,8"]);
  });
});

describe("feed com notícias do servidor", () => {
  it("mostra o texto das notícias geradas pelo motor", () => {
    const feed = selectFeed([ev("feed.created", { category: "RESULT", text: "Obra concluída: Hospital regional em Sul." })], (x) => x);
    expect(feed[0]?.text).toBe("Obra concluída: Hospital regional em Sul.");
  });
});
