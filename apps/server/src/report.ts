import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { GAME_MONTH_MS } from "@republica/config";
import { FEEDBACK_QUESTIONS, type GameEvent, type Office } from "@republica/contracts";
import { parseBackup } from "./backup";
import type { FeedbackRecord, RoomRecord } from "./repository";
import { storageFromEnv } from "./storage";

/**
 * Relatório de playtest (05-PLANO, "Primeiro teste com amigos"): lê o log de eventos de uma partida
 * e mede ritmo, atividade, clareza e resultado por jogador. Só leitura; roda no servidor com
 * DATABASE_URL ou sobre um arquivo de `npm run backup`.
 */

export const OFFICE_NAMES: Record<Office, string> = {
  PRESIDENT: "Presidente",
  CHAMBER: "Pres. da Câmara",
  SENATE: "Pres. do Senado",
  COURT: "Pres. do STF",
  ECONOMY: "Min. da Economia",
  PUBLIC_SERVICES: "Min. dos Serviços",
  GOVERNOR_NORTE: "Gov. Norte",
  GOVERNOR_NORDESTE: "Gov. Nordeste",
  GOVERNOR_CENTRO_OESTE: "Gov. Centro-Oeste",
  GOVERNOR_SUDESTE: "Gov. Sudeste",
  GOVERNOR_SUL: "Gov. Sul",
};

export interface PlayerReport {
  participantId: string;
  name: string;
  bot: boolean;
  /** Cargos ocupados, na ordem (muda depois da eleição). */
  offices: string[];
  humanActions: number;
  agentActions: number;
  topActions: [string, number][];
  /** Comandos recusados pelo servidor, por motivo (só os do próprio jogador). */
  rejected: Record<string, number>;
  /** Maior intervalo, em meses de jogo, sem nenhuma ação própria (humano). */
  longestIdleMonths: number;
  /** Fração dos meses com ao menos uma ação própria. */
  activeMonthsShare: number;
  cardsDelivered: number;
  cardsResponded: number;
  cardsExpired: number;
  projectsCompleted: number;
  /** Vezes em que um agente assumiu por ausência (desconexão). */
  takeovers: number;
  approval: { first: number; last: number; min: number; max: number } | null;
}

export interface MatchReport {
  code: string;
  status: RoomRecord["status"];
  months: number;
  term: number;
  ended: { reason: string; verdict: unknown } | null;
  hasActionLog: boolean;
  players: PlayerReport[];
  bills: Record<string, number>;
  crises: { started: number; resolved: number };
  projectsCompleted: number;
  pauses: Record<string, number>;
  /** Cartas novas + crises por mês de jogo, para medir a carga de alertas. */
  promptsPerMonth: number;
  indicators: { name: string; first: number; last: number }[];
  continuation: { opened: number; decisions: string[] };
}

type P = Record<string, unknown>;
const payload = (e: GameEvent): P => (e.payload ?? {}) as P;
const round1 = (n: number) => Math.round(n * 10) / 10;
const inc = (o: Record<string, number>, k: string, by = 1) => void (o[k] = (o[k] ?? 0) + by);

