import {
  FINAL_STAGES,
  type BancadaTendency,
  type BancadaVote,
  type BillStage,
  type BillTerms,
  type GameEvent,
  type House,
  type Office,
} from "@republica/contracts";

/** Tramitação reconstruída só dos eventos recebidos (todos públicos). */
export interface BillView extends BillTerms {
  billId: string;
  title: string;
  justification: string;
  authorParticipantId: string;
  authorOffice: Office;
  version: number;
  returns: number;
  stage: BillStage;
  /** Prazo da etapa atual: pauta, fim da votação ou sanção. */
  deadlineAtGameTimeMs: number | null;
  vote: { house: House; tendencies: BancadaTendency[]; supported: boolean } | null;
  lastVote: { house: House; version: number; results: BancadaVote[]; yes: number; no: number; approved: boolean } | null;
  /** Histórico de autoria: quem fez o quê. */
  history: { sequence: number; gameTimeMs: number; text: string }[];
  programFunded: boolean | null;
}

const HOUSE_NAME: Record<House, string> = { CHAMBER: "Câmara", SENATE: "Senado" };

export function selectBills(events: readonly GameEvent[], nameOf: (id: string) => string): BillView[] {
  const bills = new Map<string, BillView>();

  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    const id = p["billId"] as string | undefined;
    const log = (b: BillView, text: string) => b.history.push({ sequence: e.sequence, gameTimeMs: e.gameTimeMs, text });

    switch (e.type) {
      case "bill.proposed":
        bills.set(id!, {
          billId: id!,
          title: p["title"],
          sector: p["sector"],
          region: p["region"],
          investment: p["investment"],
          durationMonths: p["durationMonths"],
          justification: p["justification"] ?? "",
          authorParticipantId: p["authorParticipantId"],
          authorOffice: p["authorOffice"],
          version: p["version"],
          returns: 0,
          stage: p["stage"],
          deadlineAtGameTimeMs: p["deadlineAtGameTimeMs"],
          vote: null,
          lastVote: null,
          history: [],
          programFunded: null,
        });
        log(bills.get(id!)!, `Protocolado por ${nameOf(p["authorParticipantId"])}.`);
        break;
      case "vote.opened": {
        const b = bills.get(id!);
        if (!b) break;
        b.stage = p["stage"];
        b.deadlineAtGameTimeMs = p["deadlineAtGameTimeMs"];
        b.vote = { house: p["house"], tendencies: p["tendencies"], supported: false };
        log(b, `${HOUSE_NAME[p["house"] as House]} abriu a votação (pauta de ${nameOf(p["byParticipantId"])}).`);
        break;
      }
      case "vote.recorded": {
        const b = bills.get(id!);
        if (!b || !b.vote) break;
        b.vote = { ...b.vote, tendencies: p["tendencies"], supported: true };
        log(b, `${nameOf(p["byParticipantId"])} declarou apoio público.`);
        break;
      }
      case "vote.closed": {
        const b = bills.get(id!);
        if (!b) break;
        b.stage = p["stage"];
        b.deadlineAtGameTimeMs = p["deadlineAtGameTimeMs"];
        b.vote = null;
        b.lastVote = {
          house: p["house"],
          version: p["version"],
          results: p["results"],
          yes: p["yes"],
          no: p["no"],
          approved: p["approved"],
        };
        log(b, `${HOUSE_NAME[p["house"] as House]} ${p["approved"] ? "aprovou" : "rejeitou"} (${p["yes"]} a ${p["no"]}).`);
        break;
      }
      case "bill.amended": {
        const b = bills.get(id!);
        if (!b) break;
        const after = p["after"] as BillTerms;
        Object.assign(b, {
          title: p["title"],
          sector: after.sector,
          region: after.region,
          investment: after.investment,
          durationMonths: after.durationMonths,
          version: p["version"],
          returns: p["returns"],
          stage: p["stage"],
          deadlineAtGameTimeMs: p["deadlineAtGameTimeMs"],
          vote: null,
        });
        log(b, `Emendado pelo Senado (${nameOf(p["byParticipantId"])}); voltou à Câmara.`);
        break;
      }
      case "bill.archived": {
        const b = bills.get(id!);
        if (!b) break;
        b.stage = "ARCHIVED";
        b.deadlineAtGameTimeMs = null;
        log(b, `Arquivado: ${HOUSE_NAME[p["house"] as House]} não pautou no prazo.`);
        break;
      }
      case "bill.sanctioned": {
        const b = bills.get(id!);
        if (!b) break;
        b.stage = "ENACTED";
        b.deadlineAtGameTimeMs = null;
        b.programFunded = p["funded"];
        log(b, p["auto"] ? "Sanção automática por decurso de prazo." : "Sancionado pela Presidência.");
        break;
      }
      case "bill.vetoed": {
        const b = bills.get(id!);
        if (!b) break;
        b.stage = "VETOED";
        b.deadlineAtGameTimeMs = null;
        log(b, `Vetado por ${nameOf(p["byParticipantId"])}.`);
        break;
      }
      case "bill.program_completed": {
        const b = bills.get(id!);
        if (b) log(b, `Programa concluído: +${p["gain"]} pontos de serviços.`);
        break;
      }
    }
    // Votação rejeitada também fecha a etapa.
    const b = id ? bills.get(id) : undefined;
    if (b && e.type === "vote.closed" && !p["approved"]) b.stage = "REJECTED";
  }
  return [...bills.values()];
}

export const isOpen = (b: BillView): boolean => !FINAL_STAGES.includes(b.stage);

/** O que o cargo pode fazer agora com o projeto (só para exibir; o servidor decide). */
export type BillAction = "SCHEDULE" | "SUPPORT" | "AMEND" | "SANCTION" | "VETO";

export function availableActions(b: BillView, office: Office | null): BillAction[] {
  const out: BillAction[] = [];
  if (!office) return out;
  if (b.stage === "CHAMBER_AGENDA" && office === "CHAMBER") out.push("SCHEDULE");
  if (b.stage === "SENATE_REVIEW" && office === "SENATE") out.push("SCHEDULE", "AMEND");
  if ((b.stage === "CHAMBER_VOTE" && office === "CHAMBER") || (b.stage === "SENATE_VOTE" && office === "SENATE")) {
    if (b.vote && !b.vote.supported) out.push("SUPPORT");
  }
  if (b.stage === "AWAITING_SANCTION" && office === "PRESIDENT") out.push("SANCTION", "VETO");
  return out;
}
