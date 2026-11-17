/** Calendário abstrato: 1 mês = 30 dias simulados, 1 ano = 12 meses. */
export const GAME_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
export const MONTHS_PER_YEAR = 12;

export interface MatchConfig {
  /** Segundos reais para cada mês simulado. Padrão 120; teste acelerado 30. */
  readonly realSecondsPerMonth: number;
  readonly monthsPerTerm: number;
  readonly minHumans: number;
  readonly maxHumans: number;
  /** Distribuição mensal de cartas e crises recorrentes. Desligar só ajuda a isolar testes. */
  readonly recurringCards?: boolean;
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  realSecondsPerMonth: 120,
  monthsPerTerm: 48,
  minHumans: 4,
  maxHumans: 6,
};

export const FAST_TEST_MATCH_CONFIG: MatchConfig = {
  ...DEFAULT_MATCH_CONFIG,
  realSecondsPerMonth: 30,
};

/** Dinheiro é guardado em centésimos de crédito (inteiros), sem erro de ponto flutuante. */
export const CENTS_PER_CREDIT = 100;
export const toCents = (credits: number): number => Math.round(credits * CENTS_PER_CREDIT);

/** Parâmetros fictícios de 02-SISTEMAS-E-BALANCEAMENTO. Regras não carregam números. */
export const ECONOMY = {
  initialTreasuryCredits: 120,
  /**
   * receita = incomeBase + atividade / activityDivisor (créditos por mês). Com atividade 50: 6 + 5 = 11,
   * saldo de +3 por mês. Antes era +2 e o caixa de quem joga vivia zerado (playtest); +4 e +5 deixavam
   * tudo fácil no simulador (serviços 86 a 89, todos os vereditos bons).
   */
  incomeBaseCredits: 6,
  // +10 de atividade = +1 crédito por mês: investir na economia tem retorno visível.
  incomeActivityDivisor: 10,
  baseMonthlyCostCredits: 8,
  initialEconomicActivity: 50,
  initialRegionServices: 50,
  workSlotsPerOffice: 2,
  /** Cartas aguardando decisão por gabinete; as não críticas excedentes ficam em fila. */
  maxPendingCardsPerOffice: 5,
} as const;

/** Prazos e limites do processo legislativo (02-SISTEMAS, seções 5 e 6). */
export const LEGISLATION = {
  agendaDeadlineMonths: 2,
  voteWindowMonths: 0.75,
  sanctionMonths: 1,
  /** Devoluções do Senado à Câmara por emenda. */
  maxReturns: 2,
  maxOpenBillsPerAuthor: 2,
  /** Em centésimos de ponto de apoio. */
  supportBonus: 40,
  /** Ruído por voto: de -noise a +noise, em centésimos. */
  voteNoise: 50,
  /** Faixa de tendência: acima de +band é favorável, até -band é contrária. */
  tendencyBand: 50,
  /** Pontos de serviços públicos por crédito investido, na conclusão do programa. */
  servicesPerCredit: 0.75,
  /** Programas curtos rendem menos por crédito; longos, mais. */
  durationFactor: { 3: 0.8, 6: 1, 12: 1.3 } as Readonly<Record<number, number>>,
} as const;

