import { pathToFileURL } from "node:url";
import { DEFAULT_MATCH_CONFIG, GAME_MONTH_MS, type MatchConfig } from "@republica/config";
import {
  applyAgents,
  cabinetOf,
  defaultCommands,
  defaultScheduledHandlers,
  nationalSummary,
  objectiveProgress,
  servicesAverage,
  startMatch,
  tick,
  type MatchState,
} from "@republica/engine";

/**
 * Simulador de balanceamento: joga partidas inteiras só com bots, em várias sementes, e resume
 * tesouro, leis, obras, crises, influência, objetivos e indicadores. Nada é salvo; serve para
 * ajustar números de `@republica/config` com dados em vez de palpite.
 *
 *   npm run simulate -- [--runs 20] [--players 6] [--months 52] [--seed 1] [--json]
 */

export interface SimOptions {
  seed: number;
  players: number;
  months: number;
  config?: MatchConfig;
}

export interface RunStats {
  seed: number;
  months: number;
  status: string;
  treasury: { min: number; end: number; monthsBelow10: number };
  bills: { proposed: number; enacted: number; rejected: number; vetoed: number; archived: number; programsDone: number };
  projectsCompleted: number;
  /** Disputas decididas e quantas um jogador (bot) venceu contra o candidato virtual. */
  elections: { races: number; humanWins: number; byOffice: Record<string, number> };
  /** Ministérios ocupados no fim, quantos com indicado de partido, e nomeações no total. */
  cabinet: { filled: number; fromParties: number; appointments: number };
  crises: { started: number; ended: number };
  influence: { min: number; avg: number; max: number };
  /** Personagens com objetivo pessoal completo (100%) no fim, por objetivo. */
  objectives: Record<string, { total: number; done: number }>;
  services: { start: number; end: number };
  indicators: { economicActivity: number; employment: number; costOfLiving: number; stability: number };
  verdict: string;
}

const STEPS_PER_MONTH = 4;
const round1 = (n: number) => Math.round(n * 10) / 10;
const credits = (cents: number) => round1(cents / 100);

