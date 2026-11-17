import { describe, expect, it } from "vitest";
import { COMMUNICATION, DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, POPULATION } from "@republica/config";
import { HOSPITAL_CARD_ID } from "@republica/content";
import { REGION_IDS, type Office } from "@republica/contracts";
import {
  creditShares,
  defaultCommands,
  defaultScheduledHandlers,
  evaluation,
  profileScores,
  processCommand,
  projectSnapshot,
  regionConditions,
  settlePromises,
  startMatch,
  tick,
  type MatchState,
} from "../src";

const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
/** Sem cartas e crises recorrentes: isola o que cada teste quer provar. */
const QUIET = { ...DEFAULT_MATCH_CONFIG, recurringCards: false };
const MONTH_REAL_MS = DEFAULT_MATCH_CONFIG.realSecondsPerMonth * 1000;

const startAt = (seed: number): MatchState =>
  startMatch({ matchId: "m", seed, participantIds: ids, config: QUIET }).state;
const advance = (s: MatchState, months: number): MatchState => tick(s, Math.round(months * MONTH_REAL_MS), defaultScheduledHandlers);

let counter = 0;
const run = (s: MatchState, actor: string, type: string, payload: unknown) =>
  processCommand(s, actor, { commandId: `cmd-${String(++counter).padStart(8, "0")}`, matchId: "m", type, payload }, defaultCommands);

function who(s: MatchState, office: Office): string {
  const h = s.world.offices[office].holder;
  if (h.kind !== "HUMAN") throw new Error(`${office} é virtual`);
  return h.participantId;
}
const ofType = (s: MatchState, type: string) => s.events.filter((e) => e.type === type);
const code = (r: { result: { error?: { code: string } | undefined } }) => r.result.error?.code;
const MONTH_FRACTION = 0.26; // além dos 30 s reais de espera entre comunicados (0,25 mês)

/** Presidente abre a obra do hospital; devolve o estado e o id do projeto. */
function hospital(s: MatchState) {
  const pid = who(s, "PRESIDENT");
  const card = Object.values(s.world.cards).find((c) => c.recipientParticipantId === pid && c.definitionId === HOSPITAL_CARD_ID)!;
  const r = run(s, pid, "card.respond", { cardId: card.id, optionId: "build" });
  expect(r.result.error).toBeUndefined();
  return { state: r.state, pid, projectId: Object.keys(r.state.world.projects).at(-1)! };
}

const explain = (s: MatchState, pid: string, subjectId: string, subjectType = "project") =>
  run(s, pid, "feed.publish", { template: "EXPLAIN", subjectType, subjectId });

describe("população: estado e atualização mensal", () => {
  it("todo jogador tem personagem com confiança 50 e aprovação 50; o mundo parte neutro", () => {
    const s = startAt(1);
    expect(Object.keys(s.world.characters).sort()).toEqual([...ids].sort());
    for (const c of Object.values(s.world.characters)) {
      expect(c.trust).toBe(50);
      for (const r of REGION_IDS) expect(c.approval[r]).toBe(50);
    }
    expect(s.world.indicators).toEqual({ employment: 50, costOfLiving: 50, stability: 70 });
  });

  it("pesos dos perfis de cada região somam 1", () => {
    for (const r of REGION_IDS) {
      const sum = (POPULATION.profileWeights[r] as readonly number[]).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1, 10);
    }
  });

  it("aprovação muda devagar: 0,8 do anterior + 0,2 da avaliação", () => {
    const s0 = startAt(1);
    const s = advance(s0, 1.01);
    const c0 = s0.world.characters.p1!;
    for (const r of REGION_IDS) {
      const expected = 0.8 * 50 + 0.2 * evaluation(s0.world, c0, r);
      expect(s.world.characters.p1!.approval[r]).toBeCloseTo(expected, 1);
      expect(Math.abs(s.world.characters.p1!.approval[r] - 50)).toBeLessThan(2); // condição neutra: perto de 50
    }
    const e = ofType(s, "population.updated")[0]!;
    expect(e.visibility).toBe("PUBLIC");
    expect((e.payload as any).month).toBe(1);
  });

  it("indicadores e aprovações ficam entre 0 e 100 durante todo o mandato", () => {
    const s = advance(startAt(3), 48.5);
    expect(ofType(s, "population.updated")).toHaveLength(48);
    for (const c of Object.values(s.world.characters)) {
      expect(c.trust).toBeGreaterThanOrEqual(0);
      for (const r of REGION_IDS) {
        expect(c.approval[r]).toBeGreaterThanOrEqual(0);
        expect(c.approval[r]).toBeLessThanOrEqual(100);
      }
    }
    expect(s.scheduler.events.filter((e) => e.type === "population.update" && e.status === "PENDING")).toHaveLength(1); // mês 49, do mandato seguinte
  });

  it("é determinística: mesma semente e mesmos comandos, mesmos resultados", () => {
    const play = () => {
      const { state, pid, projectId } = hospital(startAt(5));
      const s = advance(run(advance(state, 1), pid, "feed.publish", { template: "EXPLAIN", subjectType: "project", subjectId: projectId }).state, 12);
      return JSON.stringify(ofType(s, "population.updated").map((e) => e.payload));
    };
    expect(play()).toBe(play());
  });
});

