import { z } from "zod";
import { OfficeSchema, type GovernorOffice, type Office } from "./offices";
import { INDICATORS } from "./population";

export const REGION_IDS = ["NORTE", "NORDESTE", "CENTRO_OESTE", "SUDESTE", "SUL"] as const;
export const RegionIdSchema = z.enum(REGION_IDS);
export type RegionId = z.infer<typeof RegionIdSchema>;

export const REGION_LABELS: Record<RegionId, string> = {
  NORTE: "Norte",
  NORDESTE: "Nordeste",
  CENTRO_OESTE: "Centro-Oeste",
  SUDESTE: "Sudeste",
  SUL: "Sul",
};

export const OFFICE_LABELS: Record<Office, string> = {
  PRESIDENT: "Presidente da República",
  CHAMBER: "Presidente da Câmara",
  SENATE: "Presidente do Senado",
  COURT: "Presidente do STF",
  ECONOMY: "Ministro da Economia",
  PUBLIC_SERVICES: "Ministro de Serviços Públicos",
  GOVERNOR_NORTE: "Governador do Norte",
  GOVERNOR_NORDESTE: "Governador do Nordeste",
  GOVERNOR_CENTRO_OESTE: "Governador do Centro-Oeste",
  GOVERNOR_SUDESTE: "Governador do Sudeste",
  GOVERNOR_SUL: "Governador do Sul",
};

/** Região governada por cada governador. */
export const GOVERNOR_REGION: Record<GovernorOffice, RegionId> = {
  GOVERNOR_NORTE: "NORTE",
  GOVERNOR_NORDESTE: "NORDESTE",
  GOVERNOR_CENTRO_OESTE: "CENTRO_OESTE",
  GOVERNOR_SUDESTE: "SUDESTE",
  GOVERNOR_SUL: "SUL",
};
export const governorOf = (region: RegionId): GovernorOffice => `GOVERNOR_${region}` as GovernorOffice;

export const GovernorTaxPayloadSchema = z.strictObject({ level: z.number().int().min(0).max(3) });
export const GovernorInvestPayloadSchema = z.strictObject({ credits: z.number().int().min(1).max(5) });

export const CARD_CATEGORIES = ["PROJECT", "CRISIS", "INVESTMENT", "ARTICULATION", "OVERSIGHT", "SCHEME", "COMMUNICATION"] as const;
export const CardCategorySchema = z.enum(CARD_CATEGORIES);
export type CardCategory = z.infer<typeof CardCategorySchema>;

const Timing = z.enum(["IMMEDIATE", "ON_COMPLETION"]);

/** Efeitos estruturados. Texto livre nunca cria efeito mecânico. */
export const EffectSchema = z.discriminatedUnion("type", [
  /** Soma (ou subtrai) pontos nos serviços públicos da região da carta. */
  z.strictObject({ type: z.literal("REGIONAL_SERVICES"), timing: Timing, value: z.number() }),
  /** Alívio parcial de uma crise; conta para o que falta restaurar no fim. */
  z.strictObject({ type: z.literal("CRISIS_RELIEF"), timing: Timing, value: z.number().positive() }),
  /** Encerra a crise e restaura o que ainda não foi recuperado. */
  z.strictObject({ type: z.literal("RESOLVE_CRISIS"), timing: z.literal("ON_COMPLETION") }),
  /** Muda um indicador nacional (emprego, atividade, custo de vida, estabilidade). */
  z.strictObject({ type: z.literal("NATIONAL_INDICATOR"), timing: Timing, indicator: z.enum(INDICATORS), value: z.number() }),
  /** Confiança pública de quem decidiu. */
  z.strictObject({ type: z.literal("TRUST"), timing: Timing, value: z.number() }),
  /** Influência pessoal de quem decidiu. Privada. */
  z.strictObject({ type: z.literal("INFLUENCE"), timing: Timing, value: z.number() }),
  /** Acordo: bônus de apoio nas bancadas aos projetos que o personagem protocolar, por um tempo. */
  z.strictObject({
    type: z.literal("AGREEMENT"),
    timing: z.literal("IMMEDIATE"),
    label: z.string().min(1),
    /** Em centésimos de ponto de apoio; negativo para uma ruptura. */
    bonus: z.number().int(),
    months: z.number().positive(),
  }),
]);
export type Effect = z.infer<typeof EffectSchema>;

