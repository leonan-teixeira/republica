import { OFFICE_LABELS, OFFICES, REGION_LABELS, type GameEvent, type GovernorOffice, type Office } from "@republica/contracts";

export const OFFICE_INFO: Record<Office, { label: string; summary: string }> = {
  PRESIDENT: {
    label: "Presidente da República",
    summary: "Define os impostos federais, executa obras e sanciona ou veta os projetos aprovados pelo Congresso.",
  },
  CHAMBER: {
    label: "Presidente da Câmara",
    summary: "Administra a pauta, negocia com as bancadas e abre votações. Não escolhe o resultado delas.",
  },
  SENATE: {
    label: "Presidente do Senado",
    summary: "Revisa projetos, propõe emendas e abre votações. Mudança material volta à Câmara.",
  },
  COURT: {
    label: "Presidente do STF",
    summary: "Analisa contestações e apresenta voto fundamentado dentro de um colegiado virtual.",
  },
  ECONOMY: {
    label: "Ministro da Economia",
    summary: "Propõe alocações, avalia investimentos e administra programas. Não cria recursos públicos.",
  },
  PUBLIC_SERVICES: {
    label: "Ministro de Serviços Públicos",
    summary: "Executa projetos sociais e de infraestrutura e responde a crises. Depende de orçamento e capacidade.",
  },
  ...(Object.fromEntries(
    (["NORTE", "NORDESTE", "CENTRO_OESTE", "SUDESTE", "SUL"] as const).map((r) => [
      `GOVERNOR_${r}`,
      {
        label: OFFICE_LABELS[`GOVERNOR_${r}`],
        summary: `Governa a região ${REGION_LABELS[r]}: define o imposto estadual, investe o caixa da região em serviços e responde às cartas regionais.`,
      },
    ]),
  ) as Record<GovernorOffice, { label: string; summary: string }>),
};

export type OccupantView =
  | { kind: "HUMAN"; participantId: string; characterId: string }
  | { kind: "VIRTUAL"; characterId: string };

export interface OfficeSeat {
  office: Office;
  occupant: OccupantView;
}

/** Cargos atuais, reconstruídos dos eventos `office.assigned` (o último vence). */
export function selectOffices(events: readonly GameEvent[]): OfficeSeat[] {
  const seats = new Map<Office, OfficeSeat>();
  for (const e of events) {
    if (e.type !== "office.assigned") continue;
    const p = e.payload as { office: Office; occupant: OccupantView };
    seats.set(p.office, { office: p.office, occupant: p.occupant });
  }
  return OFFICES.flatMap((o) => {
    const seat = seats.get(o);
    return seat ? [seat] : [];
  });
}

export function selectMyOffice(seats: readonly OfficeSeat[], participantId: string): Office | null {
  const mine = seats.find((s) => s.occupant.kind === "HUMAN" && s.occupant.participantId === participantId);
  return mine ? mine.office : null;
}

export interface FeedItem {
  sequence: number;
  gameTimeMs: number;
  text: string;
}

/** Texto em português para cada evento. Eventos sem texto não aparecem no feed. */
export function describeEvent(
  event: GameEvent,
  nameOf: (participantId: string) => string,
): string | null {
  const p = event.payload as Record<string, any> | null;
  switch (event.type) {
    case "match.started":
      return `A partida começou com ${p?.["participantCount"] ?? "?"} jogadores.`;
    case "office.assigned": {
      const office = OFFICE_INFO[p?.["office"] as Office]?.label ?? "Cargo";
      const occ = p?.["occupant"] as OccupantView | undefined;
      const who = occ?.kind === "HUMAN" ? nameOf(occ.participantId) : "um agente do governo";
      return `${office}: ${who}.`;
    }
    case "feed.created":
      return typeof p?.["text"] === "string" ? (p["text"] as string) : null;
    case "clock.paused":
      return p?.["reason"] === "NO_HUMANS_CONNECTED"
        ? "Jogo pausado: ninguém conectado."
        : p?.["reason"] === "SERVER_RESTART"
          ? "Jogo pausado: o servidor foi reiniciado. Votem para retomar."
          : "Jogo pausado por votação.";
    case "agent.acted":
      return typeof p?.["summary"] === "string" ? `Enquanto você esteve fora: ${p["summary"]}` : null;
    case "clock.resumed":
      return "Jogo retomado.";
    default:
      return null;
  }
}

export function selectFeed(
  events: readonly GameEvent[],
  nameOf: (participantId: string) => string,
): FeedItem[] {
  const items: FeedItem[] = [];
  for (const e of events) {
    const text = describeEvent(e, nameOf);
    if (text) items.push({ sequence: e.sequence, gameTimeMs: e.gameTimeMs, text });
  }
  return items.reverse();
}
