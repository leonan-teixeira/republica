import { z } from "zod";

export * from "./offices";

export const VISIBILITIES = ["PUBLIC", "PARTICIPANT", "INSTITUTION", "SERVER_ONLY"] as const;
export const VisibilitySchema = z.enum(VISIBILITIES);
export type Visibility = z.infer<typeof VisibilitySchema>;

export const ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "INVALID_PAYLOAD",
  "MATCH_PAUSED",
  "DEADLINE_EXPIRED",
  "INSUFFICIENT_FUNDS",
  "NO_WORK_SLOT",
  "INVALID_TRANSITION",
  "ALREADY_PROCESSED",
  "COMMAND_ID_CONFLICT",
  "RATE_LIMITED",
  "MATCH_NOT_ACTIVE",
  "SERVER_UNAVAILABLE",
] as const;
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/**
 * Envelope enviado pelo cliente. Estrito de propósito: o ator vem da sessão
 * autenticada, nunca do payload (ver 04-DADOS-E-CONTRATOS, seção 3).
 */
export const CommandEnvelopeSchema = z.strictObject({
  commandId: z.string().min(8).max(64),
  matchId: z.string().min(1).max(64),
  type: z.string().min(1).max(64),
  payload: z.unknown(),
});
export type CommandEnvelope<T = unknown> = {
  commandId: string;
  matchId: string;
  type: string;
  payload: T;
};

export const CommandResultSchema = z.object({
  commandId: z.string(),
  accepted: z.boolean(),
  stateVersion: z.number().int().nonnegative(),
  error: z.object({ code: ErrorCodeSchema, message: z.string() }).optional(),
});
export type CommandResult = z.infer<typeof CommandResultSchema>;

export const GameEventSchema = z.object({
  id: z.string(),
  matchId: z.string(),
  sequence: z.number().int().positive(),
  gameTimeMs: z.number().int().nonnegative(),
  type: z.string(),
  visibility: VisibilitySchema,
  audienceIds: z.array(z.string()).default([]),
  payload: z.unknown(),
});
export type GameEvent = z.infer<typeof GameEventSchema>;

export * from "./cards";
export * from "./legislation";

/** Comandos do Marco 1. */
export const PauseVotePayloadSchema = z.strictObject({ pause: z.boolean() });
export type PauseVotePayload = z.infer<typeof PauseVotePayloadSchema>;
export * from "./population";
export * from "./integrity";
export * from "./election";
export * from "./feedback";
export * from "./parties";
export * from "./taxes";
export * from "./cabinet";