describe("medidas agradam um perfil e desagradam outro", () => {
  it("infraestrutura sobe atividade econômica (negócios) e a pressão do custo de vida (trabalho e renda)", () => {
    // Procura semente em que o projeto de infraestrutura passa nas duas casas.
    const attempt = (seed: number) => {
      let s = startAt(seed);
      s = run(s, who(s, "PRESIDENT"), "bill.propose", { sector: "INFRASTRUCTURE", region: "CENTRO_OESTE", investment: 5, durationMonths: 3 }).state;
      s = run(s, who(s, "CHAMBER"), "bill.schedule", { billId: "bill-1" }).state;
      s = advance(s, 0.76);
      if (s.world.bills["bill-1"]!.stage !== "SENATE_REVIEW") return null;
      s = run(s, who(s, "SENATE"), "bill.schedule", { billId: "bill-1" }).state;
      s = advance(s, 0.76);
      return (s.world.bills["bill-1"]!.stage as string) === "AWAITING_SANCTION" ? s : null;
    };
    let s: MatchState | null = null;
    for (let seed = 1; seed < 400 && !s; seed++) s = attempt(seed);
    expect(s).not.toBeNull();
    const before = profileScores(s!.world, "CENTRO_OESTE");
    const sanctioned = run(s!, who(s!, "PRESIDENT"), "bill.sanction", { billId: "bill-1" }).state;
    const done = advance(sanctioned, 3.01);
    const after = profileScores(done.world, "CENTRO_OESTE");
    expect(done.world.economicActivity).toBe(52); // +2 por 5 créditos
    expect(done.world.indicators.costOfLiving).toBe(51);
    expect(after.BUSINESS).toBeGreaterThan(before.BUSINESS);
    expect(after.WORK_INCOME).toBeLessThan(before.WORK_INCOME);
    expect(ofType(done, "indicator.updated").map((e) => (e.payload as any).indicator).sort()).toEqual(["costOfLiving", "economicActivity"]);
  });
});