export function analyzeRoom(room: RoomRecord): MatchReport | null {
  const m = room.match;
  if (!m) return null;
  const events = m.events;
  const endMs = Math.max(m.clock.gameTimeMs, events.at(-1)?.gameTimeMs ?? 0);
  const months = endMs / GAME_MONTH_MS;
  const names = new Map(room.participants.map((p) => [p.id, p.displayName]));
  const bots = new Set(room.participants.filter((p) => p.bot).map((p) => p.id));
  const ids = Object.keys(m.world.characters).sort();

  const players = new Map<string, PlayerReport & { actionTimes: number[]; types: Record<string, number>; approvals: number[] }>();
  for (const id of ids) {
    players.set(id, {
      participantId: id,
      name: names.get(id) ?? id.slice(0, 8),
      bot: bots.has(id) || m.bots?.[id] === true,
      offices: [],
      humanActions: 0,
      agentActions: 0,
      topActions: [],
      rejected: {},
      longestIdleMonths: 0,
      activeMonthsShare: 0,
      cardsDelivered: 0,
      cardsResponded: 0,
      cardsExpired: 0,
      projectsCompleted: 0,
      takeovers: 0,
      approval: null,
      actionTimes: [],
      types: {},
      approvals: [],
    });
  }
  const recipient = (e: GameEvent) => players.get(e.audienceIds[0] ?? "");

  const bills: Record<string, number> = {};
  const pauses: Record<string, number> = {};
  const crises = { started: 0, resolved: 0 };
  let projectsCompleted = 0;
  let prompts = 0;
  let hasActionLog = false;
  let ended: MatchReport["ended"] = null;
  const indicatorFirst: Record<string, number> = {};
  const indicatorLast: Record<string, number> = {};
  const continuation = { opened: 0, decisions: [] as string[] };

  for (const e of events) {
    const p = payload(e);
    switch (e.type) {
      case "command.accepted": {
        hasActionLog = true;
        const pl = players.get(String(p["actorParticipantId"]));
        if (!pl) break;
        if (p["byAgent"] === true) pl.agentActions++;
        else {
          pl.humanActions++;
          pl.actionTimes.push(e.gameTimeMs);
          inc(pl.types, String(p["commandType"]));
        }
        break;
      }
      case "office.assigned": {
        const occ = p["occupant"] as { kind?: string; participantId?: string } | undefined;
        const pl = occ?.kind === "HUMAN" ? players.get(occ.participantId ?? "") : undefined;
        const name = OFFICE_NAMES[p["office"] as Office] ?? String(p["office"]);
        if (pl && pl.offices.at(-1) !== name) pl.offices.push(name);
        break;
      }
      case "card.delivered": {
        prompts++;
        const pl = recipient(e);
        if (pl) pl.cardsDelivered++;
        break;
      }
      case "card.responded": {
        const pl = recipient(e);
        if (pl) pl.cardsResponded++;
        break;
      }
      case "card.expired": {
        const pl = recipient(e);
        if (pl) pl.cardsExpired++;
        break;
      }
      case "project.completed": {
        projectsCompleted++;
        const pl = players.get(String(p["executorParticipantId"] ?? ""));
        if (pl) pl.projectsCompleted++;
        break;
      }
      case "agent.took_over": {
        const pl = players.get(String(p["participantId"]));
        if (pl && p["bot"] !== true) pl.takeovers++;
        break;
      }
      case "population.updated": {
        for (const c of (p["characters"] as { participantId: string; approval: number }[] | undefined) ?? []) {
          players.get(c.participantId)?.approvals.push(c.approval);
        }
        for (const [k, v] of Object.entries((p["indicators"] as Record<string, number> | undefined) ?? {})) {
          if (typeof v !== "number") continue;
          indicatorFirst[k] ??= v;
          indicatorLast[k] = v;
        }
        break;
      }
      case "crisis.started":
        crises.started++;
        prompts++;
        break;
      case "crisis.resolved":
        crises.resolved++;
        break;
      case "clock.paused":
        inc(pauses, String(p["reason"] ?? "VOTE"));
        break;
      case "continuation.opened":
        continuation.opened++;
        break;
      case "continuation.decided":
        continuation.decisions.push(String(p["decision"]));
        break;
      case "match.ended":
        ended = { reason: String(p["reason"]), verdict: p["verdict"] ?? null };
        break;
      default:
        if (e.type.startsWith("bill.")) inc(bills, e.type.slice(5));
    }
  }

  // Recusas: recibos guardam o resultado; agentes usam commandId "agent-…".
  for (const [key, receipt] of Object.entries(m.receipts)) {
    const sep = key.indexOf(":");
    const actor = key.slice(0, sep);
    const commandId = key.slice(sep + 1);
    const pl = players.get(actor);
    if (!pl || commandId.startsWith("agent-") || receipt.result.accepted) continue;
    inc(pl.rejected, receipt.result.error?.code ?? "UNKNOWN");
  }

  const totalMonths = Math.max(1, Math.ceil(months));
  for (const pl of players.values()) {
    const times = [0, ...pl.actionTimes, endMs];
    let gap = 0;
    for (let i = 1; i < times.length; i++) gap = Math.max(gap, (times[i]! - times[i - 1]!) / GAME_MONTH_MS);
    pl.longestIdleMonths = round1(gap);
    pl.activeMonthsShare = new Set(pl.actionTimes.map((t) => Math.floor(t / GAME_MONTH_MS))).size / totalMonths;
    pl.topActions = Object.entries(pl.types).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const a = pl.approvals;
    pl.approval = a.length > 0 ? { first: round1(a[0]!), last: round1(a.at(-1)!), min: round1(Math.min(...a)), max: round1(Math.max(...a)) } : null;
  }

  return {
    code: room.code,
    status: room.status,
    months: round1(months),
    term: m.world.election.term,
    ended,
    hasActionLog,
    players: [...players.values()].map(({ actionTimes: _t, types: _y, approvals: _a, ...rest }) => rest),
    bills,
    crises,
    projectsCompleted,
    pauses,
    promptsPerMonth: round1(prompts / Math.max(1, months)),
    indicators: Object.keys(indicatorFirst).sort().map((name) => ({ name, first: round1(indicatorFirst[name]!), last: round1(indicatorLast[name]!) })),
    continuation,
  };
}

