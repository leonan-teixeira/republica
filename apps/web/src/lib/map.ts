import type { RegionId } from "@republica/contracts";

/**
 * Mapa esquemático das cinco regiões, em um quadro de 100 x 100. É uma abstração do jogo,
 * não um mapa geográfico: serve para ver e selecionar as regiões.
 */
export const REGION_SHAPES: Record<RegionId, { path: string; label: [number, number] }> = {
  NORTE: { path: "M15 10 L60 8 L68 24 L64 38 L40 42 L18 36 L10 22 Z", label: [40, 24] },
  NORDESTE: { path: "M68 24 L90 28 L95 46 L84 60 L68 56 L64 38 Z", label: [79, 42] },
  CENTRO_OESTE: { path: "M40 42 L64 38 L68 56 L66 70 L44 74 L30 62 L30 48 Z", label: [49, 57] },
  SUDESTE: { path: "M66 70 L68 56 L84 60 L80 78 L64 82 L52 76 L44 74 Z", label: [65, 71] },
  SUL: { path: "M44 74 L52 76 L64 82 L60 96 L46 98 L36 86 L38 76 Z", label: [50, 87] },
};

/** Faixa de cor pelo valor de serviços: 0 crítico a 4 muito bom. Sempre acompanhada do número. */
export function serviceLevel(value: number): 0 | 1 | 2 | 3 | 4 {
  if (value < 30) return 0;
  if (value < 45) return 1;
  if (value < 60) return 2;
  if (value < 75) return 3;
  return 4;
}

export const SERVICE_LEVEL_LABEL = ["Crítico", "Baixo", "Regular", "Bom", "Muito bom"] as const;
