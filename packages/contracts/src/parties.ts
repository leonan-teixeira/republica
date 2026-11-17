import { z } from "zod";

/**
 * Partidos do lobby. Ambientação fictícia (AGENTS.md, Conteúdo): siglas de partidos reais
 * brasileiros são recusadas. A lista cobre os registrados e os mais conhecidos historicamente.
 */
export const REAL_PARTY_SIGLAS: readonly string[] = [
  "PT", "PL", "PP", "PSD", "MDB", "PMDB", "PSDB", "PSOL", "PDT", "PSB", "UNIAO", "UNIÃO", "DEM", "PFL", "NOVO",
  "PCDOB", "PV", "REDE", "AVANTE", "PODE", "PODEMOS", "CIDADANIA", "PPS", "PMB", "PRTB", "DC", "PCO", "PSTU", "UP",
  "AGIR", "PRD", "PMN", "PCB", "PTB", "PROS", "PSC", "PSL", "PTC", "PATRIOTA", "SD", "SOLIDARIEDADE", "MOBILIZA", "PR",
  "REPUBLICANOS", "PRB", "ARENA", "UDN", "PSP", "PTN", "PHS", "PPL", "PEN", "PRP",
];

export const SIGLA_MIN = 2;
export const SIGLA_MAX = 6;

export const SiglaSchema = z
  .string()
  .transform((s) => s.normalize("NFC").trim().toUpperCase())
  .pipe(
    z
      .string()
      .regex(new RegExp(`^[A-ZÀ-Ý0-9]{${SIGLA_MIN},${SIGLA_MAX}}$`), `A sigla deve ter de ${SIGLA_MIN} a ${SIGLA_MAX} letras ou números, sem espaços.`)
      .refine((s) => !REAL_PARTY_SIGLAS.includes(s), "Use uma sigla fictícia: essa é de um partido real."),
  );

export const PartyCreateSchema = z.strictObject({ sigla: SiglaSchema, opposition: z.boolean() });
export const PartyJoinSchema = z.strictObject({ partyId: z.string().min(1).max(64) });

export interface PartyView {
  id: string;
  sigla: string;
  opposition: boolean;
}