/** Uma partida só de bots, avançando o relógio em quartos de mês e deixando os agentes agirem a cada passo. */
export function simulateMatch(opts: SimOptions): { state: MatchState; stats: RunStats } {
  const ids = Array.from({ length: opts.players }, (_, i) => `bot-${i + 1}`);
  // Dois partidos, para exercitar coalizão: metade base do governo, metade oposição.
  const half = Math.ceil(ids.length / 2);
  const parties = [
    { id: "base", sigla: "BASE", opposition: false, memberIds: ids.slice(0, half) },
    { id: "opos", sigla: "OPOS", opposition: true, memberIds: ids.slice(half) },
  ];
  let s: MatchState = startMatch({ matchId: `sim-${opts.seed}`, seed: opts.seed, participantIds: ids, config: opts.config ?? DEFAULT_MATCH_CONFIG, botIds: ids, parties }).state;
  const servicesStart = servicesAverage(s.world);
  const realStep = GAME_MONTH_MS / s.clock.speedMultiplier / STEPS_PER_MONTH;
  let minTreasury = s.world.treasury;
  let monthsBelow10 = 0;
  for (let m = 0; m < opts.months && s.status === "ACTIVE"; m++) {
    for (let i = 0; i < STEPS_PER_MONTH && s.status === "ACTIVE"; i++) s = applyAgents(tick(s, realStep, defaultScheduledHandlers), defaultCommands);
    minTreasury = Math.min(minTreasury, s.world.treasury);
    if (s.world.treasury < 10 * 100) monthsBelow10++;
  }

  const count = (type: string) => s.events.filter((e) => e.type === type).length;
  const w = s.world;
  const influences = ids.map((id) => w.characters[id]!.influence);
  const objectives: RunStats["objectives"] = {};
  for (const id of ids) {
    const obj = w.characters[id]!.objective ?? "NONE";
    const o = (objectives[obj] ??= { total: 0, done: 0 });
    o.total++;
    if (objectiveProgress(w, id) >= 100) o.done++;
  }
  const national = nationalSummary(w);
  const elections: RunStats["elections"] = { races: 0, humanWins: 0, byOffice: {} };
  for (const e of s.events) {
    if (e.type !== "election.closed") continue;
    for (const r of (e.payload as { races: { office: string; winner: { kind: string } }[] }).races) {
      elections.races++;
      const won = r.winner.kind === "HUMAN" ? 1 : 0;
      elections.humanWins += won;
      elections.byOffice[r.office] = (elections.byOffice[r.office] ?? 0) + won;
    }
  }
  const stats: RunStats = {
    seed: opts.seed,
    months: round1(s.clock.gameTimeMs / GAME_MONTH_MS),
    status: s.status,
    treasury: { min: credits(minTreasury), end: credits(w.treasury), monthsBelow10 },
    bills: {
      proposed: count("bill.proposed"),
      enacted: Object.values(w.bills).filter((b) => b.stage === "ENACTED").length,
      rejected: Object.values(w.bills).filter((b) => b.stage === "REJECTED").length,
      vetoed: count("bill.vetoed"),
      archived: count("bill.archived"),
      programsDone: Object.values(w.bills).filter((b) => b.program?.status === "DONE").length,
    },
    projectsCompleted: count("project.completed"),
    elections,
    cabinet: (() => {
      const ministers = Object.values(cabinetOf(w).ministers);
      return {
        filled: ministers.filter(Boolean).length,
        fromParties: ministers.filter((m) => m?.partyId).length,
        appointments: count("minister.appointed"),
      };
    })(),
    crises: { started: count("crisis.started"), ended: Object.values(w.crises).filter((c) => c.status === "ENDED").length },
    influence: { min: Math.min(...influences), avg: round1(influences.reduce((a, b) => a + b, 0) / influences.length), max: Math.max(...influences) },
    objectives,
    services: { start: round1(servicesStart), end: national.servicesAverage },
    indicators: {
      economicActivity: round1(national.indicators.economicActivity),
      employment: round1(national.indicators.employment),
      costOfLiving: round1(national.indicators.costOfLiving),
      stability: round1(national.indicators.stability),
    },
    verdict: national.verdict,
  };
  return { state: s, stats };
}

export interface Aggregate {
  runs: number;
  players: number;
  months: number;
  /** Para cada métrica numérica: média, mínimo e máximo entre as partidas. */
  metrics: Record<string, { avg: number; min: number; max: number }>;
  objectives: Record<string, { total: number; done: number }>;
  verdicts: Record<string, number>;
  statuses: Record<string, number>;
}

function flatten(prefix: string, v: unknown, out: Record<string, number>): void {
  if (typeof v === "number") out[prefix] = v;
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) flatten(prefix ? `${prefix}.${k}` : k, x, out);
}

export function aggregate(runs: RunStats[], players: number, months: number): Aggregate {
  const series: Record<string, number[]> = {};
  const objectives: Aggregate["objectives"] = {};
  const verdicts: Record<string, number> = {};
  const statuses: Record<string, number> = {};
  for (const r of runs) {
    const flat: Record<string, number> = {};
    const { seed: _s, objectives: obj, verdict, status, ...numeric } = r;
    flatten("", numeric, flat);
    for (const [k, v] of Object.entries(flat)) (series[k] ??= []).push(v);
    for (const [k, o] of Object.entries(obj)) {
      const t = (objectives[k] ??= { total: 0, done: 0 });
      t.total += o.total;
      t.done += o.done;
    }
    verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
    statuses[status] = (statuses[status] ?? 0) + 1;
  }
  const metrics: Aggregate["metrics"] = {};
  for (const [k, xs] of Object.entries(series)) {
    metrics[k] = { avg: round1(xs.reduce((a, b) => a + b, 0) / xs.length), min: Math.min(...xs), max: Math.max(...xs) };
  }
  return { runs: runs.length, players, months, metrics, objectives, verdicts, statuses };
}