describe("crédito por autoria", () => {
  const share = (r: { participantId: string; share: number }[], id: string) => r.find((x) => x.participantId === id)?.share ?? 0;

  it("autor 35%, executor 35%, apoiadores 30% divididos", () => {
    const r = creditShares({ authorParticipantId: "a", executorParticipantId: "e", supporters: ["s1", "s2"] });
    expect(share(r, "a")).toBeCloseTo(0.35);
    expect(share(r, "e")).toBeCloseTo(0.35);
    expect(share(r, "s1")).toBeCloseTo(0.15);
    expect(share(r, "s2")).toBeCloseTo(0.15);
    expect(r.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1);
  });

  it("acúmulo de funções soma; categoria ausente redistribui proporcionalmente", () => {
    const same = creditShares({ authorParticipantId: "a", executorParticipantId: "a", supporters: ["s"] });
    expect(share(same, "a")).toBeCloseTo(0.7);
    expect(share(same, "s")).toBeCloseTo(0.3);
    const none = creditShares({ authorParticipantId: "a", executorParticipantId: "e", supporters: [] });
    expect(share(none, "a")).toBeCloseTo(0.5);
    expect(share(none, "e")).toBeCloseTo(0.5);
    expect(creditShares({ authorParticipantId: "a", executorParticipantId: null, supporters: [] })).toEqual([{ participantId: "a", share: 1 }]);
  });

  it("obra concluída vira resultado atribuído ao executor, na região da obra", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    const region = state.world.projects[projectId]!.regionId;
    const done = tick(state, 8.01 * MONTH_REAL_MS, { ...defaultScheduledHandlers, "population.update": (s) => ({ state: s, events: [] }) });
    expect(done.world.characters[pid]!.attributed[region]).toBe(8);
    expect(done.world.characters[pid]!.lastCause!.title).toBe("Hospital regional");
    for (const other of ids.filter((i) => i !== pid)) expect(done.world.characters[other]!.attributed[region]).toBe(0);
  });
});

describe("comunicados", () => {
  it("explicar um fato favorável rende confiança, mas repetir vale cada vez menos", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    let s = state;
    const trust: number[] = [];
    for (let i = 0; i < 3; i++) {
      s = advance(s, MONTH_FRACTION);
      const r = explain(s, pid, projectId);
      expect(r.result.error).toBeUndefined();
      s = r.state;
      trust.push(s.world.characters[pid]!.trust);
    }
    expect(trust).toEqual([52, 53, 53.5]);
  });

  it("espera de 30 segundos e limite de 3 por mês de jogo", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    let s = explain(state, pid, projectId).state;
    const tooSoon = explain(s, pid, projectId);
    expect(code(tooSoon)).toBe("RATE_LIMITED");
    expect(tooSoon.result.error!.message).toContain("segundos");
    s = explain(advance(s, MONTH_FRACTION), pid, projectId).state;
    s = explain(advance(s, MONTH_FRACTION), pid, projectId).state;
    const fourth = explain(advance(s, MONTH_FRACTION), pid, projectId);
    expect(code(fourth)).toBe("RATE_LIMITED");
    expect(fourth.result.error!.message).toContain("por mês");
    // No mês seguinte volta a valer.
    expect(explain(advance(s, 1), pid, projectId).result.accepted).toBe(true);
  });

  it("só fala por um fato quem participou dele, e só de fatos públicos", () => {
    const { state, projectId } = hospital(startAt(2));
    expect(code(explain(state, who(state, "CHAMBER"), projectId))).toBe("FORBIDDEN");
    const card = Object.values(state.world.cards)[0]!;
    // Carta é privada: não existe como assunto de comunicado.
    expect(code(run(state, who(state, "PRESIDENT"), "feed.publish", { template: "EXPLAIN", subjectType: "project", subjectId: card.id }))).toBe("INVALID_PAYLOAD");
    expect(code(run(state, who(state, "PRESIDENT"), "feed.publish", { template: "EXPLAIN", subjectType: "project", subjectId: "nada" }))).toBe("INVALID_PAYLOAD");
    expect(code(run(state, who(state, "PRESIDENT"), "feed.publish", { template: "EXPLAIN", subjectType: "project", subjectId: projectId, texto: "x" }))).toBe("INVALID_PAYLOAD");
  });

  it("explicar não apaga resultado ruim: obra cancelada não rende confiança", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    const cancelled = run(state, pid, "project.cancel", { projectId }).state;
    const r = explain(cancelled, pid, projectId);
    expect(r.result.accepted).toBe(true);
    expect(r.state.world.characters[pid]!.trust).toBe(50);
    expect(ofType(r.state, "feed.created").at(-1)!.payload).toMatchObject({ text: expect.stringContaining("não mudou") });
  });
});

