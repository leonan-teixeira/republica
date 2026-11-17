import type { Office } from "@republica/contracts";

/**
 * Baralho do Marco 7: as 26 cartas além das 4 do núcleo (hospital, apagão e duas ofertas
 * reservadas), para fechar as 30 de 02-SISTEMAS, seção 16. Números em créditos públicos
 * e meses de jogo; ficam aqui, separados das regras.
 */
type Eff = Record<string, unknown>;

const PUBLIC_SERVICES: Office = "PUBLIC_SERVICES";
const PRESIDENT: Office = "PRESIDENT";
const ECONOMY: Office = "ECONOMY";
const CHAMBER: Office = "CHAMBER";
const SENATE: Office = "SENATE";
const COURT: Office = "COURT";

const completion = (e: Eff): Eff => ({ timing: "ON_COMPLETION", ...e });
const now = (e: Eff): Eff => ({ timing: "IMMEDIATE", ...e });
const indicator = (name: string, value: number): Eff => completion({ type: "NATIONAL_INDICATOR", indicator: name, value });
const services = (value: number): Eff => completion({ type: "REGIONAL_SERVICES", value });

const decline = (label = "Deixar passar", description = "Nada muda."): Eff & { id: string; label: string; description: string; effects: Eff[] } => ({
  id: "decline",
  label,
  description,
  publicCost: 0,
  effects: [],
});

interface ProjectSpec {
  id: string;
  title: string;
  situation: string;
  offices: Office[];
  cost: number;
  months: number;
  effects: Eff[];
  maintenance?: number;
  penalty?: number;
  ignore: string;
  category?: "PROJECT" | "INVESTMENT";
}

