import { z } from "zod";

export const OFFICES = [
  "PRESIDENT",
  "CHAMBER",
  "SENATE",
  "COURT",
  "ECONOMY",
  "PUBLIC_SERVICES",
  "GOVERNOR_NORTE",
  "GOVERNOR_NORDESTE",
  "GOVERNOR_CENTRO_OESTE",
  "GOVERNOR_SUDESTE",
  "GOVERNOR_SUL",
] as const;
export const OfficeSchema = z.enum(OFFICES);
export type Office = z.infer<typeof OfficeSchema>;

/** Cargos institucionais: sempre os primeiros a receber jogadores. */
export const INSTITUTIONAL_OFFICES: readonly Office[] = ["PRESIDENT", "CHAMBER", "SENATE", "COURT"];
/** Ministérios: sempre com agentes do governo (nomeados, não eleitos). */
export const MINISTRY_OFFICES: readonly Office[] = ["ECONOMY", "PUBLIC_SERVICES"];
/** Um governador por região. Ocupam as vagas de jogador além das institucionais. */
export const GOVERNOR_OFFICES = ["GOVERNOR_NORTE", "GOVERNOR_NORDESTE", "GOVERNOR_CENTRO_OESTE", "GOVERNOR_SUDESTE", "GOVERNOR_SUL"] as const;
export type GovernorOffice = (typeof GOVERNOR_OFFICES)[number];
/** Cargos que jogadores ocupam e disputam na eleição. */
export const PLAYABLE_OFFICES: readonly Office[] = [...INSTITUTIONAL_OFFICES, ...GOVERNOR_OFFICES];

export const isGovernor = (o: Office | null | undefined): o is GovernorOffice => !!o && (GOVERNOR_OFFICES as readonly string[]).includes(o);
