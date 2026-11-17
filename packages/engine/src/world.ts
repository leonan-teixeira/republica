import { ECONOMY, ELECTION, INTEGRITY, POPULATION, toCents } from "@republica/config";
import { OFFICES, REGION_IDS, type BillStage, type CaseStage, type House, type Office, type RegionId, type Sector } from "@republica/contracts";
import type { OfficeAssignment } from "./offices";
import type { TaxState } from "./taxes";
import type { CabinetState } from "./cabinet";

export type CardStatus = "PENDING" | "QUEUED" | "ANSWERED" | "EXPIRED" | "VOID";

export interface CardInstance {
  id: string;
  definitionId: string;
  recipientParticipantId: string;
  recipientOffice: Office;
  regionId: RegionId;
  status: CardStatus;
  deliveredAtMs: number;
  expiresAtMs: number;
  crisisId: string | null;
}

export type ProjectStatus = "ACTIVE" | "COMPLETED" | "CANCELLED" | "SUSPENDED";

export interface Project {
  id: string;
  cardId: string;
  definitionId: string;
  optionId: string;
  title: string;
  regionId: RegionId;
  executorParticipantId: string;
  executorOffice: Office;
  crisisId: string | null;
  /** Em centésimos de crédito. */
  cost: number;
  /** Parte do custo ainda reservada (não consumida). */
  reserved: number;
  maintenance: number;
  usesWorkSlot: boolean;
  status: ProjectStatus;
  startedAtMs: number;
  completesAtMs: number;
  completionEventId: string;
}

export type CrisisStatus = "OPEN" | "MITIGATING" | "ENDED";

export interface Crisis {
  id: string;
  definitionId: string;
  title: string;
  regionId: RegionId;
  status: CrisisStatus;
  startedAtMs: number;
  /** Pontos de serviços perdidos no início. */
  damage: number;
  /** Pontos já devolvidos por alívio parcial. */
  recovered: number;
  /** Danos nacionais aplicados no início, para devolver ao fim. */
  nationalApplied: { indicator: string; delta: number }[];
  naturalEndEventId: string;
}

export interface BillProgram {
  status: "ACTIVE" | "DONE" | "UNFUNDED";
  /** Verba ainda reservada (centésimos). */
  reserved: number;
  completesAtMs: number;
  completionEventId: string | null;
}

export interface BillVote {
  house: House;
  closesAtMs: number;
  closeEventId: string;
  supportedBy: string | null;
}

export interface Bill {
  id: string;
  title: string;
  sector: Sector;
  regionId: RegionId;
  /** Em centésimos de crédito. */
  investment: number;
  durationMonths: number;
  justification: string;
  authorParticipantId: string;
  authorOffice: Office;
  /** Sobe a cada emenda. */
  version: number;
  returns: number;
  stage: BillStage;
  /** Invalida eventos agendados de etapas anteriores. */
  stageSerial: number;
  /** Presidências de casa que declararam apoio público (crédito de apoiadores). */
  supporters: string[];
  /** Quem ocupava a Presidência ao sancionar. */
  executorParticipantId: string | null;
  deadlineEventId: string | null;
  vote: BillVote | null;
  program: BillProgram | null;
}

export interface Character {
  /** Confiança pública, 0 a 100. */
  trust: number;
  approval: Record<RegionId, number>;
  /** Resultados atribuídos ao personagem por região, em pontos, com decaimento mensal. */
  attributed: Record<RegionId, number>;
  promisesKept: number;
  promisesBroken: number;
  /** Comunicados com efeito político já feitos. */
  communications: { atMs: number; subjectKey: string }[];
  /** Último fato que gerou crédito, para as reações citarem. */
  lastCause: { title: string; sourceType: string; sourceId: string } | null;
  /** Aprovação geral na última reação publicada. */
  lastReactedApproval: number;
  /** Entregas acumuladas por região, em pontos atribuídos (não decaem). Entram na nota de eleição. */
  deliveries: Record<RegionId, number>;
  /** Acordos ativos: bônus de apoio aos projetos que o personagem protocolar. */
  agreements: { label: string; bonus: number; expiresAtMs: number }[];
  /** Eleições disputadas e vencidas, para a trajetória eleitoral. */
  elections: { ran: number; won: number };
  /** Objetivo pessoal (02-SISTEMAS, seção 15). */
  objective: string | null;
  /** Influência pessoal (02-SISTEMAS, seção 1). Privada ao personagem. */
  influence: number;
  /** Recursos clandestinos pessoais, em centésimos de crédito. Privados ao personagem. */
  personalFunds: number;
  /** Restrição temporária de candidatura após decisão concluída (Marco 6). */
  candidacyRestrictedUntilMs: number | null;
  /** Partido escolhido no lobby (ausente em partidas anteriores aos partidos). */
  partyId?: string | null;
}