// ---------------------------------------------------------------- texto

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtCounts = (o: Record<string, number>, none = "nenhum") =>
  Object.entries(o).length === 0 ? none :Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ");

export function formatReport(r: MatchReport): string {
  const L: string[] = [];
  L.push(`Sala ${r.code} · ${r.status} · ${r.months} meses de jogo · mandato ${r.term}`);
  if (r.ended) L.push(`Encerrada: ${r.ended.reason}${r.ended.verdict ? ` (${JSON.stringify(r.ended.verdict)})` : ""}`);
  if (!r.hasActionLog) L.push("Aviso: partida sem registro de ações (anterior a esta versão). Atividade e ociosidade ficam zeradas.");
  L.push("");
  L.push("JOGADORES");
  for (const p of r.players) {
    const who = `${p.name}${p.bot ? " [bot]" : ""} — ${p.offices.join(" → ") || "sem cargo"}`;
    L.push(`- ${who}`);
    if (p.bot) {
      L.push(`    agente: ${p.agentActions} ações · cartas ${p.cardsResponded}/${p.cardsDelivered} respondidas, ${p.cardsExpired} expiradas`);
    } else {
      L.push(`    ações: ${p.humanActions} próprias, ${p.agentActions} do agente (assumiu ${p.takeovers}x por ausência)`);
      L.push(`    ritmo: maior tempo parado ${p.longestIdleMonths} meses · agiu em ${pct(p.activeMonthsShare)} dos meses`);
      L.push(`    cartas: ${p.cardsResponded}/${p.cardsDelivered} respondidas, ${p.cardsExpired} expiradas`);
      L.push(`    mais usadas: ${p.topActions.map(([t, n]) => `${t} ${n}`).join(", ") || "nenhuma"}`);
      L.push(`    recusadas pelo jogo: ${fmtCounts(p.rejected)}`);
    }
    if (p.approval) L.push(`    aprovação: ${p.approval.first} → ${p.approval.last} (mín ${p.approval.min}, máx ${p.approval.max})`);
    if (p.projectsCompleted > 0) L.push(`    obras entregues: ${p.projectsCompleted}`);
  }
  L.push("");
  L.push("PARTIDA");
  L.push(`- leis: ${fmtCounts(r.bills, "nenhuma movimentação")}`);
  L.push(`- crises: ${r.crises.started} começaram, ${r.crises.resolved} resolvidas · obras concluídas: ${r.projectsCompleted}`);
  L.push(`- carga: ${r.promptsPerMonth} cartas/crises novas por mês de jogo`);
  L.push(`- pausas: ${fmtCounts(r.pauses, "nenhuma")}`);
  if (r.continuation.opened > 0) L.push(`- continuidade: ${r.continuation.opened} votação(ões), decisões: ${r.continuation.decisions.join(", ") || "pendente"}`);
  if (r.indicators.length > 0) {
    L.push(`- indicadores: ${r.indicators.map((i) => `${i.name} ${i.first}→${i.last}`).join(" · ")}`);
  }
  return L.join("\n");
}