/** População, confiança e comunicação (02-SISTEMAS, seções 9 a 11). Números fictícios. */
export const POPULATION = {
  initialTrust: 50,
  /**
   * Cartas sobem a confiança só até aqui (opções grátis de "prestar contas" repetidas levavam a
   * 90). Acima disso, só promessas cumpridas e denúncias. Perdas não têm limite.
   */
  cardTrustCap: 70,
  initialApproval: 50,
  initialEmployment: 50,
  initialCostOfLiving: 50,
  initialStability: 70,
  /** novaAprovacao = retention * anterior + (1 - retention) * avaliacaoAtual */
  approvalRetention: 0.8,
  /** avaliacao = conditions + trust + attributed (pesos somam 1) */
  weights: { conditions: 0.55, trust: 0.25, attributed: 0.2 },
  /** Cada ponto atribuído vira este tanto na nota de resultados (0 a 100, neutro 50). */
  attributedScale: 2,
  /** Parte das condições que vem do indicador regional (o resto é a média nacional). */
  regionalShare: 0.7,
  /** Resultados atribuídos perdem este tanto a cada mês. */
  attributedDecay: 0.9,
  /** Distribuição de crédito (02-SISTEMAS, seção 10). */
  credit: { author: 0.35, executor: 0.35, supporters: 0.3 },
  /** Pesos dos perfis por região; cada linha soma 1. Ordem: trabalho, negócios, serviços, integridade. */
  profileWeights: {
    NORTE: [0.25, 0.2, 0.3, 0.25],
    NORDESTE: [0.3, 0.2, 0.3, 0.2],
    CENTRO_OESTE: [0.25, 0.3, 0.25, 0.2],
    SUDESTE: [0.25, 0.3, 0.2, 0.25],
    SUL: [0.2, 0.25, 0.3, 0.25],
  } as Readonly<Record<string, readonly number[]>>,
  /** Efeito nacional por setor de lei, por 5 créditos de investimento, na conclusão. */
  sectorEffects: {
    HEALTH: { servicesShare: 1, employment: 0, economicActivity: 0, costOfLiving: 0 },
    EDUCATION: { servicesShare: 0.6, employment: 1, economicActivity: 0, costOfLiving: 0 },
    INFRASTRUCTURE: { servicesShare: 0.5, employment: 0, economicActivity: 2, costOfLiving: 1 },
  } as Readonly<Record<string, { servicesShare: number; employment: number; economicActivity: number; costOfLiving: number }>>,
} as const;

/** Comunicados com efeito político (01-GAME-DESIGN, seção 7). */
export const COMMUNICATION = {
  cooldownRealSeconds: 30,
  perMonth: 3,
  explainTrust: 2,
  /** Cada comunicado repetido sobre o mesmo fato vale esta fração do anterior. */
  repeatFactor: 0.5,
  maxPendingPromises: 3,
  promiseKeptTrust: 6,
  promiseBrokenTrust: -10,
  /** Variação mínima de aprovação para uma reação em notícia. */
  reactionThreshold: 3,
} as const;

/** Fiscalização e corrupção (02-SISTEMAS, seções 7 e 12). Parâmetros não aparecem para outros jogadores. */
export const INTEGRITY = {
  initialInfluence: 30,
  /** Primeira proposta clandestina e intervalo entre as seguintes. */
  firstOfferMonth: 3,
  offerEveryMonths: 5,
  /** Risco mensal de descoberta por esquema, em pontos percentuais. */
  baseRiskPct: 5,
  investigationRiskPct: 15,
  repeatRiskPct: 5,
  maxRiskPct: 80,
  /** Sem investigação aberta, a suspeita vira investigação de ofício depois disto. */
  autoOpenMonths: 1,
  investigationMonths: 3,
  evidenceStrength: 20,
  /** Quem vota condenar, por limiar de força da evidência. Quatro membros virtuais. */
  virtualThresholds: [40, 55, 70, 85],
  /** Condenar exige este número de votos entre cinco. */
  condemnVotes: 3,
  suspicionTrustLoss: 3,
  acquittalTrustGain: 3,
  guiltyTrustLoss: 15,
  guiltyInfluenceLoss: 15,
  /** Multa: percentual dos recursos pessoais. */
  finePct: 50,
  /** Restrição temporária de candidatura após decisão concluída, em meses. */
  restrictionMonths: 12,
  guiltyStabilityLoss: 2,
  reportTrustGain: 3,
  // Denunciar rende mais influência que aceitar (scheme influenceGain = 2).
  reportInfluenceGain: 3,
} as const;

