import { MINISTRY_LABELS, REGION_LABELS, TAX_LABELS, TAX_LEVEL_LABELS, type GameEvent, type Ministry, type RegionId } from "@republica/contracts";

/** Uma ação pública de um jogador, em texto curto. Só usa eventos públicos: nada privado aparece aqui. */
export interface Activity {
  sequence: number;
  gameTimeMs: number;
  actorId: string;
  text: string;
}

const HOUSE: Record<string, string> = { CHAMBER: "a Câmara", SENATE: "o Senado" };

/** Traduz um evento público em "quem fez o quê". Devolve null se o evento não tem autor jogador. */
export function activityOf(e: GameEvent, presidentId: string | null): Activity | null {
  if (e.visibility !== "PUBLIC") return null;
  const p = (e.payload ?? {}) as Record<string, any>;
  const at = (actorId: unknown, text: string): Activity | null =>
    typeof actorId === "string" && actorId ? { sequence: e.sequence, gameTimeMs: e.gameTimeMs, actorId, text } : null;
  switch (e.type) {
    case "bill.proposed":
      return at(p.authorParticipantId, `protocolou "${p.title}"`);
    case "vote.opened":
      return at(p.byParticipantId, `abriu votação n${HOUSE[p.house] ?? "o Congresso"}`);
    case "bill.amended":
      return at(p.byParticipantId, `emendou "${p.title}"`);
    case "bill.sanctioned":
      return p.auto ? null : at(p.executorParticipantId, `sancionou "${p.title}"`);
    case "bill.vetoed":
      return at(p.byParticipantId, `vetou "${p.title}"`);
    case "project.started":
      return at(p.executorParticipantId, `iniciou "${p.title}" (${REGION_LABELS[p.region as RegionId] ?? ""})`);
    case "tax.changed":
      return at(p.byParticipantId, `mudou o ${String(TAX_LABELS[p.tax as keyof typeof TAX_LABELS] ?? "imposto").toLowerCase()} para ${String(TAX_LEVEL_LABELS[p.to] ?? "").toLowerCase()}`);
    case "regional_tax.changed":
      return at(p.byParticipantId, `mudou o imposto estadual para ${String(TAX_LEVEL_LABELS[p.to] ?? "").toLowerCase()}`);
    case "regional.invested":
      return at(p.byParticipantId, `investiu ${p.credits} créditos no ${REGION_LABELS[p.region as RegionId] ?? "região"}`);
    case "minister.nominated":
      return at(p.byParticipantId, `indicou ${p.name} para a ${shortMinistry(p.ministry)}`);
    case "minister.appointed":
      return at(presidentId, `nomeou ${p.name} para a ${shortMinistry(p.ministry)}`);
    case "minister.dismissed":
      return at(presidentId, `demitiu ${p.name}`);
    case "investigation.opened":
      return at(p.byParticipantId, "abriu uma investigação");
    case "candidacy.registered":
      return at(p.participantId, "registrou candidatura");
    case "campaign.acted":
      return at(p.participantId, p.region ? `fez campanha no ${REGION_LABELS[p.region as RegionId]}` : "fez campanha na mídia");
    case "communication.published":
      return at(p.authorParticipantId, "publicou um comunicado");
    case "promise.made":
      return at(p.authorParticipantId, `prometeu "${p.title}"`);
    default:
      return null;
  }
}

const shortMinistry = (m: Ministry): string => MINISTRY_LABELS[m]?.replace(/^Ministério d[aoe] /, "") ?? "pasta";

/** Última ação de cada jogador e contagem de ações no último mês de jogo. */
export function lastActivity(events: readonly GameEvent[], presidentId: string | null, nowMs: number, monthMs: number) {
  const last = new Map<string, Activity>();
  const recent = new Map<string, number>();
  for (const e of events) {
    const a = activityOf(e, presidentId);
    if (!a) continue;
    last.set(a.actorId, a);
    if (nowMs - a.gameTimeMs <= monthMs) recent.set(a.actorId, (recent.get(a.actorId) ?? 0) + 1);
  }
  return { last, recent };
}
