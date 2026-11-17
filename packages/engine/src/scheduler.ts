/**
 * Fila de eventos futuros. Ordenação: data, prioridade (menor primeiro),
 * sequência de inserção. Sem setTimeout: o loop da sala drena os vencidos.
 */
export type ScheduledStatus = "PENDING" | "EXECUTED" | "CANCELLED";

export interface ScheduledEvent {
  readonly id: string;
  readonly dueAtGameTimeMs: number;
  readonly priority: number;
  readonly insertionSequence: number;
  readonly type: string;
  readonly payload: unknown;
  readonly status: ScheduledStatus;
}

export interface SchedulerState {
  readonly nextSequence: number;
  readonly events: readonly ScheduledEvent[];
}

export interface ScheduleInput {
  readonly dueAtGameTimeMs: number;
  readonly type: string;
  readonly payload?: unknown;
  readonly priority?: number;
}

export function createScheduler(): SchedulerState {
  return { nextSequence: 1, events: [] };
}

export function schedule(state: SchedulerState, input: ScheduleInput): [ScheduledEvent, SchedulerState] {
  const event: ScheduledEvent = {
    id: `sched-${state.nextSequence}`,
    dueAtGameTimeMs: input.dueAtGameTimeMs,
    priority: input.priority ?? 0,
    insertionSequence: state.nextSequence,
    type: input.type,
    payload: input.payload ?? null,
    status: "PENDING",
  };
  return [event, { nextSequence: state.nextSequence + 1, events: [...state.events, event] }];
}

export function compareScheduled(a: ScheduledEvent, b: ScheduledEvent): number {
  return (
    a.dueAtGameTimeMs - b.dueAtGameTimeMs ||
    a.priority - b.priority ||
    a.insertionSequence - b.insertionSequence
  );
}

/**
 * Retira os eventos pendentes com dueAt <= now, em ordem, marcando-os como
 * executados. Cada evento é retornado no máximo uma vez (chave: id).
 */
export function drainDue(state: SchedulerState, nowGameTimeMs: number): [ScheduledEvent[], SchedulerState] {
  const due = state.events
    .filter((e) => e.status === "PENDING" && e.dueAtGameTimeMs <= nowGameTimeMs)
    .sort(compareScheduled);
  if (due.length === 0) return [[], state];
  const dueIds = new Set(due.map((e) => e.id));
  const events = state.events.map((e) =>
    dueIds.has(e.id) ? ({ ...e, status: "EXECUTED" } as ScheduledEvent) : e,
  );
  return [due, { ...state, events }];
}

/**
 * Retira só o próximo evento vencido (menor por data, prioridade, sequência).
 * Usado em laço: eventos criados durante o processamento entram na ordem certa.
 */
export function popNextDue(state: SchedulerState, nowGameTimeMs: number): [ScheduledEvent | null, SchedulerState] {
  let next: ScheduledEvent | null = null;
  for (const e of state.events) {
    if (e.status !== "PENDING" || e.dueAtGameTimeMs > nowGameTimeMs) continue;
    if (next === null || compareScheduled(e, next) < 0) next = e;
  }
  if (next === null) return [null, state];
  const id = next.id;
  return [
    next,
    { ...state, events: state.events.map((e) => (e.id === id ? ({ ...e, status: "EXECUTED" } as ScheduledEvent) : e)) },
  ];
}

export function cancel(state: SchedulerState, id: string): SchedulerState {
  return {
    ...state,
    events: state.events.map((e) =>
      e.id === id && e.status === "PENDING" ? ({ ...e, status: "CANCELLED" } as ScheduledEvent) : e,
    ),
  };
}
