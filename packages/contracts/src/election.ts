import { z } from "zod";
import { OfficeSchema } from "./offices";
import { RegionIdSchema } from "./cards";

/** Para o MVP todos os seis cargos são disputáveis (licença de design, 02-SISTEMAS seção 13). */
export const ElectionRegisterPayloadSchema = z.strictObject({ office: OfficeSchema });
export type ElectionRegisterPayload = z.infer<typeof ElectionRegisterPayloadSchema>;

export const CAMPAIGN_ACTIONS = ["RALLY", "MEDIA"] as const;
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number];
export const CAMPAIGN_ACTION_LABELS: Record<CampaignAction, string> = {
  RALLY: "Ato de campanha em uma região",
  MEDIA: "Campanha na mídia nacional",
};

export const CampaignActPayloadSchema = z.strictObject({
  action: z.enum(CAMPAIGN_ACTIONS),
  region: RegionIdSchema.optional(),
});
export type CampaignActPayload = z.infer<typeof CampaignActPayloadSchema>;

export type ElectionPhase = "GOVERNMENT" | "CANDIDACY" | "CAMPAIGN";
export const ELECTION_PHASE_LABELS: Record<ElectionPhase, string> = {
  GOVERNMENT: "Governo",
  CANDIDACY: "Candidaturas abertas",
  CAMPAIGN: "Campanha",
};

export type CandidateRef = { kind: "HUMAN"; participantId: string } | { kind: "VIRTUAL"; id: string };

/** Votação da sala ao fim do mandato: encerrar ou continuar (01-GAME-DESIGN, seção 13). */
export const ContinuationVotePayloadSchema = z.strictObject({ end: z.boolean() });
export type ContinuationVotePayload = z.infer<typeof ContinuationVotePayloadSchema>;