describe("promessas", () => {
  const promise = (s: MatchState, pid: string, subjectId: string, deadlineMonths: number, subjectType = "project") =>
    run(s, pid, "feed.publish", { template: "PROMISE", subjectType, subjectId, deadlineMonths });

  it("cumprida dentro do prazo: confiança sobe e a notícia elogia", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    let s = promise(state, pid, projectId, 12).state;
    expect(Object.values(s.world.promises)[0]!.status).toBe("PENDING");
    s = advance(s, 8.01);
    const p = Object.values(s.world.promises)[0]!;
    expect(p.status).toBe("KEPT");
    expect(s.world.characters[pid]!.trust).toBe(50 + COMMUNICATION.promiseKeptTrust);
    expect(s.world.characters[pid]!.promisesKept).toBe(1);
    expect(ofType(s, "promise.kept")).toHaveLength(1);
    expect(ofType(s, "feed.created").some((e) => (e.payload as any).category === "PRAISE")).toBe(true);
  });

  it("descumprida pelo prazo: confiança cai, uma única vez", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    let s = promise(state, pid, projectId, 3).state;
    s = advance(s, 3.01);
    expect(Object.values(s.world.promises)[0]!.status).toBe("BROKEN");
    expect(s.world.characters[pid]!.trust).toBe(50 + COMMUNICATION.promiseBrokenTrust);
    const again = settlePromises(s, s.clock.gameTimeMs + GAME_MONTH_MS);
    expect(again.events).toHaveLength(0);
    s = advance(s, 12);
    expect(ofType(s, "promise.broken")).toHaveLength(1);
    expect(s.world.characters[pid]!.promisesBroken).toBe(1);
  });

  it("cancelar a obra quebra a promessa na hora", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    const s = run(promise(state, pid, projectId, 12).state, pid, "project.cancel", { projectId }).state;
    expect(Object.values(s.world.promises)[0]!.status).toBe("BROKEN");
    expect(s.world.characters[pid]!.trust).toBe(40);
  });

  it("promessa de lei: quebra quando o projeto é arquivado", () => {
    let s = startAt(2);
    const eco = who(s, "PRESIDENT");
    s = run(s, eco, "bill.propose", { sector: "HEALTH", region: "NORTE", investment: 5, durationMonths: 3 }).state;
    s = promise(s, eco, "bill-1", 6, "bill").state;
    s = advance(s, 2.01); // Câmara não pautou: arquivado
    expect(s.world.bills["bill-1"]!.stage).toBe("ARCHIVED");
    expect(Object.values(s.world.promises)[0]!.status).toBe("BROKEN");
  });

  it("limites: prazo obrigatório, uma promessa por fato, no máximo 3 em aberto, só o que está em andamento", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    expect(code(run(state, pid, "feed.publish", { template: "PROMISE", subjectType: "project", subjectId: projectId }))).toBe("INVALID_PAYLOAD");
    const first = promise(state, pid, projectId, 12);
    expect(first.result.accepted).toBe(true);
    expect(code(promise(advance(first.state, MONTH_FRACTION), pid, projectId, 6))).toBe("INVALID_TRANSITION");

    // Gabinete com 3 promessas abertas não aceita a quarta.
    const full = {
      ...first.state,
      world: {
        ...first.state.world,
        promises: Object.fromEntries(
          [1, 2, 3].map((n) => [`promise-x${n}`, { id: `promise-x${n}`, authorParticipantId: pid, kind: "PROJECT_DONE", subjectId: `s${n}`, title: "t", madeAtMs: 0, deadlineMs: 1e15, status: "PENDING" }]),
        ),
      },
    } as MatchState;
    const blocked = promise(advance(full, MONTH_FRACTION), pid, projectId, 6);
    expect(code(blocked)).toBe("INVALID_TRANSITION");

    const done = advance(state, 8.01);
    expect(code(promise(done, pid, projectId, 6))).toBe("INVALID_TRANSITION"); // obra já concluída
  });
});

