import type { Passage, QueryPlan } from "./rag.ts";

export const retrievalKeywordPrompt = `Translate the question into search keywords for finding excerpts in scientific papers. Return {language, keywords}, where language is vi or en and keywords is an array of one to six English search terms. Find passages that could answer the question.
Use short independent terms or two-word phrases. Include exact named studies, organisms, scientific names, datasets, places, abbreviations and experimental groups. Copy every numeric value and unit exactly if included. Never add a numeric value.
Include terms for each requested measurement or method. In multi-study questions, include terms for both studies and their requested evidence. Use standard scientific English and searchable terms that could occur verbatim in a paper. Omit filler such as study, overview, question words, generic numbers of results, and phrases that describe the user's request. Do not invent answers or use search operators.`;

export type RetrievalPolicy = {
  lexical: number; vector: number; lexicalWeight: number; vectorWeight: number;
  rerank?: "coverage" | "title";
};

export const retrievalCandidatePool = { lexical: 60, vector: 24 } as const;
export const originalRetrieval: RetrievalPolicy = {
  ...retrievalCandidatePool, lexicalWeight: 1, vectorWeight: 1,
};
export const coverageRetrieval: RetrievalPolicy = { ...originalRetrieval, rerank: "coverage" };
export const reciprocalRankConstant = 60;
export const multiQueryConfig = {
  maxSubqueries: 8,
  defaultRanking: coverageRetrieval,
  studyQuota: 2,
  maxQuotaStudies: 8,
  neighborTopSeeds: 4,
  neighborMax: 6,
  neighborScoreFactor: 0.99,
} as const;

const stop = new Set("a an and at by about the in from for of on or to was is were what how which whom where study studies research paper results method methods overview effects used using two data cua o la va cac nhung nao cho trong nhu the nao ve co duoc tu bang bao nhieu voi nghien cuu bai".split(" "));
export function terms(text: string) {
  return (text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1 && !stop.has(word))
    .map((word) => word.length > 4 ? word.replace(/(?:ies|s)$/u, (suffix) => suffix === "ies" ? "y" : "") : word);
}

