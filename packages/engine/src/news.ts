import type { EventDraft } from "./pipeline";

export type NewsCategory = "ANNOUNCEMENT" | "RESULT" | "CRITICISM" | "PRAISE";

/**
 * Notícia gerada por modelo de texto a partir de um fato do motor. Sempre
 * aponta para a origem (projeto, crise...). Nunca inventa fatos mecânicos.
 */
export function news(
  category: NewsCategory,
  text: string,
  source: { type: string; id: string },
): EventDraft {
  return { type: "feed.created", visibility: "PUBLIC", payload: { category, text, source } };
}
