import { z } from "zod";

/**
 * Questionário do primeiro teste com amigos (05-PLANO, "Primeiro teste com amigos").
 * Não é estado de jogo: fica guardado à parte e só entra no relatório de playtest.
 * Respostas são o índice da opção escolhida; nada aqui altera a partida.
 */
export interface FeedbackQuestion {
  id: string;
  text: string;
  options: readonly string[];
}

const SCALE = ["Nada", "Pouco", "Mais ou menos", "Bastante", "Totalmente"] as const;

export const FEEDBACK_QUESTIONS: readonly FeedbackQuestion[] = [
  { id: "understood", text: "Você entendeu o que podia fazer?", options: SCALE },
  { id: "mattered", text: "Suas decisões fizeram diferença?", options: SCALE },
  { id: "negotiated", text: "Precisou negociar com outros jogadores?", options: ["Não", "Um pouco", "Bastante"] },
  { id: "waited", text: "Ficou esperando outro jogador para agir?", options: ["Nunca", "Às vezes", "Muitas vezes"] },
  { id: "support", text: "Entendeu por que ganhou ou perdeu apoio?", options: SCALE },
  { id: "again", text: "Jogaria de novo com outro cargo?", options: ["Não", "Talvez", "Sim"] },
];

export const FEEDBACK_COMMENT_MAX = 500;

export const FeedbackSubmitSchema = z.strictObject({
  answers: z.record(z.string(), z.number().int().min(0).max(4)).refine(
    (a) =>
      Object.entries(a).every(([id, v]) => {
        const q = FEEDBACK_QUESTIONS.find((x) => x.id === id);
        return q !== undefined && v < q.options.length;
      }),
    "Resposta fora das opções.",
  ),
  comment: z
    .string()
    .transform((s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim())
    .pipe(z.string().max(FEEDBACK_COMMENT_MAX))
    .default(""),
});
export type FeedbackSubmit = z.infer<typeof FeedbackSubmitSchema>;