describe("reações e informação oculta", () => {
  it("reações citam fatos e pesquisas que existem nos eventos", () => {
    const { state, pid, projectId } = hospital(startAt(2));
    const region = state.world.projects[projectId]!.regionId;
    // Resultado atribuído grande: a aprovação do Presidente se move o bastante para virar notícia.
    const boosted: MatchState = {
      ...state,
      world: {
        ...state.world,
        characters: {
          ...state.world.characters,
          [pid]: { ...state.world.characters[pid]!, attributed: { ...state.world.characters[pid]!.attributed, [region]: 40 }, lastCause: { title: "Hospital regional", sourceType: "project", sourceId: projectId } },
        },
      },
    };
    const s = advance(boosted, 8);
    const polls = ofType(s, "feed.created").filter((e) => (e.payload as any).source?.type === "population");
    expect(polls.length).toBeGreaterThan(0);
    const months = new Set(ofType(s, "population.updated").map((e) => `month-${(e.payload as any).month}`));
    for (const e of polls) {
      const p = e.payload as any;
      expect(months.has(p.source.id)).toBe(true); // a pesquisa do mês existe
      expect(p.text).toContain("Hospital regional"); // o fato que gerou o crédito
      expect(p.text).toMatch(/prioriza .+ na região/); // modelo por perfil, sem estereótipo regional
    }
    expect(s.world.projects[projectId]).toBeDefined();
  });

  it("sem fatos novos, a população não gera pesquisas repetitivas", () => {
    const s = advance(startAt(2), 24);
    // O único fato contínuo sem jogadores é o investimento dos governos regionais virtuais.
    // Toda reação publicada precisa vir depois de uma mudança real de serviços.
    const reactions = ofType(s, "feed.created").filter((e) => (e.payload as any).source?.type === "population");
    for (const r of reactions) {
      expect(ofType(s, "region.updated").some((e) => e.sequence < r.sequence && (e.payload as any).cause?.type === "governor")).toBe(true);
    }
    // E não a cada mês: no máximo uma a cada dois meses por personagem.
    expect(reactions.length).toBeLessThanOrEqual((24 / 2) * Object.keys(s.world.characters).length);
  });

  it("o feed e a população não revelam cartas privadas antes de o jogador agir", () => {
    const s = advance(startAt(2), 1.5);
    const pid = who(s, "PRESIDENT");
    expect(ofType(s, "card.delivered").length).toBeGreaterThan(0);
    const outsider = who(s, "CHAMBER");
    const visible = projectSnapshot(s, outsider).events;
    expect(visible.some((e) => e.type === "card.delivered")).toBe(false);
    const publicText = JSON.stringify(visible.filter((e) => e.type === "feed.created" || e.type === "population.updated"));
    expect(publicText).not.toContain("Hospital regional");
    expect(publicText).not.toContain(Object.values(s.world.cards).find((c) => c.recipientParticipantId === pid)!.id);
  });
});

describe("avaliação", () => {
  it("região é avaliada pelos perfis dela: serviços melhores sobem a nota onde esse perfil pesa mais", () => {
    const s = startAt(1);
    const better = { ...s.world, regions: { ...s.world.regions, NORTE: { publicServices: 90 }, SUL: { publicServices: 90 } } };
    expect(regionConditions(better, "NORTE")).toBeGreaterThan(regionConditions(s.world, "NORTE"));
    // NORTE dá peso 0,30 a serviços; SUDESTE, 0,20: mesmo ganho nacional, ganho regional distinto.
    const gainNorte = regionConditions(better, "NORTE") - regionConditions(s.world, "NORTE");
    const gainSudeste = regionConditions(better, "SUDESTE") - regionConditions(s.world, "SUDESTE");
    expect(gainNorte).toBeGreaterThan(gainSudeste);
  });
});