function project(s: ProjectSpec): unknown {
  return {
    id: s.id,
    version: 1,
    category: s.category ?? "PROJECT",
    title: s.title,
    situation: s.situation,
    eligibleOffices: s.offices,
    expiresAfterMonths: 3,
    options: [
      {
        id: "build",
        label: "Iniciar o programa",
        description: `Reserva ${s.cost} créditos agora, ocupa uma posição de trabalho e conclui em ${s.months} meses.`,
        publicCost: s.cost,
        durationMonths: s.months,
        requiresWorkSlot: true,
        effects: s.effects,
        ...(s.maintenance ? { monthlyMaintenanceAfterCompletion: s.maintenance } : {}),
        cancelPenaltyPct: s.penalty ?? 10,
      },
      decline("Não executar", "Arquiva a proposta. Nada muda."),
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: s.ignore,
  };
}

interface CrisisSpec {
  id: string;
  title: string;
  situation: string;
  offices: Office[];
  damage: number;
  natural: number;
  national?: { indicator: string; value: number }[];
  responseLabel: string;
  responseDescription: string;
  cost: number;
  months: number;
  relief: number;
  influenceCost?: number;
}

function crisis(s: CrisisSpec): unknown {
  return {
    id: s.id,
    version: 1,
    category: "CRISIS",
    title: s.title,
    situation: s.situation,
    eligibleOffices: s.offices,
    expiresAfterMonths: 2,
    options: [
      {
        id: "respond",
        label: s.responseLabel,
        description: s.responseDescription,
        publicCost: s.cost,
        durationMonths: s.months,
        requiresWorkSlot: true,
        ...(s.influenceCost ? { influenceCost: s.influenceCost } : {}),
        effects: [now({ type: "CRISIS_RELIEF", value: s.relief }), completion({ type: "RESOLVE_CRISIS" })],
        cancelPenaltyPct: 0,
      },
      { id: "wait", label: "Aguardar", description: "Não gasta verba, mas a situação segue até se resolver sozinha.", publicCost: 0, effects: [] },
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: "A crise segue seu curso natural e só termina quando se resolver sozinha.",
    crisis: { servicesDamage: s.damage, naturalDurationMonths: s.natural, triggerAtMonth: 0, ...(s.national ? { nationalDamage: s.national } : {}) },
  };
}

interface SimpleOption {
  id: string;
  label: string;
  description: string;
  cost?: number;
  influence?: number;
  effects: Eff[];
}

function simple(
  id: string,
  category: "ARTICULATION" | "OVERSIGHT" | "COMMUNICATION",
  title: string,
  situation: string,
  offices: Office[],
  options: SimpleOption[],
  ignore: string,
): unknown {
  return {
    id,
    version: 1,
    category,
    title,
    situation,
    eligibleOffices: offices,
    expiresAfterMonths: 2,
    options: [
      ...options.map((o) => ({
        id: o.id,
        label: o.label,
        description: o.description,
        publicCost: o.cost ?? 0,
        ...(o.influence ? { influenceCost: o.influence } : {}),
        effects: o.effects,
      })),
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: ignore,
  };
}

const agreement = (label: string, bonus: number, months: number): Eff => now({ type: "AGREEMENT", label, bonus, months });
const trust = (value: number): Eff => now({ type: "TRUST", value });
const flat = (name: string, value: number): Eff => now({ type: "NATIONAL_INDICATOR", indicator: name, value });

export const DECK_CARDS: unknown[] = [
  // ------------------------------------------------------------ projetos (7 além do hospital)
  project({
    id: "project_vocational_training_v1",
    title: "Formação profissional",
    situation: "Escolas técnicas da região {region} pedem cursos ligados às vagas abertas. O programa ocupa uma posição de trabalho por meses.",
    offices: [ECONOMY, PUBLIC_SERVICES, PRESIDENT],
    cost: 6,
    months: 6,
    effects: [indicator("employment", 3), services(2)],
    ignore: "A proposta é arquivada e as vagas continuam sem formação.",
  }),
  project({
    id: "project_road_recovery_v1",
    title: "Recuperação de estradas",
    situation: "Trechos críticos de estrada na região {region} atrasam cargas e socorro. A obra recupera os trechos mais usados.",
    offices: [PUBLIC_SERVICES, PRESIDENT, ECONOMY],
    cost: 9,
    months: 5,
    effects: [services(4), indicator("economicActivity", 2)],
    maintenance: 0.2,
    ignore: "A proposta é arquivada e as estradas seguem deterioradas.",
  }),
  project({
    id: "project_industrial_incentive_v1",
    title: "Incentivo industrial",
    situation: "Um conjunto de indústrias da região {region} pede incentivos para ampliar a produção. Isso aquece negócios, mas pesa nos preços.",
    offices: [ECONOMY, PRESIDENT],
    cost: 10,
    months: 6,
    effects: [indicator("economicActivity", 4), indicator("employment", 2), indicator("costOfLiving", 1)],
    maintenance: 0.4,
    ignore: "A proposta é arquivada e o incentivo não sai.",
  }),
  project({
    id: "project_energy_modernization_v1",
    title: "Modernização energética",
    situation: "A rede elétrica da região {region} é antiga e sujeita a falhas. A modernização é cara e demorada, mas reduz riscos.",
    offices: [PUBLIC_SERVICES, ECONOMY, PRESIDENT],
    cost: 14,
    months: 9,
    effects: [services(5), indicator("economicActivity", 2), indicator("stability", 1)],
    maintenance: 0.4,
    penalty: 15,
    ignore: "A proposta é arquivada e a rede segue vulnerável.",
  }),
  project({
    id: "project_sanitation_v1",
    title: "Programa de saneamento",
    situation: "Bairros da região {region} ainda não têm rede de esgoto. O programa leva água tratada e coleta a mais famílias.",
    offices: [PUBLIC_SERVICES, PRESIDENT],
    cost: 11,
    months: 8,
    effects: [services(7)],
    maintenance: 0.3,
    ignore: "A proposta é arquivada e a região segue sem a obra.",
  }),
  project({
    id: "project_digitalization_v1",
    title: "Digitalização de serviços",
    situation: "Repartições da região {region} ainda usam papel para quase tudo. Digitalizar reduz filas e custos.",
    offices: [ECONOMY, PUBLIC_SERVICES, PRESIDENT],
    cost: 7,
    months: 4,
    effects: [services(3), indicator("economicActivity", 2), indicator("stability", 1)],
    ignore: "A proposta é arquivada e o atendimento segue lento.",
  }),
  project({
    id: "project_research_support_v1",
    title: "Apoio à pesquisa",
    situation: "Universidades da região {region} pedem verba contínua para pesquisa aplicada. O retorno vem a longo prazo.",
    offices: [ECONOMY, PUBLIC_SERVICES],
    cost: 8,
    months: 10,
    effects: [indicator("economicActivity", 3), indicator("employment", 1)],
    ignore: "A proposta é arquivada e a pesquisa segue sem apoio.",
  }),

  // ------------------------------------------------------------ crises (5 além do apagão)
  crisis({
    id: "crisis_flood_v1",
    title: "Enchente",
    situation: "Chuvas fortes alagaram bairros da região {region}. Abrigos e rotas de socorro estão no limite.",
    offices: [PUBLIC_SERVICES, PRESIDENT, ECONOMY],
    damage: 7,
    natural: 4,
    national: [{ indicator: "economicActivity", value: -2 }],
    responseLabel: "Montar operação de socorro",
    responseDescription: "Custa 4 créditos, ocupa uma posição de trabalho por 2 meses e recupera a região mais depressa.",
    cost: 4,
    months: 2,
    relief: 4,
  }),
  crisis({
    id: "crisis_outbreak_v1",
    title: "Surto sanitário",
    situation: "Casos de uma doença infecciosa crescem na região {region}. Hospitais já operam com filas.",
    offices: [PUBLIC_SERVICES, PRESIDENT, ECONOMY],
    damage: 6,
    natural: 4,
    national: [{ indicator: "employment", value: -1 }],
    responseLabel: "Reforçar a vigilância e a vacinação",
    responseDescription: "Custa 3 créditos, ocupa uma posição de trabalho por 2 meses e contém o surto.",
    cost: 3,
    months: 2,
    relief: 3,
  }),
  crisis({
    id: "crisis_strike_v1",
    title: "Greve",
    situation: "Categorias de trabalhadores da região {region} pararam. Serviços e produção sofrem enquanto não há acordo.",
    offices: [ECONOMY, PRESIDENT],
    damage: 2,
    natural: 3,
    national: [
      { indicator: "employment", value: -3 },
      { indicator: "economicActivity", value: -2 },
    ],
    responseLabel: "Abrir uma mesa de negociação",
    responseDescription: "Custa 2 créditos e 3 de influência, ocupa uma posição de trabalho por 1 mês e encerra a greve.",
    cost: 2,
    months: 1,
    relief: 2,
    influenceCost: 3,
  }),
  crisis({
    id: "crisis_price_spike_v1",
    title: "Alta de preços",
    situation: "Preços de itens básicos sobem rápido na região {region} e se espalham pelo país. Famílias cortam gastos.",
    offices: [ECONOMY, PRESIDENT],
    damage: 1,
    natural: 5,
    national: [{ indicator: "costOfLiving", value: 6 }],
    responseLabel: "Medidas de abastecimento",
    responseDescription: "Custa 5 créditos, ocupa uma posição de trabalho por 2 meses e alivia os preços.",
    cost: 5,
    months: 2,
    relief: 1,
  }),
  crisis({
    id: "crisis_logistics_v1",
    title: "Falha logística",
    situation: "Portos e rodovias da região {region} estão congestionados, e cargas ficam paradas.",
    offices: [PUBLIC_SERVICES, ECONOMY, PRESIDENT],
    damage: 3,
    natural: 3,
    national: [{ indicator: "economicActivity", value: -4 }],
    responseLabel: "Ação coordenada de desobstrução",
    responseDescription: "Custa 3 créditos, ocupa uma posição de trabalho por 1 mês e destrava as cargas.",
    cost: 3,
    months: 1,
    relief: 2,
  }),

  // ------------------------------------------------------------ investimentos (5)
  {
    id: "investment_foreign_factory_v1",
    version: 1,
    category: "INVESTMENT",
    title: "Fábrica estrangeira",
    situation: "Um grupo estrangeiro quer abrir uma fábrica na região {region}. Gera empregos cedo, mas exige incentivo. Existe a opção de negociar contrapartidas.",
    eligibleOffices: [ECONOMY, PRESIDENT],
    expiresAfterMonths: 3,
    options: [
      {
        id: "incentive",
        label: "Aceitar com incentivo",
        description: "Reserva 8 créditos, conclui em 4 meses e gera empregos mais cedo, com custo mensal maior.",
        publicCost: 8,
        durationMonths: 4,
        requiresWorkSlot: true,
        effects: [indicator("economicActivity", 3), indicator("employment", 4)],
        monthlyMaintenanceAfterCompletion: 0.5,
        cancelPenaltyPct: 20,
      },
      {
        id: "negotiated",
        label: "Negociar contrapartidas",
        description: "Reserva 11 créditos e 2 de influência, conclui em 6 meses e deixa menos custo mensal e mais capacidade local.",
        publicCost: 11,
        durationMonths: 6,
        requiresWorkSlot: true,
        influenceCost: 2,
        effects: [indicator("economicActivity", 3), indicator("employment", 3), indicator("stability", 1)],
        monthlyMaintenanceAfterCompletion: 0.1,
        cancelPenaltyPct: 15,
      },
      decline("Recusar", "O grupo procura outro país. Nada muda."),
    ],
    onExpire: { type: "DISMISS" },
    ignoreConsequence: "A proposta expira e o grupo se instala em outro país.",
  },
  project({
    id: "investment_national_expansion_v1",
    title: "Expansão de empresa nacional",
    situation: "Uma empresa nacional da região {region} quer ampliar a produção. Custa mais no início e amplia a capacidade local.",
    offices: [ECONOMY, PRESIDENT],
    cost: 10,
    months: 8,
    effects: [indicator("economicActivity", 4), indicator("employment", 3), indicator("stability", 1)],
    maintenance: 0.2,
    penalty: 15,
    category: "INVESTMENT",
    ignore: "A proposta expira e a empresa adia a expansão.",
  }),
  project({
    id: "investment_distribution_center_v1",
    title: "Centro de distribuição",
    situation: "Um centro de distribuição na região {region} encurtaria o caminho das mercadorias e aliviaria preços.",
    offices: [ECONOMY, PUBLIC_SERVICES, PRESIDENT],
    cost: 7,
    months: 5,
    effects: [indicator("economicActivity", 2), indicator("costOfLiving", -2), indicator("employment", 1)],
    maintenance: 0.2,
    category: "INVESTMENT",
    ignore: "A proposta expira e a distribuição segue como está.",
  }),
  project({
    id: "investment_export_project_v1",
    title: "Projeto de exportação",
    situation: "Produtores da região {region} propõem um corredor de exportação. Aquece a atividade, mas pressiona preços internos.",
    offices: [ECONOMY, PRESIDENT],
    cost: 9,
    months: 7,
    effects: [indicator("economicActivity", 4), indicator("costOfLiving", 1)],
    maintenance: 0.3,
    category: "INVESTMENT",
    ignore: "A proposta expira e o corredor não sai do papel.",
  }),
  project({
    id: "investment_tech_hub_v1",
    title: "Polo tecnológico",
    situation: "Empresas de tecnologia e uma universidade da região {region} querem criar um polo. É caro, demorado e de longo retorno.",
    offices: [ECONOMY, PRESIDENT],
    cost: 13,
    months: 10,
    effects: [indicator("economicActivity", 4), indicator("employment", 3)],
    maintenance: 0.5,
    penalty: 15,
    category: "INVESTMENT",
    ignore: "A proposta expira e o polo não é criado.",
  }),

  // ------------------------------------------------------------ articulações (4)
  simple(
    "articulation_bancada_agreement_v1",
    "ARTICULATION",
    "Acordo de bancada",
    "Lideranças de bancadas oferecem apoio aos seus projetos nos próximos meses, em troca de atenção às pautas delas na região {region}.",
    [CHAMBER, SENATE, PRESIDENT],
    [
      { id: "close", label: "Fechar o acordo", description: "Custa 5 de influência. Seus projetos ganham apoio das bancadas por 6 meses.", influence: 5, effects: [agreement("Acordo de bancada", 40, 6)] },
      { id: "refuse", label: "Recusar", description: "Nada muda.", effects: [] },
    ],
    "A oferta expira e nenhum acordo é feito.",
  ),
  simple(
    "articulation_regional_amendment_v1",
    "ARTICULATION",
    "Emenda regional",
    "Parlamentares pedem uma emenda para direcionar verba à região {region}. Em troca, apoiam seus projetos por um tempo.",
    [SENATE, CHAMBER, PUBLIC_SERVICES, ECONOMY],
    [
      {
        id: "support",
        label: "Apoiar a emenda",
        description: "Custa 2 créditos públicos e 3 de influência. Rende +2 de serviços na região e apoio das bancadas por 4 meses.",
        cost: 2,
        influence: 3,
        effects: [now({ type: "REGIONAL_SERVICES", value: 2 }), agreement("Emenda regional", 20, 4)],
      },
      { id: "refuse", label: "Recusar", description: "Nada muda.", effects: [] },
    ],
    "A oferta expira e a emenda não é apoiada.",
  ),
  simple(
    "articulation_conditional_support_v1",
    "ARTICULATION",
    "Apoio condicionado",
    "Uma bancada promete apoio forte se você aceitar uma condição de gasto ligada à região {region}.",
    [CHAMBER, SENATE, PRESIDENT, ECONOMY],
    [
      {
        id: "accept",
        label: "Aceitar a condição",
        description: "Custa 3 créditos públicos. Seus projetos ganham bastante apoio por 3 meses.",
        cost: 3,
        effects: [agreement("Apoio condicionado", 50, 3)],
      },
      { id: "refuse", label: "Recusar", description: "Nada muda.", effects: [] },
    ],
    "A oferta expira e o apoio condicionado não é firmado.",
  ),
  simple(
    "articulation_alliance_break_v1",
    "ARTICULATION",
    "Ruptura de aliança",
    "Uma bancada ameaça romper com seu grupo por causa de um desentendimento sobre a região {region}.",
    [PRESIDENT, CHAMBER, SENATE],
    [
      { id: "negotiate", label: "Negociar para manter a aliança", description: "Custa 4 de influência. A bancada fica.", influence: 4, effects: [] },
      {
        id: "accept",
        label: "Aceitar a ruptura",
        description: "Sem custo agora, mas seus projetos perdem apoio das bancadas por 4 meses.",
        effects: [agreement("Ruptura de aliança", -40, 4)],
      },
    ],
    "Nada acontece de imediato: a bancada segue com a aliança, por ora.",
  ),

  // ------------------------------------------------------------ fiscalizações (3)
  simple(
    "oversight_works_audit_v1",
    "OVERSIGHT",
    "Auditoria de obra",
    "Moradores pedem a conferência de uma obra recente na região {region}. Uma auditoria reforça a confiança nas contas públicas.",
    [COURT, CHAMBER, SENATE],
    [
      { id: "audit", label: "Determinar a auditoria", description: "Custa 1 crédito público. Rende confiança e um pouco de estabilidade.", cost: 1, effects: [trust(2), flat("stability", 1)] },
      decline("Arquivar o pedido", "Nada muda."),
    ],
    "O pedido é arquivado por falta de resposta.",
  ),
  simple(
    "oversight_contract_report_v1",
    "OVERSIGHT",
    "Denúncia de contrato",
    "Chegou uma denúncia sobre um contrato público da região {region}. Encaminhá-la mostra compromisso com a integridade.",
    [COURT, CHAMBER, SENATE, ECONOMY],
    [
      { id: "forward", label: "Encaminhar para apuração", description: "Custa 2 de influência. Rende confiança e estabilidade institucional.", influence: 2, effects: [trust(2), flat("stability", 1)] },
      decline("Arquivar", "Nada muda."),
    ],
    "A denúncia é arquivada por falta de resposta.",
  ),
  simple(
    "oversight_transparency_request_v1",
    "OVERSIGHT",
    "Pedido de transparência",
    "Entidades da sociedade pedem dados abertos sobre os gastos na região {region}.",
    [COURT, CHAMBER, SENATE, PUBLIC_SERVICES],
    [
      { id: "publish", label: "Publicar as informações", description: "Sem custo. Rende confiança.", effects: [trust(2)] },
      decline("Manter reservado", "Nada muda."),
    ],
    "O pedido expira sem resposta.",
  ),

  // ------------------------------------------------------------ comunicações (2)
  simple(
    "communication_national_interview_v1",
    "COMMUNICATION",
    "Entrevista nacional",
    "Uma emissora convida você para uma entrevista sobre os rumos do governo. É uma chance de falar com o país.",
    [PRESIDENT, CHAMBER, SENATE, COURT, ECONOMY, PUBLIC_SERVICES],
    [
      { id: "give", label: "Dar a entrevista", description: "Custa 1 de influência. Rende confiança.", influence: 1, effects: [trust(2)] },
      decline("Recusar o convite", "Nada muda."),
    ],
    "O convite expira sem resposta.",
  ),
  simple(
    "communication_accountability_v1",
    "COMMUNICATION",
    "Prestação de contas",
    "Chegou a hora de apresentar à população o que foi feito no seu cargo, com números e prazos.",
    [PRESIDENT, CHAMBER, SENATE, COURT, ECONOMY, PUBLIC_SERVICES],
    [
      { id: "present", label: "Prestar contas", description: "Sem custo. Rende confiança.", effects: [trust(3)] },
      decline("Adiar", "Nada muda agora."),
    ],
    "O prazo passa sem prestação de contas.",
  ),
];