export const SCHEME_ACTIONS = ["ACCEPT", "REFUSE", "REPORT"] as const;
export type SchemeAction = (typeof SCHEME_ACTIONS)[number];

export const CardOptionSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  /** Em créditos públicos. */
  publicCost: z.number().nonnegative(),
  /** Presente: a opção vira um projeto com reserva de verba. */
  durationMonths: z.number().positive().optional(),
  requiresWorkSlot: z.boolean().default(false),
  effects: z.array(EffectSchema),
  monthlyMaintenanceAfterCompletion: z.number().nonnegative().optional(),
  /** Percentual da reserva retido ao cancelar. */
  cancelPenaltyPct: z.number().min(0).max(100).optional(),
  /** Influência gasta ao escolher esta opção. */
  influenceCost: z.number().nonnegative().optional(),
  /** Só em propostas clandestinas: aceitar, recusar ou denunciar. */
  scheme: z.enum(SCHEME_ACTIONS).optional(),
});
export type CardOption = z.infer<typeof CardOptionSchema>;

export const CardDefinitionSchema = z.strictObject({
  id: z.string().min(1),
  version: z.number().int().positive(),
  category: CardCategorySchema,
  title: z.string().min(1),
  /** `{region}` é substituído pelo nome da região sorteada. */
  situation: z.string().min(1),
  eligibleOffices: z.array(OfficeSchema).min(1),
  expiresAfterMonths: z.number().positive(),
  options: z.array(CardOptionSchema).min(1),
  onExpire: z.strictObject({ type: z.literal("DISMISS") }),
  /** O que acontece se ninguém responder; exibido ao jogador. */
  ignoreConsequence: z.string().min(1),
  /** Proposta clandestina: o que o destinatário vê e o que o esquema vale. */
  scheme: z
    .strictObject({
      conduct: z.string().min(1),
      advantageCredits: z.number().positive(),
      influenceGain: z.number().nonnegative(),
      /** Força inicial da evidência oculta, de 0 a 100. */
      baseStrength: z.number().min(0).max(100),
      riskLabel: z.enum(["baixo", "moderado", "alto"]),
    })
    .optional(),
  crisis: z
    .strictObject({
      servicesDamage: z.number().positive(),
      naturalDurationMonths: z.number().positive(),
      triggerAtMonth: z.number().nonnegative(),
      /** Danos nacionais no início, devolvidos quando a crise termina. */
      nationalDamage: z.array(z.strictObject({ indicator: z.enum(INDICATORS), value: z.number() })).optional(),
    })
    .optional(),
});
export type CardDefinition = z.infer<typeof CardDefinitionSchema>;

/** Projeção enviada ao destinatário: só o necessário para mostrar a carta. */
export interface CardOptionView {
  id: string;
  label: string;
  description: string;
  publicCostCents: number;
  durationMonths: number | null;
  requiresWorkSlot: boolean;
  schemeAction: SchemeAction | null;
  influenceCost: number;
  /** Consequências em português, geradas pelo servidor a partir dos efeitos. */
  effects: string[];
}

export interface CardSchemeView {
  conduct: string;
  advantageCents: number;
  influenceGain: number;
  riskLabel: "baixo" | "moderado" | "alto";
}

export interface CardView {
  cardId: string;
  definitionId: string;
  category: CardCategory;
  title: string;
  situation: string;
  region: RegionId;
  expiresAtGameTimeMs: number;
  ignoreConsequence: string;
  scheme: CardSchemeView | null;
  options: CardOptionView[];
}

export const CardRespondPayloadSchema = z.strictObject({
  cardId: z.string().min(1).max(64),
  optionId: z.string().min(1).max(64),
});
export type CardRespondPayload = z.infer<typeof CardRespondPayloadSchema>;

export const ProjectCancelPayloadSchema = z.strictObject({
  projectId: z.string().min(1).max(64),
});
export type ProjectCancelPayload = z.infer<typeof ProjectCancelPayloadSchema>;