/** Eleições e sucessão (02-SISTEMAS, seções 13 e 14). Os meses contam a partir do fim do mandato. */
export const ELECTION = {
  /** Candidaturas abrem no início do mês 42: 7 meses antes do fim. */
  candidacyOpensBeforeEndMonths: 7,
  /** Fecham no fim do mês 43: 5 meses antes do fim. */
  candidacyClosesBeforeEndMonths: 5,
  /** Pesquisas ao fim dos meses 44 a 47. */
  pollsBeforeEndMonths: [4, 3, 2, 1],
  initialCampaignUnits: 3,
  monthlyCampaignUnits: 1,
  /** Eleitores virtuais por região em cada disputa. */
  votersPerRegion: 200,
  /** Softmax por eleitor: quanto menor, mais a nota decide e menos o acaso. */
  temperature: 6,
  weights: { approval: 0.4, trust: 0.25, deliveries: 0.25, campaign: 0.1 },
  /** Entregas e promessas: 50 + pontos por resultado atribuído + bônus por promessa. */
  deliveries: { perPoint: 1.5, kept: 4, broken: -6 },
  /**
   * Candidato virtual: um adversário médio, não um figurante. Calibrado com `npm run simulate`:
   * bots no automático (entregam, mas sem campanha) vencem cerca de 2 em 3 disputas.
   * `raceSwing` sorteia a força dele na disputa toda; `approvalSpread`, por região.
   */
  virtual: { approvalBase: 64, raceSwing: 10, approvalSpread: 10, trust: 57, deliveries: 55, campaign: 20 },
  campaign: { rallyCost: 1, rallyPoints: 12, mediaCost: 2, mediaPoints: 5 },
  /** Margem de erro divulgada nas pesquisas, em pontos percentuais. */
  pollMarginPoints: 4,
} as const;

/** Baralho e ritmo de cartas (01-GAME-DESIGN, seção 8). */
export const DECK = {
  /** Chance mensal de um humano receber uma carta recorrente do seu cargo. */
  dealChancePct: 65,
  /** Não distribui carta nova a quem já espera por tantas. */
  maxPendingToDeal: 3,
  /** Mesma carta não volta ao mesmo jogador antes disto. */
  repeatCooldownMonths: 12,
  /** Novas crises a cada tantos meses, respeitando o intervalo mínimo em tempo real. */
  crisisEveryMonths: 5,
  firstCrisisWaveMonth: 6,
  /** No máximo uma crise grave a cada três minutos reais. */
  crisisMinGapRealSeconds: 180,
} as const;

/** Agentes virtuais por desconexão (01-GAME-DESIGN, seção 11). */
export const AGENTS = {
  /** Ausência, em tempo real com o relógio andando, até o agente assumir. */
  takeoverAfterRealSeconds: 60,
  /** Cartas só são decididas pelo agente perto do vencimento. */
  deadlineLeadMonths: 1,
  /** O agente não gasta o que deixaria o tesouro abaixo disto (exceto em crise). */
  treasuryReserveCredits: 20,
  influenceReserve: 10,
  maxCommandsPerPass: 3,
  /** Bot (vaga preenchida no lobby) protocola um projeto a cada tantos meses, se não tiver outro aberto. */
  botProposeEveryMonths: 4,
} as const;

/**
 * Impostos (federais pela Presidência; estadual pelo Governador). Níveis 0 a 3; o nível 1 é neutro.
 * Cada nível acima de 1 rende mais e cobra um efeito; abaixo, rende menos e alivia.
 */
export const TAXES = {
  defaultLevel: 1,
  /** Meses de jogo entre duas mudanças do mesmo imposto (evita vai e vem). */
  changeCooldownMonths: 3,
  income: { revenuePerLevelCredits: 2, conditionsPerLevel: 3 },
  consumption: { revenuePerLevelCredits: 2, costOfLivingPerLevelPerMonth: 0.3 },
  corporate: { revenuePerLevelCredits: 2, activityPerLevelPerMonth: 0.3, employmentPerLevelPerMonth: 0.2 },
  state: {
    /** Receita mensal da região no nível neutro e por nível acima/abaixo, em créditos. */
    baseRevenueCredits: 0.5,
    revenuePerLevelCredits: 0.5,
    /** Pontos de serviço público por crédito investido pelo Governador. */
    servicesPerCredit: 0.25,
    /** Governo regional sem jogador (agente) investe o caixa quando junta este valor. */
    virtualInvestAtCredits: 4,
    /** Avaliação local e custo de vida (nacional, dividido pelas regiões) por nível acima do neutro. */
    conditionsPerLevel: 3,
    costOfLivingPerLevelPerMonth: 0.06,
    /** Maior investimento de uma vez, em créditos. */
    maxInvestCredits: 5,
  },
} as const;

