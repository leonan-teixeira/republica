import { REGION_IDS, type CardView, type GameEvent, type Office, type RegionId } from "@republica/contracts";

/** Visão do mundo reconstruída só dos eventos públicos e privados recebidos. */
export interface ProjectView {
  projectId: string;
  title: string;
  label: string;
  region: RegionId;
  executorOffice: Office;
  executorParticipantId: string;
  costCents: number;
  completesAtGameTimeMs: number;
  usesWorkSlot: boolean;
  status: "ACTIVE" | "COMPLETED" | "CANCELLED";
}

export interface CrisisView {
  crisisId: string;
  title: string;
  region: RegionId;
  active: boolean;
}

/** Recursos pessoais: só chegam ao próprio jogador (evento privado). */
export interface ResourcesView {
  influence: number;
  personalFundsCents: number;
  restrictedUntilGameTimeMs: number | null;
}

export interface MySchemeView {
  schemeId: string;
  title: string;
  conduct: string;
  advantageCents: number;
}

export interface WorldView {
  resources: ResourcesView | null;
  mySchemes: MySchemeView[];
  treasuryCents: number;
  reservedCents: number;
  regions: Record<RegionId, number>;
  projects: ProjectView[];
  crises: CrisisView[];
  pendingCards: CardView[];
}

const emptyRegions = (): Record<RegionId, number> =>
  Object.fromEntries(REGION_IDS.map((r) => [r, 50])) as Record<RegionId, number>;

export function selectWorld(events: readonly GameEvent[]): WorldView {
  let treasuryCents = 0;
  let reservedCents = 0;
  const regions = emptyRegions();
  const projects = new Map<string, ProjectView>();
  const crises = new Map<string, CrisisView>();
  const cards = new Map<string, CardView>();
  const closed = new Set<string>();
  let resources: ResourcesView | null = null;
  const mySchemes: MySchemeView[] = [];

  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.type) {
      case "match.started":
        treasuryCents = p["treasury"] ?? treasuryCents;
        reservedCents = p["reserved"] ?? reservedCents;
        Object.assign(regions, p["regions"] ?? {});
        break;
      case "budget.reserved":
      case "budget.spent":
      case "budget.released":
      case "economy.monthly":
        treasuryCents = p["treasury"] ?? treasuryCents;
        reservedCents = p["reserved"] ?? reservedCents;
        break;
      case "region.updated":
        regions[p["region"] as RegionId] = p["after"];
        break;
      case "project.started":
        projects.set(p["projectId"], {
          projectId: p["projectId"],
          title: p["title"],
          label: p["label"],
          region: p["region"],
          executorOffice: p["executorOffice"],
          executorParticipantId: p["executorParticipantId"],
          costCents: p["cost"],
          completesAtGameTimeMs: p["completesAtGameTimeMs"],
          usesWorkSlot: p["usesWorkSlot"],
          status: "ACTIVE",
        });
        break;
      case "project.completed":
      case "project.cancelled": {
        const proj = projects.get(p["projectId"]);
        if (proj) proj.status = e.type === "project.completed" ? "COMPLETED" : "CANCELLED";
        break;
      }
      case "crisis.started":
        crises.set(p["crisisId"], { crisisId: p["crisisId"], title: p["title"], region: p["region"], active: true });
        break;
      case "crisis.resolved": {
        const c = crises.get(p["crisisId"]);
        if (c) c.active = false;
        break;
      }
      case "resources.updated":
        resources = {
          influence: p["influence"],
          personalFundsCents: p["personalFunds"],
          restrictedUntilGameTimeMs: p["candidacyRestrictedUntilMs"] ?? null,
        };
        break;
      case "scheme.accepted":
        mySchemes.push({ schemeId: p["schemeId"], title: p["title"], conduct: p["conduct"], advantageCents: p["advantage"] });
        break;
      case "card.delivered":
        cards.set(p["cardId"], p as CardView);
        break;
      case "card.responded":
      case "card.expired":
      case "card.voided":
        closed.add(p["cardId"]);
        break;
    }
  }

  return {
    resources,
    mySchemes,
    treasuryCents,
    reservedCents,
    regions,
    projects: [...projects.values()],
    crises: [...crises.values()],
    pendingCards: [...cards.values()].filter((c) => !closed.has(c.cardId)),
  };
}

export function busySlots(world: WorldView, participantId: string): number {
  return world.projects.filter(
    (p) => p.status === "ACTIVE" && p.usesWorkSlot && p.executorParticipantId === participantId,
  ).length;
}

/** Créditos para texto: 1200 -> "12", 30 -> "0,3". */
export function formatCredits(cents: number): string {
  const credits = cents / 100;
  return Number.isInteger(credits) ? String(credits) : credits.toFixed(2).replace(/0$/, "").replace(".", ",");
}

export interface OptionBlock {
  reason: string;
}

/**
 * Impedimento conhecido no cliente, só para explicar ao jogador e desabilitar
 * o botão. O servidor continua sendo a autoridade e revalida tudo.
 */
export function optionBlock(
  option: CardView["options"][number],
  world: WorldView,
  busy: number,
  slotsPerOffice: number,
): OptionBlock | null {
  if (option.requiresWorkSlot && busy >= slotsPerOffice) {
    return { reason: `Sem posição de trabalho livre (${busy}/${slotsPerOffice} ocupadas). Conclua ou cancele um projeto.` };
  }
  if (option.influenceCost > 0 && option.influenceCost > (world.resources?.influence ?? 0)) {
    return { reason: `Influência insuficiente: custa ${option.influenceCost} e você tem ${world.resources?.influence ?? 0}.` };
  }
  if (option.publicCostCents > world.treasuryCents) {
    return {
      reason: `Verba insuficiente: custa ${formatCredits(option.publicCostCents)} e o tesouro livre tem ${formatCredits(world.treasuryCents)}.`,
    };
  }
  return null;
}