export function formatRoomList(rooms: RoomRecord[]): string {
  if (rooms.length === 0) return "Nenhuma sala.";
  return rooms
    .map((r) => {
      const months = r.match ? Math.round((r.match.clock.gameTimeMs / GAME_MONTH_MS) * 10) / 10 : 0;
      const humans = r.participants.filter((p) => !p.bot).length;
      const botCount = r.participants.length - humans;
      return `${r.code}  ${r.status.padEnd(6)}  ${String(months).padStart(5)} meses  ${humans} pessoa(s)${botCount ? ` + ${botCount} bot(s)` : ""}`;
    })
    .join("\n");
}

// ---------------------------------------------------------------- questionário

/** Respostas ao questionário: distribuição por pergunta e comentários, com nome, cargo e mês. */
export function formatFeedback(list: readonly FeedbackRecord[]): string {
  if (list.length === 0) return "QUESTIONÁRIO\n- nenhuma resposta";
  const L: string[] = [`QUESTIONÁRIO (${list.length} resposta${list.length === 1 ? "" : "s"})`];
  for (const q of FEEDBACK_QUESTIONS) {
    const counts = q.options.map(() => 0);
    for (const f of list) {
      const v = f.answers[q.id];
      if (v !== undefined && counts[v] !== undefined) counts[v]++;
    }
    const total = counts.reduce((a, b) => a + b, 0);
    L.push(`- ${q.text} ${total === 0 ? "sem respostas" : q.options.map((o, i) => `${o} ${counts[i]}`).join(" · ")}`);
  }
  const comments = list.filter((f) => f.comment.trim() !== "");
  if (comments.length > 0) {
    L.push("Comentários:");
    for (const f of comments) {
      const office = f.office ? OFFICE_NAMES[f.office as Office] ?? f.office : "sem cargo";
      L.push(`  "${f.comment}" — ${f.displayName} (${office}, mês ${f.gameMonth})`);
    }
  }
  return L.join("\n");
}

// ---------------------------------------------------------------- linha de comando

async function cli(): Promise<void> {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf("--file");
  const file = fileIdx >= 0 ? args[fileIdx + 1] : undefined;
  const asJson = args.includes("--json");
  const code = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--file")?.toUpperCase();

  let rooms: RoomRecord[];
  let feedback: FeedbackRecord[];
  if (file) {
    const backup = parseBackup(await readFile(file, "utf8"));
    rooms = backup.rooms;
    feedback = backup.feedback ?? [];
  } else {
    const storage = await storageFromEnv();
    if (storage.kind !== "postgres") {
      console.error("Defina DATABASE_URL ou use --file <backup.json>.");
      process.exit(2);
    }
    try {
      rooms = await storage.repo.readAll();
      feedback = await storage.repo.readFeedback();
    } finally {
      await storage.repo.close?.();
    }
  }

  if (!code) {
    if (args.includes("--feedback")) {
      // Questionários de todas as salas, inclusive as já removidas da memória.
      const codes = [...new Set(feedback.map((f) => f.roomCode))];
      if (asJson) console.log(JSON.stringify(feedback, null, 2));
      else for (const c of codes) console.log(`Sala ${c}\n${formatFeedback(feedback.filter((f) => f.roomCode === c))}\n`);
      if (codes.length === 0) console.log("Nenhuma resposta ao questionário.");
      return;
    }
    console.log(formatRoomList(rooms));
    console.log(`\nquestionários respondidos: ${feedback.length}`);
    console.log("uso: npm run report -- <CÓDIGO> [--json] [--file backup.json]  ·  npm run report -- --feedback");
    return;
  }
  const mine = feedback.filter((f) => f.roomCode === code);
  const room = rooms.find((r) => r.code === code);
  if (!room) {
    if (mine.length > 0) {
      console.log(`Sala ${code} já foi removida; só o questionário ficou guardado.\n`);
      console.log(asJson ? JSON.stringify(mine, null, 2) : formatFeedback(mine));
      return;
    }
    console.error(`Sala ${code} não encontrada.`);
    process.exit(1);
  }
  const report = analyzeRoom(room);
  if (!report) {
    console.log(`Sala ${code} ainda está no lobby: não há partida para analisar.`);
    return;
  }
  console.log(asJson ? JSON.stringify({ ...report, feedback: mine }, null, 2) : `${formatReport(report)}\n\n${formatFeedback(mine)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