const LABELS: Record<string, string> = {
  months: "meses jogados",
  "treasury.min": "tesouro mínimo (créditos)",
  "treasury.end": "tesouro no fim",
  "treasury.monthsBelow10": "meses com tesouro < 10",
  "bills.proposed": "projetos protocolados",
  "bills.enacted": "leis sancionadas",
  "bills.rejected": "projetos rejeitados",
  "bills.vetoed": "vetos",
  "bills.archived": "arquivados (sem pauta/sanção)",
  "bills.programsDone": "programas de lei concluídos",
  projectsCompleted: "obras concluídas",
  "elections.races": "disputas eleitorais",
  "elections.humanWins": "vencidas por jogador",
  "elections.byOffice.PRESIDENT": "  vitória Presidência",
  "elections.byOffice.CHAMBER": "  vitória Câmara",
  "elections.byOffice.SENATE": "  vitória Senado",
  "elections.byOffice.COURT": "  vitória STF",
  "elections.byOffice.ECONOMY": "  vitória Economia",
  "elections.byOffice.PUBLIC_SERVICES": "  vitória Serviços",
  "elections.byOffice.GOVERNOR_NORTE": "  vitória Gov. Norte",
  "elections.byOffice.GOVERNOR_NORDESTE": "  vitória Gov. Nordeste",
  "elections.byOffice.GOVERNOR_CENTRO_OESTE": "  vitória Gov. Centro-Oeste",
  "elections.byOffice.GOVERNOR_SUDESTE": "  vitória Gov. Sudeste",
  "elections.byOffice.GOVERNOR_SUL": "  vitória Gov. Sul",
  "cabinet.filled": "ministérios ocupados (fim)",
  "cabinet.fromParties": "  com indicado de partido",
  "cabinet.appointments": "nomeações de ministro",
  "crises.started": "crises",
  "crises.ended": "crises encerradas",
  "influence.min": "influência mínima",
  "influence.avg": "influência média",
  "influence.max": "influência máxima",
  "services.start": "serviços (início)",
  "services.end": "serviços (fim)",
  "indicators.economicActivity": "atividade econômica",
  "indicators.employment": "emprego",
  "indicators.costOfLiving": "custo de vida",
  "indicators.stability": "estabilidade",
};

export function formatAggregate(a: Aggregate): string {
  const L: string[] = [];
  L.push(`${a.runs} partidas · ${a.players} bots · ${a.months} meses`);
  L.push("");
  L.push(`${"métrica".padEnd(32)}${"média".padStart(8)}${"mín".padStart(8)}${"máx".padStart(8)}`);
  for (const [k, m] of Object.entries(a.metrics)) {
    L.push(`${(LABELS[k] ?? k).padEnd(32)}${String(m.avg).padStart(8)}${String(m.min).padStart(8)}${String(m.max).padStart(8)}`);
  }
  L.push("");
  L.push(`objetivos cumpridos: ${Object.entries(a.objectives).map(([k, o]) => `${k} ${o.done}/${o.total}`).join(" · ")}`);
  L.push(`veredito: ${Object.entries(a.verdicts).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  L.push(`status: ${Object.entries(a.statuses).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  L.push("");
  L.push("Bots jogam no modo simples (sem apoio, emenda, promessa ou esquema). Humanos tendem a mais ação.");
  return L.join("\n");
}

function arg(args: string[], name: string, fallback: number): number {
  const i = args.indexOf(`--${name}`);
  const v = i >= 0 ? Number(args[i + 1]) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

function cli(): void {
  const args = process.argv.slice(2);
  const runs = arg(args, "runs", 20);
  const players = arg(args, "players", 6);
  const months = arg(args, "months", 52);
  const first = arg(args, "seed", 1);
  if (players < DEFAULT_MATCH_CONFIG.minHumans || players > DEFAULT_MATCH_CONFIG.maxHumans) {
    console.error(`--players deve ficar entre ${DEFAULT_MATCH_CONFIG.minHumans} e ${DEFAULT_MATCH_CONFIG.maxHumans}.`);
    process.exit(2);
  }
  const stats: RunStats[] = [];
  for (let i = 0; i < runs; i++) stats.push(simulateMatch({ seed: first + i, players, months }).stats);
  const agg = aggregate(stats, players, months);
  console.log(args.includes("--json") ? JSON.stringify({ aggregate: agg, runs: stats }, null, 2) : formatAggregate(agg));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cli();
