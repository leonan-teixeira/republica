import { GAME_MONTH_MS } from "@republica/config";
import type { GameEvent } from "@republica/contracts";
import { selectCases } from "./integrity";
import { selectElection } from "./election";
import { selectSession } from "./session";
import { formatCredits, type WorldView } from "./world";

export type AlertLevel = "info" | "warn" | "critical";

export interface Alert {
  key: string;
  level: AlertLevel;
  text: string;
}

const LOW_TREASURY_CENTS = 1500;

/**
 * Alertas moderados, derivados só do que o jogador vê. Nada aqui vem de evento privado de
 * outra pessoa, então não revela segredo a terceiros.
 */
export function buildAlerts(
  events: readonly GameEvent[],
  world: WorldView,
  participantId: string,
  gameTimeMs: number,
  paused: boolean,
  endsAtGameTimeMs: number | null,
): Alert[] {
  const out: Alert[] = [];
  const session = selectSession(events);
  const el = selectElection(events);

  if (session.ended) return [{ key: "ended", level: "critical", text: "A partida terminou. Veja o resumo final." }];
  if (paused) out.push({ key: "paused", level: "info", text: "O jogo está pausado: relógio e prazos parados." });

  for (const r of session.collapseRisks) {
    out.push({
      key: `collapse:${r.indicator}`,
      level: "critical",
      text: `Risco de colapso: ${r.indicator === "stability" ? "estabilidade" : "serviços públicos"} abaixo do limite há ${r.months} de ${r.limit} meses.`,
    });
  }

  for (const c of world.crises) if (c.active) out.push({ key: `crisis:${c.crisisId}`, level: "warn", text: `Crise em andamento: ${c.title}.` });

  const soon = world.pendingCards.filter((c) => c.expiresAtGameTimeMs - gameTimeMs <= GAME_MONTH_MS);
  if (soon.length > 0) out.push({ key: "cards-expiring", level: "warn", text: `${soon.length} carta(s) vencem em menos de um mês.` });

  if (world.treasuryCents < LOW_TREASURY_CENTS) {
    out.push({ key: "treasury", level: world.treasuryCents === 0 ? "critical" : "warn", text: `Tesouro livre baixo: ${formatCredits(world.treasuryCents)} créditos.` });
  }

  for (const c of selectCases(events)) {
    if (c.targetParticipantId === participantId && c.stage !== "DECIDED") {
      out.push({ key: `case:${c.caseId}`, level: "warn", text: c.stage === "SUSPICION" ? `Há uma suspeita pública contra o seu cargo (caso ${c.caseId}). Nada foi provado.` : `O caso ${c.caseId} contra o seu cargo está em investigação.` });
    }
  }

  if (el.phase === "CANDIDACY") out.push({ key: "election", level: "warn", text: "Candidaturas abertas: escolha o cargo que vai disputar." });
  else if (el.phase === "CAMPAIGN") out.push({ key: "election", level: "info", text: "Campanha em andamento: a apuração é ao fim do mandato." });
  else if (endsAtGameTimeMs !== null) {
    const months = Math.ceil((endsAtGameTimeMs - gameTimeMs) / GAME_MONTH_MS);
    if (months <= 7 && months > 0) out.push({ key: "election", level: "info", text: `Faltam ${months} ${months === 1 ? "mês" : "meses"} para a eleição.` });
  }

  if (session.continuation && !(participantId in session.continuation.votes)) {
    out.push({ key: "continuation", level: "warn", text: "A sala vota se continua ou encerra a sessão." });
  }
  return out;
}
