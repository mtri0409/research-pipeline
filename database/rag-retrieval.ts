import type { Passage, QueryPlan } from "./rag.ts";

export const retrievalKeywordPrompt = `Translate the question into search keywords for finding excerpts in scientific papers. Return {language, keywords}, where language is vi or en and keywords is an array of one to six English search terms. Find passages that could answer the question.
Use short independent terms or two-word phrases. Include exact named studies, organisms, scientific names, datasets, places, abbreviations and experimental groups. Copy every numeric value and unit exactly if included. Never add a numeric value.
Include terms for each requested measurement or method. In multi-study questions, include terms for both studies and their requested evidence. Use standard scientific English and searchable terms that could occur verbatim in a paper. Omit filler such as study, overview, question words, generic numbers of results, and phrases that describe the user's request. Do not invent answers or use search operators.`;

export type RetrievalPolicy = {
  lexical: number; vector: number; lexicalWeight: number; vectorWeight: number;
  rerank?: "coverage" | "title";
};

export const originalRetrieval: RetrievalPolicy = { lexical: 30, vector: 12, lexicalWeight: 1, vectorWeight: 1 };
export const coverageRetrieval: RetrievalPolicy = { ...originalRetrieval, rerank: "coverage" };
export const reciprocalRankConstant = 60;

const stop = new Set("a an and at by about the in from for of on or to was is were what how which whom where study studies research paper results method methods overview effects used using two data cua o la va cac nhung nao cho trong nhu the nao ve co duoc tu bang bao nhieu voi nghien cuu bai".split(" "));
function terms(text: string) {
  return (text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1 && !stop.has(word))
    .map((word) => word.length > 4 ? word.replace(/(?:ies|s)$/u, (suffix) => suffix === "ies" ? "y" : "") : word);
}

export function rankCandidates(candidates: Passage[], question: string, queryPlan: QueryPlan, policy: RetrievalPolicy): Passage[] {
  const ranked = candidates.flatMap((passage) => {
    const lexicalRank = passage.lexicalRank !== null && passage.lexicalRank <= policy.lexical ? passage.lexicalRank : null;
    const vectorRank = passage.vectorRank !== null && passage.vectorRank <= policy.vector ? passage.vectorRank : null;
    if (lexicalRank === null && vectorRank === null) return [];
    const score = (lexicalRank === null ? 0 : policy.lexicalWeight / (reciprocalRankConstant + lexicalRank))
      + (vectorRank === null ? 0 : policy.vectorWeight / (reciprocalRankConstant + vectorRank));
    return [{ ...passage, lexicalRank, vectorRank, cosineSimilarity: vectorRank === null ? null : passage.cosineSimilarity, score }];
  });
  const sorted = (a: Passage, b: Passage) => b.score - a.score || a.chunkId.localeCompare(b.chunkId);
  if (!policy.rerank || !ranked.length) return ranked.sort(sorted).slice(0, originalRetrieval.lexical);
  const query = [...new Set(terms([question, ...(queryPlan.terms ?? [])].join(" ")))];
  if (!query.length) return ranked.sort(sorted).slice(0, originalRetrieval.lexical);
  const normalized = ranked.map((p) => ({
    passage: p, body: new Set(terms(p.content)), heading: new Set(terms([p.title, p.section].join(" "))),
  }));
  const weights = query.map((word) => Math.log1p(normalized.length / (1 + normalized.filter(({ body, heading }) =>
    body.has(word) || heading.has(word)).length)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const maxRrf = Math.max(...ranked.map((p) => p.score));
  return normalized.map(({ passage, body, heading }) => {
    const coverage = (words: Set<string>) => query.reduce((sum, word, i) => sum + (words.has(word) ? weights[i] : 0), 0) / total;
    const boost = policy.rerank === "title" ? .4 * coverage(body) + .6 * coverage(heading) : coverage(body);
    return { ...passage, score: .55 * passage.score / maxRrf + .45 * boost };
  }).sort(sorted).slice(0, originalRetrieval.lexical);
}
