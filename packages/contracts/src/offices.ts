import { z } from "zod";

export const OFFICES = [
  "PRESIDENT",
  "CHAMBER",
  "SENATE",
  "COURT",
  "ECONOMY",
  "PUBLIC_SERVICES",
] as const;
export const OfficeSchema = z.enum(OFFICES);
export type Office = z.infer<typeof OfficeSchema>;
