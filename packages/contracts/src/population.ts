import { z } from "zod";

/** Perfis abstratos de interesse (02-SISTEMAS, seção 9). Não são categorias de pessoas reais. */
export const PROFILES = ["WORK_INCOME", "BUSINESS", "SERVICES", "INTEGRITY"] as const;
export type Profile = (typeof PROFILES)[number];
export const PROFILE_LABELS: Record<Profile, string> = {
  WORK_INCOME: "trabalho e renda",
  BUSINESS: "ambiente de negócios",
  SERVICES: "serviços públicos",
  INTEGRITY: "integridade institucional",
};

export const INDICATORS = ["economicActivity", "employment", "costOfLiving", "stability"] as const;
export type Indicator = (typeof INDICATORS)[number];
export const INDICATOR_LABELS: Record<Indicator, string> = {
  economicActivity: "Atividade econômica",
  employment: "Emprego",
  costOfLiving: "Pressão do custo de vida",
  stability: "Estabilidade institucional",
};

export const COMMUNICATION_TEMPLATES = ["EXPLAIN", "PROMISE"] as const;
export type CommunicationTemplate = (typeof COMMUNICATION_TEMPLATES)[number];

export const PROMISE_DEADLINE_MONTHS = [3, 6, 12] as const;

/**
 * Comunicado por modelo de texto. Só referencia fatos públicos existentes
 * (projeto de lei ou obra); texto livre nunca vira efeito mecânico.
 */
export const FeedPublishPayloadSchema = z.strictObject({
  template: z.enum(COMMUNICATION_TEMPLATES),
  subjectType: z.enum(["bill", "project"]),
  subjectId: z.string().min(1).max(64),
  /** Só para promessas. */
  deadlineMonths: z.union([z.literal(3), z.literal(6), z.literal(12)]).optional(),
});
export type FeedPublishPayload = z.infer<typeof FeedPublishPayloadSchema>;

export interface CharacterSummary {
  participantId: string;
  trust: number;
  approval: number;
  approvalByRegion: Record<string, number>;
  promisesKept: number;
  promisesBroken: number;
}
