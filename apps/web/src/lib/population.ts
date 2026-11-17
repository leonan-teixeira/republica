import type { CharacterSummary, GameEvent, Indicator, RegionId } from "@republica/contracts";
import type { BillView } from "./legislation";
import type { WorldView } from "./world";

/** Pesquisa e confiança reconstruídas dos eventos públicos. */
export interface PopulationView {
  month: number;
  indicators: Record<Indicator, number>;
  conditions: Record<RegionId, number>;
  characters: CharacterSummary[];
}

export interface PromiseView {
  promiseId: string;
  authorParticipantId: string;
  title: string;
  kind: "PROJECT_DONE" | "BILL_ENACTED";
  deadlineAtGameTimeMs: number;
  status: "PENDING" | "KEPT" | "BROKEN";
}

export interface PopulationState {
  latest: PopulationView | null;
  /** Um registro por mês, do mais antigo ao mais recente. */
  history: PopulationView[];
  promises: PromiseView[];
  /** Fatos em que cada participante teve papel público (apoio e execução de leis). */
  billRoles: Record<string, { executor: string | null; supporters: string[] }>;
}

export function selectPopulation(events: readonly GameEvent[]): PopulationState {
  const history: PopulationView[] = [];
  const promises = new Map<string, PromiseView>();
  const billRoles: PopulationState["billRoles"] = {};

  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.type) {
      case "population.updated":
        history.push({ month: p["month"], indicators: p["indicators"], conditions: p["conditions"], characters: p["characters"] });
        break;
      case "promise.made":
        promises.set(p["promiseId"], {
          promiseId: p["promiseId"],
          authorParticipantId: p["authorParticipantId"],
          title: p["title"],
          kind: p["kind"],
          deadlineAtGameTimeMs: p["deadlineAtGameTimeMs"],
          status: "PENDING",
        });
        break;
      case "promise.kept":
      case "promise.broken": {
        const pr = promises.get(p["promiseId"]);
        if (pr) pr.status = e.type === "promise.kept" ? "KEPT" : "BROKEN";
        break;
      }
      case "vote.recorded": {
        const role = (billRoles[p["billId"]] ??= { executor: null, supporters: [] });
        if (!role.supporters.includes(p["byParticipantId"])) role.supporters.push(p["byParticipantId"]);
        break;
      }
      case "bill.sanctioned": {
        const role = (billRoles[p["billId"]] ??= { executor: null, supporters: [] });
        role.executor = p["executorParticipantId"] ?? null;
        break;
      }
    }
  }
  return { latest: history.at(-1) ?? null, history, promises: [...promises.values()], billRoles };
}

export interface Subject {
  type: "bill" | "project";
  id: string;
  title: string;
  /** Ainda em andamento, então dá para prometer. */
  open: boolean;
}

/** Fatos públicos dos quais o participante pode falar: só os que ele teve papel. */
export function mySubjects(participantId: string, bills: readonly BillView[], world: WorldView, state: PopulationState): Subject[] {
  const out: Subject[] = [];
  for (const b of bills) {
    const roles = state.billRoles[b.billId];
    const involved = b.authorParticipantId === participantId || roles?.executor === participantId || roles?.supporters.includes(participantId);
    if (involved) out.push({ type: "bill", id: b.billId, title: b.title, open: !["ENACTED", "VETOED", "REJECTED", "ARCHIVED"].includes(b.stage) });
  }
  for (const pr of world.projects) {
    if (pr.executorParticipantId === participantId) out.push({ type: "project", id: pr.projectId, title: pr.title, open: pr.status === "ACTIVE" });
  }
  return out;
}
