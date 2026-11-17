import { z } from "zod";

/**
 * Impostos fictícios inspirados no Brasil, sem impostos municipais.
 * Federais: definidos pela Presidência. Estadual (circulação de mercadorias): por região, pelo Governador.
 * Cada imposto tem 4 níveis; o nível 1 (moderado) é o ponto de partida e não muda nada.
 */
export const FEDERAL_TAXES = ["INCOME", "CONSUMPTION", "CORPORATE"] as const;
export type FederalTax = (typeof FEDERAL_TAXES)[number];
export const FederalTaxSchema = z.enum(FEDERAL_TAXES);

export const TAX_LABELS: Record<FederalTax | "STATE", string> = {
  INCOME: "Imposto de renda",
  CONSUMPTION: "Imposto sobre consumo",
  CORPORATE: "Imposto sobre empresas",
  STATE: "Imposto estadual sobre circulação de mercadorias",
};

export const TAX_EFFECT_HINTS: Record<FederalTax | "STATE", string> = {
  INCOME: "Rende bem, mas pesa na avaliação do governo em todas as regiões.",
  CONSUMPTION: "Rende bem, mas aumenta a pressão do custo de vida mês a mês.",
  CORPORATE: "Rende bem, mas freia a atividade econômica e o emprego mês a mês.",
  STATE: "Vai para o caixa da região e paga serviços dela; pesa no custo de vida e na avaliação local.",
};

export const TAX_LEVELS = [0, 1, 2, 3] as const;
export const TAX_LEVEL_LABELS = ["Baixo", "Moderado", "Alto", "Muito alto"] as const;
export const TaxLevelSchema = z.number().int().min(0).max(3);

export const TaxSetPayloadSchema = z.strictObject({ tax: FederalTaxSchema, level: TaxLevelSchema });
export type TaxSetPayload = z.infer<typeof TaxSetPayloadSchema>;
