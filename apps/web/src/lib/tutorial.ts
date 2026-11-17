import { PROPOSER_OFFICES, type Office } from "@republica/contracts";

export interface HintContext {
  office: Office | null;
  pendingCards: number;
  answeredAny: boolean;
  billsCount: number;
  monthsToElection: number | null;
  electionPhase: "GOVERNMENT" | "CANDIDACY" | "CAMPAIGN";
  ended: boolean;
}

export interface Hint {
  id: string;
  text: string;
  applies: (c: HintContext) => boolean;
}

/**
 * Dicas contextuais, uma por vez, na ordem em que o jogador provavelmente precisa delas.
 * Ninguém precisa ler um manual: a primeira ação aparece sozinha.
 */
export const HINTS: readonly Hint[] = [
  {
    id: "first-card",
    text: "Comece pelas cartas em “Seu gabinete”. Cada uma mostra custo, prazo e consequências antes de você escolher. Nada é cobrado até você clicar.",
    applies: (c) => c.pendingCards > 0 && !c.answeredAny,
  },
  {
    id: "waiting",
    text: "Ainda não há cartas para você. O tempo corre para todos ao mesmo tempo: veja o painel Congresso e a Agenda enquanto isso.",
    applies: (c) => c.pendingCards === 0 && !c.answeredAny,
  },
  {
    id: "congress",
    text: "Leis passam pela Câmara, pelo Senado e pela sanção. Os votos vêm das bancadas: a presidência de cada casa controla a pauta, não o resultado.",
    applies: (c) => c.answeredAny && c.billsCount === 0,
  },
  {
    id: "propose",
    text: "Seu cargo pode protocolar projetos de lei no painel Congresso. Escolha setor, região, investimento e duração; o texto livre é só justificativa.",
    applies: (c) => c.office !== null && PROPOSER_OFFICES.includes(c.office) && c.billsCount === 0,
  },
  {
    id: "opinion",
    text: "Sua aprovação e sua confiança mudam devagar, mês a mês. Cumprir promessas e entregar obras ajuda; o painel Opinião pública mostra o porquê.",
    applies: (c) => c.billsCount > 0 || c.answeredAny,
  },
  {
    id: "election-near",
    text: "A eleição se aproxima. Quando as candidaturas abrirem, escolha um cargo; quem perde continua no jogo em outro cargo.",
    applies: (c) => c.electionPhase === "GOVERNMENT" && c.monthsToElection !== null && c.monthsToElection <= 8,
  },
  {
    id: "election-open",
    text: "As candidaturas estão abertas. Escolha o cargo que quer disputar no painel Eleição; depois use a campanha para ganhar votos.",
    applies: (c) => c.electionPhase === "CANDIDACY",
  },
];

/** A primeira dica aplicável que o jogador ainda não dispensou. */
export function nextHint(ctx: HintContext, dismissed: ReadonlySet<string>): Hint | null {
  if (ctx.ended) return null;
  return HINTS.find((h) => !dismissed.has(h.id) && h.applies(ctx)) ?? null;
}