export function keywordQuery(terms: string[]) {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const term of terms) {
    for (const token of term.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu) ?? []) {
      const normalized = token.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      tokens.push(`"${token.replaceAll('"', " ")}"`);
    }
  }
  return tokens.join(" OR ");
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
  const finish = (ordered: Passage[]) => {
    const head = ordered.slice(0, originalRetrieval.lexical);
    return [...head, ...ordered.slice(head.length).filter(({ lexicalRank }) => lexicalRank !== null)];
  };
  if (!policy.rerank || !ranked.length) return finish(ranked.sort(sorted));
  const query = [...new Set(terms([question, ...(queryPlan.terms ?? [])].join(" ")))];
  if (!query.length) return finish(ranked.sort(sorted));
  const understanding = queryPlan.understanding;
  const phrases = understanding?.intent === "lookup" ? requirementPhrases([...understanding.requirements, ...understanding.constraints]) : [];
  const normalized = ranked.map((p) => ({
    passage: p, body: new Set(terms(p.content)), heading: new Set(terms([p.title, p.section].join(" "))),
  }));
  const weights = query.map((word) => Math.log1p(normalized.length / (1 + normalized.filter(({ body, heading }) =>
    body.has(word) || heading.has(word)).length)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const maxRrf = Math.max(...ranked.map((p) => p.score));
  return finish(normalized.map(({ passage, body, heading }) => {
    const coverage = (words: Set<string>) => query.reduce((sum, word, i) => sum + (words.has(word) ? weights[i] : 0), 0) / total;
    const boost = policy.rerank === "title" ? .4 * coverage(body) + .6 * coverage(heading) : coverage(body);
    return { ...passage, score: .55 * passage.score / maxRrf + .45 * boost + .35 * phraseCoverage(passage.content, phrases) };
  }).sort(sorted));
}

const phraseWords = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

export function requirementPhrases(requests: readonly string[]) {
  const phrases = new Set<string>();
  for (const text of requests) {
    const words = phraseWords(text);
    for (let i = 1; i < words.length; i++) {
      if (terms(words[i - 1]!).length && terms(words[i]!).length) phrases.add(words.slice(i - 1, i + 1).join(" "));
    }
  }
  return [...phrases];
}

export function phraseCoverage(text: string, phrases: readonly string[]) {
  if (!phrases.length) return 0;
  const body = ` ${phraseWords(text).join(" ")} `;
  return phrases.some((phrase) => body.includes(` ${phrase} `)) ? 1 : 0;
}

export type RetrievalSubquery = {
  id: string;
  kind: "original" | "requirement" | "subject_criterion";
  label: string;
  vectorTexts: string[];
  lexicalQuery: string;
  subject?: string;
  criterion?: string;
  requirement?: string;
};

const cleanText = (value: string | undefined | null) => value?.trim().replace(/\s+/gu, " ") ?? "";
const folded = (value: string) => cleanText(value).normalize("NFKD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase();
const uniqueText = (values: string[]) => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const cleaned = cleanText(value);
    if (!cleaned) continue;
    const key = folded(cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
};

function queryAnchors(question: string, queryPlan: QueryPlan) {
  const understanding = queryPlan.understanding;
  const plannerTerms = queryPlan.terms ?? [];
  const numbers = question.match(/\d+(?:[.,]\d+)?(?:\s*(?:°\s*[CF]|%|mg|mL|g|L|d|h))?/giu) ?? [];
  return uniqueText([
    ...(understanding?.constraints ?? []),
    ...plannerTerms.filter((term) => /\d/.test(term)),
    ...numbers,
  ]);
}

function keywordText(values: string[]) {
  return keywordQuery(uniqueText(values));
}

export function buildRetrievalSubqueries(
  question: string, queryPlan: QueryPlan, options: { maxSubqueries?: number } = {},
): RetrievalSubquery[] {
  const maxSubqueries = Math.max(1, options.maxSubqueries ?? multiQueryConfig.maxSubqueries);
  const originalQuestion = cleanText(queryPlan.question ?? question);
  const plannerTerms = uniqueText(queryPlan.terms ?? []);
  const englishVariant = cleanText(plannerTerms.join(" "));
  const language = queryPlan.language;
  const anchors = queryAnchors(originalQuestion || question, queryPlan);
  const vectorTextsFor = (parts: string[]) => {
    const base = cleanText([...parts, ...anchors].join(" "));
    if (language === "vi" && englishVariant) return uniqueText([base, englishVariant]);
    return uniqueText([base]);
  };
  const subqueries: RetrievalSubquery[] = [];
  const seen = new Set<string>();
  const add = (subquery: RetrievalSubquery) => {
    if (subqueries.length >= maxSubqueries) return;
    const key = `${folded(subquery.lexicalQuery)}\u0000${subquery.vectorTexts.map(folded).join("\u0000")}`;
    if (seen.has(key)) return;
    seen.add(key);
    subqueries.push(subquery);
  };
  add({
    id: "original",
    kind: "original",
    label: "original",
    vectorTexts: vectorTextsFor([originalQuestion || cleanText(question)]),
    lexicalQuery: queryPlan.lexicalQuery,
  });
  const understanding = queryPlan.understanding;
  if (!understanding) return subqueries;

  const subjects = uniqueText(understanding.comparison?.subjects ?? []);
  const criteria = uniqueText(understanding.comparison?.criteria ?? []);
  const requirements = uniqueText(understanding.requirements);
  const entitySubjects = understanding.intent === "compare" || understanding.intent === "synthesize"
    || (requirements.length > 1 && understanding.entities.length > 1)
    ? uniqueText(understanding.entities) : [];
  const subjectPool = subjects.length ? subjects : entitySubjects;
  const comparable = understanding.intent === "compare" || understanding.intent === "synthesize"
    || Boolean(understanding.comparison);
  if (!comparable && requirements.length <= 1 && subjectPool.length < 2) return subqueries;

  for (const [requirementIndex, requirement] of requirements.entries()) {
    const related = subjectPool.filter((subject) => folded(requirement).includes(folded(subject)));
    const targets = related.length ? related : [undefined];
    for (const [subjectIndex, subject] of targets.entries()) {
      add({
        id: `requirement-${requirementIndex}${subject ? `-subject-${subjectPool.indexOf(subject)}` : `-${subjectIndex}`}`,
        kind: "requirement",
        label: [subject, requirement].filter(Boolean).join(" · "),
        vectorTexts: vectorTextsFor([subject ?? "", requirement]),
        lexicalQuery: keywordText([subject ?? "", requirement, ...plannerTerms, ...anchors]),
        requirement,
        ...(subject ? { subject } : {}),
      });
    }
  }
  const outcomes = criteria.length ? criteria : requirements;
  if (subjectPool.length && outcomes.length && (comparable || subjectPool.length > 1)) {
    for (const [subjectIndex, subject] of subjectPool.entries()) {
      for (const [outcomeIndex, outcome] of outcomes.entries()) {
        add({
          id: `subject-${subjectIndex}-outcome-${outcomeIndex}`,
          kind: "subject_criterion",
          label: `${subject} · ${outcome}`,
          vectorTexts: vectorTextsFor([subject, outcome]),
          lexicalQuery: keywordText([subject, outcome, ...plannerTerms, ...anchors]),
          subject,
          criterion: outcome,
        });
      }
    }
  }
  return subqueries;
}

export function fuseRetrievalRows(groups: Passage[][]): Passage[] {
  const fused = new Map<string, Passage>();
  for (const group of groups) {
    for (const row of group) {
      const existing = fused.get(row.chunkId);
      if (!existing) {
        fused.set(row.chunkId, { ...row });
        continue;
      }
      const lexicalRank = existing.lexicalRank === null ? row.lexicalRank
        : row.lexicalRank === null ? existing.lexicalRank : Math.min(existing.lexicalRank, row.lexicalRank);
      const vectorRank = existing.vectorRank === null ? row.vectorRank
        : row.vectorRank === null ? existing.vectorRank : Math.min(existing.vectorRank, row.vectorRank);
      const cosineSimilarity = existing.cosineSimilarity === null ? row.cosineSimilarity
        : row.cosineSimilarity === null ? existing.cosineSimilarity : Math.max(existing.cosineSimilarity, row.cosineSimilarity);
      fused.set(row.chunkId, {
        ...existing, lexicalRank, vectorRank, cosineSimilarity,
        score: existing.score + row.score,
      });
    }
  }
  return [...fused.values()].sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId));
}

