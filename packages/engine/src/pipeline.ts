import { createHash } from "node:crypto";
import {
  CommandEnvelopeSchema,
  type CommandResult,
  type ErrorCode,
  type GameEvent,
  type Visibility,
} from "@republica/contracts";
import type { ZodType } from "zod";
import { trackAbsence } from "./agents";
import { advanceClock, type ClockState } from "./clock";
import type { RngState } from "./rng";
import { popNextDue, type ScheduledEvent, type SchedulerState } from "./scheduler";
import type { WorldState } from "./world";

export interface CommandReceipt {
  readonly payloadHash: string;
  readonly result: CommandResult;
}

export interface MatchState {
  readonly matchId: string;
  readonly status: "ACTIVE" | "ENDED";
  readonly version: number;
  readonly clock: ClockState;
  readonly rng: RngState;
  readonly scheduler: SchedulerState;
  /** Estado de jogo: tesouro, cargos, cartas, projetos, crises. */
  readonly world: WorldState;
  readonly nextEventSequence: number;
  readonly events: readonly GameEvent[];
  /** Chave: `${actorParticipantId}:${commandId}` */
  readonly receipts: Readonly<Record<string, CommandReceipt>>;
  /** Votos de pausa por participante (verdadeiro = quer pausar). */
  readonly pauseVotes: Readonly<Record<string, boolean>>;
  /** Participantes humanos conectados; mantido pelo servidor. */
  readonly connectedHumans: readonly string[];
  /** Tempo real de ausência, com o relógio andando, por participante desconectado. */
  readonly offlineMs: Readonly<Record<string, number>>;
  /** Participantes cujo cargo está com um agente virtual. */
  readonly agents: Readonly<Record<string, boolean>>;
  /** Vagas preenchidas por bots no lobby: agente desde o início, nunca devolvido, não vota na continuidade. */
  readonly bots?: Readonly<Record<string, true>>;
  /** Contador dos comandos dos agentes (identificadores únicos e determinísticos). */
  readonly agentSeq: number;
}

export interface EventDraft {
  readonly type: string;
  readonly visibility: Visibility;
  readonly audienceIds?: readonly string[];
  readonly payload?: unknown;
  /** Padrão: tempo atual do relógio. */
  readonly gameTimeMs?: number;
}

export type HandlerOutcome =
  | { readonly accepted: true; readonly state: MatchState; readonly events: readonly EventDraft[] }
  | { readonly accepted: false; readonly code: ErrorCode; readonly message: string };

export interface CommandHandler<P = unknown> {
  readonly schema: ZodType<P>;
  /** Comandos que continuam válidos com o relógio pausado (ex.: voto de pausa). */
  readonly allowedWhilePaused?: boolean;
  readonly handle: (ctx: { state: MatchState; actorParticipantId: string; payload: P }) => HandlerOutcome;
}

export type CommandRegistry = Readonly<Record<string, CommandHandler<any>>>;

/** JSON estável (chaves ordenadas) para hash de payload. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

export function hashPayload(type: string, payload: unknown): string {
  return createHash("sha256").update(`${type}\u0000${stableStringify(payload)}`).digest("hex");
}

export function appendEvents(state: MatchState, drafts: readonly EventDraft[]): MatchState {
  if (drafts.length === 0) return state;
  let seq = state.nextEventSequence;
  const created: GameEvent[] = drafts.map((d) => {
    const sequence = seq++;
    return {
      id: `${state.matchId}:${sequence}`,
      matchId: state.matchId,
      sequence,
      gameTimeMs: d.gameTimeMs ?? state.clock.gameTimeMs,
      type: d.type,
      visibility: d.visibility,
      audienceIds: [...(d.audienceIds ?? [])],
      payload: d.payload ?? null,
    };
  });
  return {
    ...state,
    nextEventSequence: seq,
    events: [...state.events, ...created],
    version: state.version + 1,
  };
}

export type ScheduledHandler = (state: MatchState, event: ScheduledEvent) => { state: MatchState; events: readonly EventDraft[] };
export type ScheduledRegistry = Readonly<Record<string, ScheduledHandler>>;

/**
 * Avança o relógio e processa eventos vencidos, em ordem. Deve rodar antes de
 * qualquer comando (04-ARQUITETURA, seção 5). Pausado: nada avança.
 */
