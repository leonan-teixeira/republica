import type { CaseStage, GameEvent, Office } from "@republica/contracts";

/** Casos públicos reconstruídos dos eventos. Suspeita, investigação e decisão são etapas distintas. */
export interface CaseView {
  caseId: string;
  targetParticipantId: string;
  targetOffice: Office;
  stage: CaseStage;
  evidenceCount: number;
  autoOpenAtGameTimeMs: number | null;
  closesAtGameTimeMs: number | null;
  exOfficio: boolean;
  decision: "GUILTY" | "ACQUITTED" | null;
  votes: { member: string; vote: "CONDEMN" | "ACQUIT" | "ABSENT" }[];
  consequences: { trustLoss: number; influenceLoss: number; fine: number; restrictedUntilGameTimeMs: number | null } | null;
  /** Só aparece depois de uma condenação. */
  exposed: { title: string; advantage: number } | null;
  /** Voto reservado do próprio jogador, se ele preside o STF. */
  myVote: "CONDEMN" | "ACQUIT" | null;
}

export function selectCases(events: readonly GameEvent[]): CaseView[] {
  const cases = new Map<string, CaseView>();
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    const c = cases.get(p["caseId"]);
    switch (e.type) {
      case "suspicion.raised":
        cases.set(p["caseId"], {
          caseId: p["caseId"],
          targetParticipantId: p["targetParticipantId"],
          targetOffice: p["targetOffice"],
          stage: "SUSPICION",
          evidenceCount: 0,
          autoOpenAtGameTimeMs: p["autoOpenAtGameTimeMs"],
          closesAtGameTimeMs: null,
          exOfficio: false,
          decision: null,
          votes: [],
          consequences: null,
          exposed: null,
          myVote: null,
        });
        break;
      case "investigation.opened":
        if (c) Object.assign(c, { stage: "INVESTIGATION", autoOpenAtGameTimeMs: null, closesAtGameTimeMs: p["closesAtGameTimeMs"], exOfficio: p["exOfficio"] });
        break;
      case "evidence.revealed":
        if (c) c.evidenceCount = p["count"];
        break;
      case "court.vote_recorded":
        if (c) c.myVote = p["vote"];
        break;
      case "investigation.concluded":
        if (c) Object.assign(c, { stage: "DECIDED", closesAtGameTimeMs: null, decision: p["decision"], votes: p["votes"], consequences: p["consequences"], evidenceCount: p["evidenceCount"] });
        break;
      case "scheme.exposed":
        if (c) c.exposed = { title: p["title"], advantage: p["advantage"] };
        break;
    }
  }
  return [...cases.values()];
}
