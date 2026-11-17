import { z } from "zod";
import type { Sector } from "./legislation";

/**
 * Ministérios fictícios, inspirados no Brasil (presidencialismo de coalizão).
 * Os partidos indicam nomes; a Presidência nomeia, troca e demite. Ministros não são jogadores.
 */
export const MINISTRIES = ["FAZENDA", "SAUDE", "EDUCACAO", "INFRAESTRUTURA", "JUSTICA", "CASA_CIVIL"] as const;
export type Ministry = (typeof MINISTRIES)[number];
export const MinistrySchema = z.enum(MINISTRIES);

export const MINISTRY_LABELS: Record<Ministry, string> = {
  FAZENDA: "Ministério da Fazenda",
  SAUDE: "Ministério da Saúde",
  EDUCACAO: "Ministério da Educação",
  INFRAESTRUTURA: "Ministério da Infraestrutura",
  JUSTICA: "Ministério da Justiça",
  CASA_CIVIL: "Casa Civil",
};

/** O que cada ministério faz quando ocupado (efeito pleno com ministro forte, parcial com médio). */
export const MINISTRY_EFFECTS: Record<Ministry, string> = {
  FAZENDA: "Mais receita para o tesouro todo mês.",
  SAUDE: "Leis de saúde rendem mais serviço público ao concluir.",
  EDUCACAO: "Leis de educação rendem mais serviço público ao concluir.",
  INFRAESTRUTURA: "Leis de infraestrutura rendem mais serviço público ao concluir.",
  JUSTICA: "Estabilidade institucional sobe um pouco todo mês.",
  CASA_CIVIL: "Bancadas apoiam um pouco mais os projetos de governistas.",
};

/** Ministérios ligados a um setor de lei. */
export const MINISTRY_SECTOR: Partial<Record<Ministry, Sector>> = {
  SAUDE: "HEALTH",
  EDUCACAO: "EDUCATION",
  INFRAESTRUTURA: "INFRASTRUCTURE",
};

export type Competence = "FORTE" | "MEDIA";
export const COMPETENCE_LABELS: Record<Competence, string> = { FORTE: "competência forte", MEDIA: "competência média" };

/** Nome de exibição: só texto, não altera o motor. Sem caracteres de controle. */
const MinisterNameSchema = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim())
  .pipe(z.string().min(3, "O nome precisa de ao menos 3 letras.").max(30, "Use até 30 caracteres no nome."));

export const MinisterNominatePayloadSchema = z.strictObject({ ministry: MinistrySchema, name: MinisterNameSchema });
export type MinisterNominatePayload = z.infer<typeof MinisterNominatePayloadSchema>;

/** `nominationId: "TECH"` nomeia o técnico sem partido daquele ministério. */
export const MinisterAppointPayloadSchema = z.strictObject({ ministry: MinistrySchema, nominationId: z.string().min(1).max(64) });
export type MinisterAppointPayload = z.infer<typeof MinisterAppointPayloadSchema>;

export const MinisterDismissPayloadSchema = z.strictObject({ ministry: MinistrySchema });
export type MinisterDismissPayload = z.infer<typeof MinisterDismissPayloadSchema>;

export const TECH_NOMINATION = "TECH";
