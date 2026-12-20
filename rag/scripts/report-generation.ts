import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { GenerationTrace, RagAnswer } from "../src/server/rag/rag.ts";

const { values } = parseArgs({ options: {
  input: { type: "string" }, ratings: { type: "string" },
} });
if (!values.input) throw new Error("--input is required");
type GoldRating = { gold?: "strict" | "partial" | "incorrect"; correctedPremise?: boolean };
type Row = {
  id: string; profile: string; expected_behavior: "answer" | "clarify" | "correct_premise" | "abstain";
  category: string; difficulty: string; split: string; language: string;
  queryMethod: string; ms: number;
  answer: RagAnswer | { status: "needs_clarification" | "error" };
  trace: GenerationTrace;
};
type GoldRecord = {
  id: string; gold_answer: string | null; verification_status: string;
  gold_evidence_groups: { alternatives: { doi: string; pdf_page: number }[] }[];
};
const benchmark = JSON.parse(await readFile(new URL("../benchmarks/benchmark_200/benchmark_200.json", import.meta.url), "utf8")) as GoldRecord[];
const gold = new Map(benchmark.map((record) => [record.id, record]));
const ratings: Record<string, Record<string, GoldRating>> = values.ratings ? JSON.parse(await readFile(values.ratings, "utf8")) : {};
const rows = (await readFile(values.input, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Row);
const byProfile = new Map<string, Map<string, Row>>();
for (const row of rows) {
  const turns = byProfile.get(row.profile) ?? new Map();
  turns.set(row.id, row);
  byProfile.set(row.profile, turns);
}

for (const [profile, turns] of byProfile) {
  const summary = {
    profile, turns: turns.size, errors: 0, behaviorMatches: 0, behaviorScored: 0, behaviorUnjudged: [] as string[],
    goldStrict: 0, goldAtLeastPartial: 0, goldGraded: 0, goldUngraded: [] as string[],
    grounded: 0, quotes: 0, invalidCitations: 0, doiHits: 0, doiTotal: 0, pageHits: 0, pageTotal: 0,
    retrievalExcluded: [] as string[], eligibleDoiHits: 0, eligibleDoiTotal: 0, eligiblePageHits: 0, eligiblePageTotal: 0,
    falseAbstain: [] as string[], falseClarify: [] as string[], fallback: [] as string[],
    rejects: {} as Record<string, number>, byGroup: {} as Record<string, { matched: number; scored: number }>,
  };
  for (const row of turns.values()) {
    const { answer, trace } = row;
    const grade = ratings[profile]?.[row.id];
    const expected = row.expected_behavior;
    const matched = expected === "correct_premise"
      ? answer.status !== "answered" ? false : grade?.correctedPremise
      : answer.status === ({ answer: "answered", abstain: "insufficient_evidence", clarify: "needs_clarification" } as const)[expected];
    if (matched === undefined) summary.behaviorUnjudged.push(row.id);
    else {
      summary.behaviorScored++;
      summary.behaviorMatches += Number(matched);
      for (const key of [`category/${row.category}`, `difficulty/${row.difficulty}`, `split/${row.split}`, `language/${row.language}`]) {
        const stats = summary.byGroup[key] ??= { matched: 0, scored: 0 };
        stats.scored++;
        stats.matched += Number(matched);
      }
    }
    if (answer.status === "error") summary.errors++;
    if (answer.status === "insufficient_evidence" && (expected === "answer" || expected === "correct_premise")) summary.falseAbstain.push(row.id);
    if (answer.status === "needs_clarification" && expected !== "clarify") summary.falseClarify.push(row.id);
    if (row.queryMethod === "fallback") summary.fallback.push(row.id);
    for (const { reason } of trace.validation?.rejected ?? []) summary.rejects[reason] = (summary.rejects[reason] ?? 0) + 1;

    const record = gold.get(row.id);
    if (record?.gold_answer && record.verification_status === "VERIFIED") {
      if (grade?.gold) {
        summary.goldGraded++;
        summary.goldStrict += Number(grade.gold === "strict");
        summary.goldAtLeastPartial += Number(grade.gold !== "incorrect");
      } else summary.goldUngraded.push(row.id);
      const pairs = record.gold_evidence_groups.flatMap(({ alternatives }) => alternatives);
      const dois = new Set(pairs.map(({ doi }) => doi));
      const pages = new Map(pairs.map((item) => [`${item.doi}@${item.pdf_page}`, item]));
      summary.doiTotal += dois.size;
      summary.pageTotal += pages.size;
      const context = trace.context ?? [];
      const doiHits = [...dois].filter((doi) => context.some((item) => item.doi === doi)).length;
      const pageHits = [...pages.values()].filter(({ doi, pdf_page }) => context.some((item) =>
        item.doi === doi && item.pageStart !== null && item.pageStart <= pdf_page && (item.pageEnd ?? item.pageStart) >= pdf_page,
      )).length;
      summary.doiHits += doiHits;
      summary.pageHits += pageHits;
      if (expected === "clarify" && answer.status === "needs_clarification") summary.retrievalExcluded.push(row.id);
      else {
        summary.eligibleDoiHits += doiHits;
        summary.eligibleDoiTotal += dois.size;
        summary.eligiblePageHits += pageHits;
        summary.eligiblePageTotal += pages.size;
      }
    }
    if (answer.status !== "answered") continue;
    const fallback = trace.stagedFallback?.used ? trace.stagedFallback.attempt : undefined;
    const contexts = [
      { sources: trace.context, input: trace.contextInput },
      ...(trace.completeness?.evidenceContexts ?? []),
      ...(fallback?.completeness?.evidenceContexts ?? []),
    ];
    const quotes = new Set(contexts.flatMap(({ sources, input }) => input?.passages.flatMap(({ excerpts }, index) =>
      excerpts.map(({ text }) => JSON.stringify([sources?.[index]?.chunkId, text])),
    ) ?? []));
    const sources = new Map(answer.sources.map((source) => [source.id, source.chunkId]));
    for (const finding of answer.findings) {
      for (const { source, quote } of finding.evidence) {
        summary.quotes++;
        const chunkId = sources.get(source);
        if (!chunkId) summary.invalidCitations++;
        else if (quotes.has(JSON.stringify([chunkId, quote]))) summary.grounded++;
      }
    }
  }
  console.log(JSON.stringify(summary, null, 2));
}
