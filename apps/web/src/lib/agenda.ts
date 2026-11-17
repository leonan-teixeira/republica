import type { GameEvent, Office } from "@republica/contracts";
import { selectCases } from "./integrity";
import { selectElection } from "./election";
import { availableActions, selectBills } from "./legislation";
import { selectPopulation } from "./population";
import { selectSession } from "./session";
import type { WorldView } from "./world";

export type AgendaKind = "CARD" | "BILL" | "CASE" | "ELECTION" | "PROMISE" | "PROJECT" | "SESSION";

export interface AgendaItem {
  key: string;
  kind: AgendaKind;
  title: string;
  detail: string;
  /** Instante de jogo do prazo; nulo quando não há. */
  dueAtGameTimeMs: number | null;
  /** Precisa de uma decisão sua. */
  needsAction: boolean;
}

const KIND_LABEL: Record<AgendaKind, string> = {
  CARD: "Carta",
  BILL: "Congresso",
  CASE: "Fiscalização",
  ELECTION: "Eleição",
  PROMISE: "Promessa",
  PROJECT: "Obra",
  SESSION: "Sessão",
};
export const agendaKindLabel = (k: AgendaKind): string => KIND_LABEL[k];

/**
 * Agenda do cargo: o que pede decisão e o que tem prazo, em ordem de data. Só usa
 * eventos que o próprio jogador pode ver, então nunca expõe segredo de terceiros.
 */
export function buildAgenda(
  events: readonly GameEvent[],
  world: WorldView,
  office: Office | null,
  participantId: string,
  nameOf: (id: string) => string,
): AgendaItem[] {
  const items: AgendaItem[] = [];

  for (const c of world.pendingCards) {
    items.push({
      key: `card:${c.cardId}`,
      kind: "CARD",
      title: c.title,
      detail: "Carta aguardando sua decisão.",
      dueAtGameTimeMs: c.expiresAtGameTimeMs,
      needsAction: true,
    });
  }

  for (const b of selectBills(events, nameOf)) {
    const actions = availableActions(b, office);
    if (actions.length === 0) continue;
    const verbs = actions.includes("SANCTION") ? "sancionar ou vetar" : actions.includes("SUPPORT") ? "declarar apoio" : actions.includes("AMEND") ? "pautar ou emendar" : "pautar";
    items.push({ key: `bill:${b.billId}`, kind: "BILL", title: b.title, detail: `Você pode ${verbs}.`, dueAtGameTimeMs: b.deadlineAtGameTimeMs, needsAction: true });
  }

  for (const c of selectCases(events)) {
    if (office === "COURT" && c.targetParticipantId !== participantId) {
      if (c.stage === "SUSPICION") items.push({ key: `case:${c.caseId}`, kind: "CASE", title: `Caso ${c.caseId}: abrir investigação`, detail: "Suspeita pública. Se você não agir, abre de ofício.", dueAtGameTimeMs: c.autoOpenAtGameTimeMs, needsAction: true });
      if (c.stage === "INVESTIGATION" && !c.myVote) items.push({ key: `case:${c.caseId}`, kind: "CASE", title: `Caso ${c.caseId}: votar no colegiado`, detail: "Seu voto fica reservado até a decisão.", dueAtGameTimeMs: c.closesAtGameTimeMs, needsAction: true });
    }
    if (c.targetParticipantId === participantId && c.stage !== "DECIDED") {
      items.push({ key: `own-case:${c.caseId}`, kind: "CASE", title: `Caso ${c.caseId} envolve o seu cargo`, detail: c.stage === "SUSPICION" ? "Sob suspeita: nada foi provado." : "Em investigação.", dueAtGameTimeMs: c.closesAtGameTimeMs ?? c.autoOpenAtGameTimeMs, needsAction: false });
    }
  }

  const el = selectElection(events);
  if (el.phase === "CANDIDACY" && !el.candidacies[participantId]) {
    items.push({ key: "election:register", kind: "ELECTION", title: "Escolha o cargo que vai disputar", detail: "Quem não escolhe tenta continuar no cargo atual.", dueAtGameTimeMs: el.candidacyClosesAtGameTimeMs, needsAction: true });
  }
  if (el.phase === "CAMPAIGN" && (el.myUnits ?? 0) > 0 && el.races.some((r) => r.candidates.some((c) => c.kind === "HUMAN" && c.participantId === participantId))) {
    items.push({ key: "election:campaign", kind: "ELECTION", title: "Use seus recursos de campanha", detail: `Você tem ${el.myUnits} recurso(s).`, dueAtGameTimeMs: el.endsAtGameTimeMs, needsAction: false });
  }

  for (const p of selectPopulation(events).promises) {
    if (p.authorParticipantId === participantId && p.status === "PENDING") {
      items.push({ key: `promise:${p.promiseId}`, kind: "PROMISE", title: `Promessa: ${p.title}`, detail: "Em aberto. Cumprir rende confiança; quebrar custa mais.", dueAtGameTimeMs: p.deadlineAtGameTimeMs, needsAction: false });
    }
  }

  for (const pr of world.projects) {
    if (pr.status === "ACTIVE" && pr.executorParticipantId === participantId) {
      items.push({ key: `project:${pr.projectId}`, kind: "PROJECT", title: `Obra: ${pr.title}`, detail: "Em execução; conclui sozinha no prazo.", dueAtGameTimeMs: pr.completesAtGameTimeMs, needsAction: false });
    }
  }

  const session = selectSession(events);
  if (session.continuation && !(participantId in session.continuation.votes)) {
    items.push({ key: "session:vote", kind: "SESSION", title: `Fim do mandato ${session.continuation.term}: continuar ou encerrar?`, detail: "A sala decide por maioria.", dueAtGameTimeMs: session.continuation.closesAtGameTimeMs, needsAction: true });
  }

  return items.sort((a, b) => {
    if (a.dueAtGameTimeMs === null && b.dueAtGameTimeMs === null) return Number(b.needsAction) - Number(a.needsAction);
    if (a.dueAtGameTimeMs === null) return 1;
    if (b.dueAtGameTimeMs === null) return -1;
    return a.dueAtGameTimeMs - b.dueAtGameTimeMs;
  });
}
