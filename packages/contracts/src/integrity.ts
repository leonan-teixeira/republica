import { z } from "zod";

export const InvestigationOpenPayloadSchema = z.strictObject({ caseId: z.string().min(1).max(64) });
export type InvestigationOpenPayload = z.infer<typeof InvestigationOpenPayloadSchema>;

export const CourtVotePayloadSchema = z.strictObject({
  caseId: z.string().min(1).max(64),
  vote: z.enum(["CONDEMN", "ACQUIT"]),
});
export type CourtVotePayload = z.infer<typeof CourtVotePayloadSchema>;

/** Suspeita, investigação e decisão são estados diferentes. Culpa só existe após decisão. */
export const CASE_STAGES = ["SUSPICION", "INVESTIGATION", "DECIDED"] as const;
export type CaseStage = (typeof CASE_STAGES)[number];
export const CASE_STAGE_LABELS: Record<CaseStage, string> = {
  SUSPICION: "Sob suspeita",
  INVESTIGATION: "Em investigação",
  DECIDED: "Decidido",
};
