import { z } from "zod";
import { RegionIdSchema, type RegionId } from "./cards";
import type { Office } from "./offices";

export const SECTORS = ["HEALTH", "EDUCATION", "INFRASTRUCTURE"] as const;
export const SectorSchema = z.enum(SECTORS);
export type Sector = z.infer<typeof SectorSchema>;
export const SECTOR_LABELS: Record<Sector, string> = {
  HEALTH: "Saúde",
  EDUCATION: "Educação",
  INFRASTRUCTURE: "Infraestrutura",
};

/** Opções estruturadas (02-SISTEMAS, seção 5). Texto livre nunca vira efeito. */
export const INVESTMENT_OPTIONS = [5, 10, 15] as const;
export const DURATION_OPTIONS = [3, 6, 12] as const;
export const InvestmentSchema = z.union([z.literal(5), z.literal(10), z.literal(15)]);
export const DurationSchema = z.union([z.literal(3), z.literal(6), z.literal(12)]);

export const HOUSES = ["CHAMBER", "SENATE"] as const;
export type House = (typeof HOUSES)[number];
export const HOUSE_LABELS: Record<House, string> = { CHAMBER: "Câmara", SENATE: "Senado" };

export const BILL_STAGES = [
  "CHAMBER_AGENDA",
  "CHAMBER_VOTE",
  "SENATE_REVIEW",
  "SENATE_VOTE",
  "AWAITING_SANCTION",
  "ENACTED",
  "VETOED",
  "REJECTED",
  "ARCHIVED",
] as const;
export type BillStage = (typeof BILL_STAGES)[number];
export const BILL_STAGE_LABELS: Record<BillStage, string> = {
  CHAMBER_AGENDA: "Aguardando pauta na Câmara",
  CHAMBER_VOTE: "Em votação na Câmara",
  SENATE_REVIEW: "Em revisão no Senado",
  SENATE_VOTE: "Em votação no Senado",
  AWAITING_SANCTION: "Aguardando sanção",
  ENACTED: "Em vigor",
  VETOED: "Vetado",
  REJECTED: "Rejeitado",
  ARCHIVED: "Arquivado",
};
export const FINAL_STAGES: readonly BillStage[] = ["ENACTED", "VETOED", "REJECTED", "ARCHIVED"];

/** Cargos que podem protocolar projetos. STF não legisla. */
export const PROPOSER_OFFICES: readonly Office[] = ["PRESIDENT", "CHAMBER", "SENATE", "ECONOMY", "PUBLIC_SERVICES"];

export type Tendency = "FAVORAVEL" | "INDECISA" | "CONTRARIA";
export const TENDENCY_LABELS: Record<Tendency, string> = {
  FAVORAVEL: "Favorável",
  INDECISA: "Indecisa",
  CONTRARIA: "Contrária",
};

/** Campos que a emenda pode alterar. */
export interface BillTerms {
  sector: Sector;
  region: RegionId;
  /** Em créditos. */
  investment: number;
  durationMonths: number;
}

export const BillProposePayloadSchema = z.strictObject({
  sector: SectorSchema,
  region: RegionIdSchema,
  investment: InvestmentSchema,
  durationMonths: DurationSchema,
  /** Só para leitura humana; não cria efeito mecânico. */
  justification: z.string().trim().max(280).default(""),
});
export type BillProposePayload = z.infer<typeof BillProposePayloadSchema>;

export const BillRefPayloadSchema = z.strictObject({ billId: z.string().min(1).max(64) });
export type BillRefPayload = z.infer<typeof BillRefPayloadSchema>;

export const BillAmendPayloadSchema = z.strictObject({
  billId: z.string().min(1).max(64),
  changes: z
    .strictObject({
      sector: SectorSchema.optional(),
      region: RegionIdSchema.optional(),
      investment: InvestmentSchema.optional(),
      durationMonths: DurationSchema.optional(),
    })
    .refine((c) => Object.values(c).some((v) => v !== undefined), "Emenda vazia."),
  justification: z.string().trim().max(280).default(""),
});
export type BillAmendPayload = z.infer<typeof BillAmendPayloadSchema>;

export interface BancadaTendency {
  bancadaId: string;
  name: string;
  tendency: Tendency;
}

export interface BancadaVote {
  bancadaId: string;
  name: string;
  vote: "SIM" | "NAO";
}