/** Partido criado no lobby: sigla fictícia e lado (oposição ou não). Público. */
export interface Party {
  id: string;
  sigla: string;
  opposition: boolean;
}

export type SchemeStatus = "HIDDEN" | "SUSPECTED" | "INVESTIGATED" | "RESOLVED";

/** Envolvimento clandestino. Nunca sai do servidor; só o dono vê o próprio. */
export interface Scheme {
  id: string;
  participantId: string;
  cardId: string;
  title: string;
  advantage: number;
  /** Força da evidência oculta, de 0 a 100. */
  strength: number;
  status: SchemeStatus;
  caseId: string | null;
  acceptedAtMs: number;
}

/** Caso público: suspeita, investigação e decisão são etapas diferentes. */
export interface CaseRecord {
  id: string;
  schemeId: string;
  targetParticipantId: string;
  targetOffice: Office;
  stage: CaseStage;
  openedAtMs: number;
  autoOpenEventId: string | null;
  closeEventId: string | null;
  evidence: number;
  courtVote: { participantId: string; vote: "CONDEMN" | "ACQUIT" } | null;
  decision: "GUILTY" | "ACQUITTED" | null;
}

export type PromiseStatus = "PENDING" | "KEPT" | "BROKEN";

export interface PromiseRecord {
  id: string;
  authorParticipantId: string;
  kind: "PROJECT_DONE" | "BILL_ENACTED";
  subjectId: string;
  title: string;
  madeAtMs: number;
  deadlineMs: number;
  status: PromiseStatus;
}

export type CandidateKey = { kind: "HUMAN"; participantId: string } | { kind: "VIRTUAL"; id: string };

export interface Race {
  office: Office;
  candidates: CandidateKey[];
  /** Aprovação por região do candidato virtual, sorteada ao fechar as candidaturas. */
  virtualApproval: Record<RegionId, number>;
}

export interface ElectionState {
  /** Mandato em curso, a partir de 1. */
  term: number;
  phase: "GOVERNMENT" | "CANDIDACY" | "CAMPAIGN";
  /** Cargo disputado por cada humano inscrito. */
  candidacies: Record<string, Office>;
  races: Race[];
  campaign: Record<string, { points: Record<RegionId, number>; units: number }>;
  termStartMs: number;
}

export interface OfficeSeatState {
  holder: { kind: "HUMAN"; participantId: string } | { kind: "VIRTUAL" };
  busySlots: number;
}

export interface WorldState {
  termMonths: number;
  /** Saldo livre em centésimos de crédito. Nunca negativo. */
  treasury: number;
  /** Soma das reservas de projetos em execução. */
  reserved: number;
  economicActivity: number;
  regions: Record<RegionId, { publicServices: number }>;
  offices: Record<Office, OfficeSeatState>;
  cards: Record<string, CardInstance>;
  projects: Record<string, Project>;
  crises: Record<string, Crisis>;
  bills: Record<string, Bill>;
  /** Indicadores nacionais além da atividade econômica. */
  indicators: { employment: number; costOfLiving: number; stability: number };
  characters: Record<string, Character>;
  promises: Record<string, PromiseRecord>;
  schemes: Record<string, Scheme>;
  cases: Record<string, CaseRecord>;
  election: ElectionState;
  /** Votação da sala ao fim do mandato; nula quando não há uma aberta. */
  /** Cartas e crises recorrentes ativas (padrão). */
  recurringCards: boolean;
  continuation: { term: number; closesAtMs: number; votes: Record<string, boolean> } | null;
  /** Meses seguidos abaixo do limite crítico. */
  collapse: { stability: number; services: number };
  /** Início da última crise, para o intervalo mínimo entre crises graves. */
  lastCrisisStartMs: number | null;
  counters: { card: number; project: number; crisis: number; bill: number; promise: number; scheme: number; case: number };
  /** Partidos da partida (ausente em partidas anteriores aos partidos). */
  parties?: Record<string, Party>;
  /** Impostos federais (ausente em partidas anteriores: níveis neutros). */
  taxes?: TaxState;
  /** Imposto estadual e caixa de cada região, geridos pelo Governador (ausente em partidas anteriores). */
  regionalTaxes?: Record<RegionId, RegionalTax>;
  /** Ministérios: nomeados pela Presidência entre indicações dos partidos (ausente em partidas anteriores). */
  cabinet?: CabinetState;
}

