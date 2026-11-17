import { z } from "zod";
import { RegionIdSchema, SectorSchema, type House, type RegionId, type Sector } from "@republica/contracts";

/**
 * Bancadas fictícias (02-SISTEMAS, seção 6): cinco por casa, pesos iguais.
 * Afinidades e sensibilidade a gasto em centésimos de ponto de apoio.
 *
 * apoio = compatibilidade + beneficioRegional + acordos - custoPolitico
 *  - compatibilidade: afinidade da bancada com o setor do projeto;
 *  - beneficioRegional: bônus se o projeto é na região-base da bancada;
 *  - acordos: apoio público do presidente da casa (limitado);
 *  - custoPolitico: sensibilidade a gasto x investimento / 15 créditos.
 */
const BancadaSchema = z.strictObject({
  id: z.string().min(1),
  house: z.enum(["CHAMBER", "SENATE"]),
  name: z.string().min(1),
  homeRegion: RegionIdSchema,
  affinity: z.record(SectorSchema, z.number().int().min(-100).max(200)),
  costSensitivity: z.number().int().min(0).max(200),
});
export type Bancada = z.infer<typeof BancadaSchema>;

export const REGIONAL_BENEFIT = 100;

const RAW: unknown[] = [
  // Câmara
  { id: "cam-produtiva", house: "CHAMBER", name: "Bancada Produtiva", homeRegion: "CENTRO_OESTE", affinity: { HEALTH: 20, EDUCATION: 40, INFRASTRUCTURE: 150 }, costSensitivity: 90 },
  { id: "cam-social", house: "CHAMBER", name: "Bancada Social", homeRegion: "NORDESTE", affinity: { HEALTH: 150, EDUCATION: 120, INFRASTRUCTURE: -20 }, costSensitivity: 60 },
  { id: "cam-fiscal", house: "CHAMBER", name: "Bancada da Responsabilidade Fiscal", homeRegion: "SUDESTE", affinity: { HEALTH: 40, EDUCATION: 30, INFRASTRUCTURE: 60 }, costSensitivity: 160 },
  { id: "cam-regional", house: "CHAMBER", name: "Bancada Regionalista", homeRegion: "NORTE", affinity: { HEALTH: 80, EDUCATION: 50, INFRASTRUCTURE: 100 }, costSensitivity: 100 },
  { id: "cam-reformista", house: "CHAMBER", name: "Bancada Reformista", homeRegion: "SUL", affinity: { HEALTH: 60, EDUCATION: 150, INFRASTRUCTURE: 20 }, costSensitivity: 80 },
  // Senado
  { id: "sen-federativa", house: "SENATE", name: "Bancada Federativa", homeRegion: "NORTE", affinity: { HEALTH: 90, EDUCATION: 60, INFRASTRUCTURE: 110 }, costSensitivity: 90 },
  { id: "sen-prudencia", house: "SENATE", name: "Bancada da Prudência", homeRegion: "SUL", affinity: { HEALTH: 30, EDUCATION: 40, INFRASTRUCTURE: 50 }, costSensitivity: 170 },
  { id: "sen-desenvolvimento", house: "SENATE", name: "Bancada do Desenvolvimento", homeRegion: "SUDESTE", affinity: { HEALTH: 10, EDUCATION: 70, INFRASTRUCTURE: 150 }, costSensitivity: 110 },
  { id: "sen-cidadania", house: "SENATE", name: "Bancada da Cidadania", homeRegion: "NORDESTE", affinity: { HEALTH: 140, EDUCATION: 140, INFRASTRUCTURE: -10 }, costSensitivity: 70 },
  { id: "sen-interior", house: "SENATE", name: "Bancada do Interior", homeRegion: "CENTRO_OESTE", affinity: { HEALTH: 70, EDUCATION: 30, INFRASTRUCTURE: 90 }, costSensitivity: 100 },
];

export const BANCADAS: readonly Bancada[] = RAW.map((b) => BancadaSchema.parse(b));

export const bancadasOf = (house: House): Bancada[] => BANCADAS.filter((b) => b.house === house);

/** Apoio em centésimos, sem ruído e sem apoio público. */
export function baseSupport(b: Bancada, terms: { sector: Sector; region: RegionId; investment: number }): number {
  const compat = b.affinity[terms.sector] ?? 0;
  const regional = b.homeRegion === terms.region ? REGIONAL_BENEFIT : 0;
  const cost = Math.round((b.costSensitivity * terms.investment) / 15);
  return compat + regional - cost;
}