/**
 * Ministérios (presidencialismo de coalizão). Custos em influência da Presidência.
 * Efeitos multiplicados pela competência: forte 1, média 0,6.
 */
export const CABINET = {
  competence: { FORTE: 1, MEDIA: 0.6 },
  /** Indicado de partido é mais barato; técnico sem partido é mais competente e mais caro. */
  appointCost: { party: 3, tech: 6 },
  dismissCost: 3,
  /** Membros do partido do demitido perdem isto de influência. */
  dismissPartyPenalty: 2,
  /** Meses entre duas mudanças no mesmo ministério. */
  changeCooldownMonths: 3,
  /** Membros de partido com ministro: +1 de influência a cada tantos meses. */
  // Calibrado com `npm run simulate` (2 partidos de bots): o primeiro corte dava influência média 70.
  partyInfluenceGain: 1,
  partyInfluenceEveryMonths: 4,
  /** Apoio extra das bancadas aos projetos de membros de partido com ministro. */
  partyBancadaBonus: 0.1,
  effects: {
    fazendaIncomeCredits: 1,
    /** Fração extra de serviço público nas leis do setor ao concluir. */
    sectorProgramBonus: 0.2,
    justicaStabilityPerMonth: 0.06,
    casaCivilBancadaBonus: 0.1,
  },
} as const;

/** Fim de sessão (02-SISTEMAS, seção 15). */
export const SESSION = {
  score: { contribution: 0.4, trust: 0.25, objective: 0.2, trajectory: 0.15 },
  /** Colapso: abaixo deste valor por este número de meses seguidos. */
  collapseBelow: 10,
  collapseMonths: 3,
  /** Votação da sala ao fim do mandato, antes de continuar por padrão. */
  continuationVoteMonths: 2,
  /** Ver objetivos: progresso de 0 a 100 em relação a estas metas. */
  // Meta de serviços recalibrada com governadores (investimento regional): ver `npm run simulate`.
  objectives: { servicesTarget: 85, infrastructureTarget: 2, influenceTarget: 78, clandestineTargetCredits: 8 },
} as const;

/** Roteiro da demonstração do Marco 2. */
export const DEMO_SCHEDULE = {
  hospitalDeliveryMonth: 0,
} as const;

/** gameDelta = realDelta * speedMultiplier */
export function speedMultiplier(config: MatchConfig): number {
  return GAME_MONTH_MS / (config.realSecondsPerMonth * 1000);
}

/**
 * Ganhos de influência por boa atuação (02-SISTEMAS, Ajuste pós-Marco 8). A influência se gasta em
 * acordos, negociações e respostas de crise; estas são as fontes honestas que a repõem.
 */
export const INFLUENCE = {
  /** Ganho passivo por estar no cargo, a cada `passiveEveryMonths` meses. */
  passiveGain: 1,
  passiveEveryMonths: 2,
  /** Autor de projeto de lei sancionado. */
  billSanctionedAuthor: 3,
  /** Executor de obra concluída. */
  projectCompleted: 2,
  /** Quem concluiu a resposta que encerrou uma crise. */
  crisisResolved: 2,
  /** Vencedor de eleição, por cargo conquistado. */
  electionWon: 5,
  /** Partidos: efeitos leves, só em influência. */
  party: {
    /** Cada governista, a cada lei sancionada. */
    governingLawSanctioned: 1,
    /** Cada membro da oposição, quando um projeto de autor governista é rejeitado ou vetado. */
    oppositionGovernmentBillDefeated: 1,
    /** Extra para denúncia feita por alguém da oposição. */
    oppositionReportBonus: 1,
  },
  max: 100,
} as const;