export function tick(state: MatchState, realDeltaMs: number, scheduled: ScheduledRegistry): MatchState {
  // Partida encerrada: o tempo e os eventos agendados param.
  if (state.status !== "ACTIVE") return state;
  const clock = advanceClock(state.clock, realDeltaMs);
  let next: MatchState = { ...state, clock };
  // Um evento por vez, sempre o mais antigo: o que um evento agenda para
  // antes de `now` também é processado, na ordem certa.
  for (;;) {
    const [event, scheduler] = popNextDue(next.scheduler, clock.gameTimeMs);
    if (!event) break;
    next = { ...next, scheduler };
    const handler = scheduled[event.type];
    if (!handler) continue;
    const out = handler(next, event);
    next = appendEvents(out.state, out.events.map((d) => ({ ...d, gameTimeMs: d.gameTimeMs ?? event.dueAtGameTimeMs })));
    if (next.status !== "ACTIVE") break;
  }
  return trackAbsence(state, next, realDeltaMs);
}

function reject(state: MatchState, commandId: string, code: ErrorCode, message: string): CommandResult {
  return { commandId, accepted: false, stateVersion: state.version, error: { code, message } };
}

/**
 * Pipeline de comando (03-ARQUITETURA, seção 6). O ator já foi resolvido
 * pela sessão autenticada: `actorParticipantId` nunca vem do cliente.
 * Quem chama deve ter feito `tick` antes.
 */
export function processCommand(
  state: MatchState,
  actorParticipantId: string,
  rawEnvelope: unknown,
  registry: CommandRegistry,
): { state: MatchState; result: CommandResult } {
  const parsed = CommandEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) {
    return { state, result: reject(state, "", "INVALID_PAYLOAD", "Comando malformado.") };
  }
  const envelope = parsed.data;
  const fail = (code: ErrorCode, message: string, s = state) => ({
    state: s,
    result: reject(s, envelope.commandId, code, message),
  });

  if (envelope.matchId !== state.matchId) return fail("FORBIDDEN", "Partida incorreta.");

  const payloadHash = hashPayload(envelope.type, envelope.payload);
  const key = `${actorParticipantId}:${envelope.commandId}`;
  const prior = state.receipts[key];
  if (prior) {
    if (prior.payloadHash !== payloadHash) {
      return fail("COMMAND_ID_CONFLICT", "Este identificador de comando já foi usado com outro conteúdo.");
    }
    return { state, result: prior.result };
  }

  const handler = registry[envelope.type];
  if (!handler) return fail("INVALID_PAYLOAD", "Ação desconhecida.");
  const payload = handler.schema.safeParse(envelope.payload);
  if (!payload.success) return fail("INVALID_PAYLOAD", "Dados da ação inválidos.");

  const store = (s: MatchState, result: CommandResult): { state: MatchState; result: CommandResult } => ({
    state: { ...s, receipts: { ...s.receipts, [key]: { payloadHash, result } } },
    result,
  });

  if (state.status !== "ACTIVE") {
    return store(state, reject(state, envelope.commandId, "MATCH_NOT_ACTIVE", "A partida não está ativa."));
  }
  if (state.clock.paused && !handler.allowedWhilePaused) {
    return store(state, reject(state, envelope.commandId, "MATCH_PAUSED", "O jogo está pausado. Vote para retomar no topo da tela antes de decidir."));
  }

  const outcome = handler.handle({ state, actorParticipantId, payload: payload.data });
  if (!outcome.accepted) {
    return store(state, reject(state, envelope.commandId, outcome.code, outcome.message));
  }
  // Registro interno de quem agiu e quando (relatório de playtest); nunca vai para os clientes.
  const audit: EventDraft = {
    type: "command.accepted",
    visibility: "SERVER_ONLY",
    payload: {
      actorParticipantId,
      commandType: envelope.type,
      byAgent: state.agents[actorParticipantId] === true && envelope.commandId.startsWith("agent-"),
    },
  };
  const versioned = appendEvents(outcome.state, [audit, ...outcome.events]);
  return store(versioned, { commandId: envelope.commandId, accepted: true, stateVersion: versioned.version });
}
