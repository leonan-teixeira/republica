import { CardDefinitionSchema, GOVERNOR_OFFICES, type CardDefinition } from "@republica/contracts";
import { DECK_CARDS } from "./deck";

/**
 * Baralho do Marco 2 (de 30 previstas). Números em créditos públicos
 * e meses de jogo; ver 02-SISTEMAS-E-BALANCEAMENTO.
 *
 * Suposição registrada: o hospital também é elegível ao Presidente. Com 4
 * jogadores o Ministério de Serviços Públicos é virtual, e sem isso nenhum
 * humano receberia a carta.
 */
const RAW_CARDS: unknown[] = [
  {
    id: "project_regional_hospital_v1",
    version: 1,
    category: "PROJECT",
    title: "Hospital regional",
    situation:
      "A região {region} tem filas longas e poucos leitos. Um hospital regional ampliaria o atendimento, mas a obra reserva verba por vários meses.",
    eligibleOffices: ["PUBLIC_SERVICES", "PRESIDENT"],
    expiresAfterMonths: 3,
    options: [
      {
        id: "build",
        label: "Iniciar construção",
        description: "Reserva 12 créditos agora, ocupa uma posição de trabalho e conclui em 8 meses.",
        publicCost: 12,
        durationMonths: 8,
        requiresWorkSlot: true,
        effects: [{ type: "REGIONAL_SERVICES", timing: "ON_COMPLETION", value: 8 }],
        monthlyMaintenanceAfterCompletion: 0.3,
        cancelPenaltyPct: 10,
      },
      {
        id: "decline",
        label: "Não executar",
        description: "Arquiva a proposta. Nada muda.",
        publicCost: 0,
        effects: [],
      },
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: "A proposta é arquivada e a região segue com o atendimento atual.",
  },
  {
    id: "crisis_blackout_v1",
    version: 1,
    category: "CRISIS",
    title: "Apagão",
    situation:
      "Uma falha na rede deixou a região {region} sem energia. Hospitais e escolas operam no limite.",
    eligibleOffices: ["PUBLIC_SERVICES", "PRESIDENT", "ECONOMY"],
    expiresAfterMonths: 2,
    options: [
      {
        id: "generators",
        label: "Acionar geradores de emergência",
        description:
          "Custa 3 créditos, ocupa uma posição de trabalho por 1 mês e recupera os serviços da região mais depressa.",
        publicCost: 3,
        durationMonths: 1,
        requiresWorkSlot: true,
        effects: [
          { type: "CRISIS_RELIEF", timing: "IMMEDIATE", value: 5 },
          { type: "RESOLVE_CRISIS", timing: "ON_COMPLETION" },
        ],
        cancelPenaltyPct: 0,
      },
      {
        id: "wait",
        label: "Aguardar a normalização",
        description: "Não gasta verba, mas a região fica prejudicada até a rede se recuperar sozinha.",
        publicCost: 0,
        effects: [],
      },
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: "A crise segue seu curso natural e os serviços só voltam ao normal quando a rede se recuperar.",
    crisis: { servicesDamage: 8, naturalDurationMonths: 4, triggerAtMonth: 2 },
  },
  {
    id: "scheme_contract_kickback_v1",
    version: 1,
    category: "SCHEME",
    title: "Oferta reservada: contrato sem concorrência",
    situation:
      "Uma empresa fornecedora procura você em particular. Oferece uma comissão pessoal se o seu gabinete acelerar um contrato sem concorrência na região {region}.",
    eligibleOffices: ["PUBLIC_SERVICES", "ECONOMY", "PRESIDENT"],
    expiresAfterMonths: 2,
    options: [
      {
        id: "accept",
        label: "Aceitar a oferta",
        description: "Você recebe recursos pessoais e influência agora. Se for descoberto, a decisão e as consequências serão públicas.",
        publicCost: 0,
        effects: [],
        scheme: "ACCEPT",
      },
      { id: "refuse", label: "Recusar", description: "Nada muda e ninguém fica sabendo.", publicCost: 0, effects: [], scheme: "REFUSE" },
      {
        id: "report",
        label: "Denunciar a tentativa",
        description: "Um comunicado anônimo registra a tentativa. Rende um pouco de confiança e influência.",
        publicCost: 0,
        effects: [],
        scheme: "REPORT",
      },
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: "A oferta expira e é tratada como recusada.",
    scheme: {
      conduct: "Acelerar a contratação sem concorrência e escolher a empresa indicada.",
      advantageCredits: 4,
      influenceGain: 2,
      baseStrength: 45,
      riskLabel: "moderado",
    },
  },
  {
    id: "scheme_agenda_favor_v1",
    version: 1,
    category: "SCHEME",
    title: "Oferta reservada: favor de pauta",
    situation:
      "Um lobista oferece apoio financeiro pessoal em troca de um favor de pauta, ligado a interesses na região {region}. Ninguém precisa saber.",
    eligibleOffices: ["CHAMBER", "SENATE", "COURT"],
    expiresAfterMonths: 2,
    options: [
      {
        id: "accept",
        label: "Aceitar a oferta",
        description: "Você recebe recursos pessoais e influência agora. Se for descoberto, a decisão e as consequências serão públicas.",
        publicCost: 0,
        effects: [],
        scheme: "ACCEPT",
      },
      { id: "refuse", label: "Recusar", description: "Nada muda e ninguém fica sabendo.", publicCost: 0, effects: [], scheme: "REFUSE" },
      {
        id: "report",
        label: "Denunciar a tentativa",
        description: "Um comunicado anônimo registra a tentativa. Rende um pouco de confiança e influência.",
        publicCost: 0,
        effects: [],
        scheme: "REPORT",
      },
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: "A oferta expira e é tratada como recusada.",
    scheme: {
      conduct: "Dar atenção preferencial a um assunto indicado pelo lobista.",
      advantageCredits: 3,
      influenceGain: 2,
      baseStrength: 45,
      riskLabel: "alto",
    },
  },
];

/** Valida o conteúdo ao carregar: carta inválida derruba o servidor cedo. */
export const CARDS: readonly CardDefinition[] = [...RAW_CARDS, ...DECK_CARDS]
  .map((c) => CardDefinitionSchema.parse(c))
  // Governadores cuidam dos serviços da própria região: recebem as cartas regionais que iam ao
  // Ministério de Serviços Públicos (hoje sempre com agente do governo), na região que governam.
  .map((c) => (c.eligibleOffices.includes("PUBLIC_SERVICES") ? { ...c, eligibleOffices: [...c.eligibleOffices, ...GOVERNOR_OFFICES] } : c));

const BY_ID = new Map(CARDS.map((c) => [c.id, c]));

export function getCard(id: string): CardDefinition {
  const card = BY_ID.get(id);
  if (!card) throw new Error(`carta desconhecida: ${id}`);
  return card;
}

export const HOSPITAL_CARD_ID = "project_regional_hospital_v1";
export const BLACKOUT_CARD_ID = "crisis_blackout_v1";
export const SCHEME_CARD_IDS = ["scheme_contract_kickback_v1", "scheme_agenda_favor_v1"] as const;

export * from "./bancadas";