export interface RegionalTax {
  level: number;
  /** Caixa da região, em centésimos de crédito. Nunca negativo. */
  treasury: number;
  changedAtMs: number | null;
}

const perRegion = (v: number): Record<RegionId, number> =>
  Object.fromEntries(REGION_IDS.map((r) => [r, v])) as Record<RegionId, number>;

export function newCharacter(): Character {
  return {
    trust: POPULATION.initialTrust,
    approval: perRegion(POPULATION.initialApproval),
    attributed: perRegion(0),
    promisesKept: 0,
    promisesBroken: 0,
    communications: [],
    lastCause: null,
    lastReactedApproval: POPULATION.initialApproval,
    deliveries: perRegion(0),
    agreements: [],
    elections: { ran: 0, won: 0 },
    objective: null,
    influence: INTEGRITY.initialInfluence,
    personalFunds: 0,
    candidacyRestrictedUntilMs: null,
  };
}

export function createWorld(assignments: readonly OfficeAssignment[], termMonths: number): WorldState {
  const offices = Object.fromEntries(
    OFFICES.map((o) => [o, { holder: { kind: "VIRTUAL" }, busySlots: 0 } as OfficeSeatState]),
  ) as Record<Office, OfficeSeatState>;
  for (const a of assignments) {
    offices[a.office] = {
      holder: a.occupant.kind === "HUMAN" ? { kind: "HUMAN", participantId: a.occupant.participantId } : { kind: "VIRTUAL" },
      busySlots: 0,
    };
  }
  const regions = Object.fromEntries(
    REGION_IDS.map((r) => [r, { publicServices: ECONOMY.initialRegionServices }]),
  ) as Record<RegionId, { publicServices: number }>;
  return {
    termMonths,
    treasury: toCents(ECONOMY.initialTreasuryCredits),
    reserved: 0,
    economicActivity: ECONOMY.initialEconomicActivity,
    regions,
    offices,
    cards: {},
    projects: {},
    crises: {},
    bills: {},
    indicators: {
      employment: POPULATION.initialEmployment,
      costOfLiving: POPULATION.initialCostOfLiving,
      stability: POPULATION.initialStability,
    },
    characters: Object.fromEntries(
      assignments.flatMap((a) => (a.occupant.kind === "HUMAN" ? [[a.occupant.participantId, newCharacter()] as const] : [])),
    ),
    promises: {},
    schemes: {},
    cases: {},
    election: { term: 1, phase: "GOVERNMENT", candidacies: {}, races: [], campaign: {}, termStartMs: 0 },
    recurringCards: true,
    continuation: null,
    collapse: { stability: 0, services: 0 },
    lastCrisisStartMs: null,
    counters: { card: 0, project: 0, crisis: 0, bill: 0, promise: 0, scheme: 0, case: 0 },
  };
}

/**
 * Partidas salvas antes de um cargo existir (ex.: governadores) ganham o cargo com agente do
 * governo, para o código que percorre `OFFICES` não encontrar buraco. Idempotente.
 */
export function upgradeWorld(w: WorldState): WorldState {
  const missing = OFFICES.filter((o) => !w.offices[o]);
  if (missing.length === 0) return w;
  const offices = { ...w.offices };
  for (const o of missing) offices[o] = { holder: { kind: "VIRTUAL" }, busySlots: 0 };
  return { ...w, offices };
}

/** Entregas e promessas, de 0 a 100: 50 + pontos atribuídos acumulados + bônus e perda por promessas. */
export function deliveriesScore(c: Character, region: RegionId): number {
  const k = ELECTION.deliveries;
  return Math.min(100, Math.max(0, 50 + k.perPoint * c.deliveries[region] + k.kept * c.promisesKept + k.broken * c.promisesBroken));
}

export const clampIndicator = (v: number): number => Math.min(100, Math.max(0, v));

export function officeOf(world: WorldState, participantId: string): Office | null {
  for (const o of OFFICES) {
    const h = world.offices[o].holder;
    if (h.kind === "HUMAN" && h.participantId === participantId) return o;
  }
  return null;
}

/** Créditos para texto: 12 -> "12", 0.3 -> "0,3". */
export function formatCredits(cents: number): string {
  const credits = cents / 100;
  return Number.isInteger(credits) ? String(credits) : credits.toFixed(2).replace(/0$/, "").replace(".", ",");
}

export function regionServicesSnapshot(world: WorldState): Record<RegionId, number> {
  return Object.fromEntries(REGION_IDS.map((r) => [r, world.regions[r].publicServices])) as Record<RegionId, number>;
}