export function studyKey(passage: Pick<Passage, "doi" | "sourcePath">) {
  return passage.doi ?? passage.sourcePath;
}

export function orderPassagesWithStudyQuota(
  passages: Passage[],
  options: { enabled?: boolean; quota?: number; maxStudies?: number } = {},
): Passage[] {
  if (!options.enabled) return passages;
  const quota = Math.max(1, options.quota ?? multiQueryConfig.studyQuota);
  const maxStudies = Math.max(1, options.maxStudies ?? multiQueryConfig.maxQuotaStudies);
  const studies: string[] = [];
  const byStudy = new Map<string, Passage[]>();
  for (const passage of passages) {
    const key = studyKey(passage);
    if (!byStudy.has(key)) {
      if (studies.length >= maxStudies) continue;
      studies.push(key);
      byStudy.set(key, []);
    }
    byStudy.get(key)!.push(passage);
  }
  if (studies.length < 2) return passages;
  const isSummary = (passage: Passage) => passage.pageStart === 1
    && /\babstract\b/iu.test(`${passage.section ?? ""} ${passage.content.slice(0, 2_000)}`);
  studies.sort((a, b) => Number(byStudy.get(b)!.some(isSummary)) - Number(byStudy.get(a)!.some(isSummary)));
  const priority = (passage: Passage) => {
    const summary = isSummary(passage);
    const neighbor = passage.expandedFrom !== undefined;
    return (summary ? 0 : 2) + (neighbor ? 1 : 0);
  };
  for (const list of byStudy.values()) {
    const original = list.map((passage, index) => ({ passage, index }));
    original.sort((a, b) => priority(a.passage) - priority(b.passage) || a.index - b.index);
    list.splice(0, list.length, ...original.map(({ passage }) => passage));
  }
  const picked = new Set<string>();
  const ordered: Passage[] = [];
  for (let round = 0; round < quota; round++) {
    for (const key of studies) {
      const passage = byStudy.get(key)?.[round];
      if (!passage || picked.has(passage.chunkId)) continue;
      picked.add(passage.chunkId);
      ordered.push(passage);
    }
  }
  for (const passage of passages) {
    if (picked.has(passage.chunkId)) continue;
    picked.add(passage.chunkId);
    ordered.push(passage);
  }
  return ordered;
}

export function insertNeighborPassages(
  passages: Passage[],
  neighbors: Passage[],
  options: { topSeeds?: number; maxNeighbors?: number } = {},
): Passage[] {
  if (!neighbors.length || !passages.length) return passages;
  const topSeeds = Math.max(1, options.topSeeds ?? multiQueryConfig.neighborTopSeeds);
  const maxNeighbors = Math.max(1, options.maxNeighbors ?? multiQueryConfig.neighborMax);
  const seeds = passages.slice(0, topSeeds);
  const seedById = new Map(seeds.map((seed) => [seed.chunkId, seed]));
  const existing = new Set(passages.map((passage) => passage.chunkId));
  const bySeed = new Map<string, Passage[]>();
  const scheduled = new Set<string>();
  for (const neighbor of neighbors) {
    if (!neighbor.expandedFrom || scheduled.size >= maxNeighbors) continue;
    const seed = seedById.get(neighbor.expandedFrom);
    if (!seed || existing.has(neighbor.chunkId) || scheduled.has(neighbor.chunkId)) continue;
    if (studyKey(seed) !== studyKey(neighbor)) continue;
    if (Math.abs((neighbor.chunkIndex ?? 0) - (seed.chunkIndex ?? 0)) !== 1) continue;
    scheduled.add(neighbor.chunkId);
    const list = bySeed.get(seed.chunkId) ?? [];
    list.push({ ...neighbor, score: seed.score * multiQueryConfig.neighborScoreFactor });
    bySeed.set(seed.chunkId, list);
  }
  const ordered: Passage[] = [];
  const inserted = new Set<string>();
  for (const seed of seeds) {
    ordered.push(seed);
    inserted.add(seed.chunkId);
    const adjacent = (bySeed.get(seed.chunkId) ?? []).sort((a, b) => a.chunkIndex - b.chunkIndex);
    for (const neighbor of adjacent) {
      if (inserted.has(neighbor.chunkId)) continue;
      inserted.add(neighbor.chunkId);
      ordered.push(neighbor);
    }
  }
  for (const passage of passages) {
    if (inserted.has(passage.chunkId)) continue;
    inserted.add(passage.chunkId);
    ordered.push(passage);
  }
  return ordered;
}
