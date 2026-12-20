import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRetrievalSubqueries, fuseRetrievalRows, insertNeighborPassages, keywordQuery,
  coverageRetrieval, multiQueryConfig, orderPassagesWithStudyQuota, originalRetrieval, rankCandidates,
} from "../src/server/rag/rag-retrieval.ts";
import {
  buildAnswerParts, completenessQueryPlan, dominantLookupStudy, generateAnswer, mergeAnswers, missingAnswerParts, selectContext,
  type GenerationBackend, type GenerationTrace, type Passage, type QueryPlan, type RagAnswer, type Source,
} from "../src/server/rag/rag.ts";

const clear = { status: "clear" as const, missing: [] as [], question: null };

const lookup = {
  intent: "lookup" as const, entities: [], constraints: [], requirements: ["Explain the production index"],
  comparison: null, ambiguity: clear,
};
const lookupPlan: QueryPlan = {
  method: "automatic", language: "en", question: "Explain the index", terms: ["production", "index"],
  lexicalQuery: "", understanding: lookup,
};

function passage(overrides: Partial<Passage> & Pick<Passage, "chunkId">): Passage {
  return {
    chunkIndex: 0,
    title: "Study title",
    doi: "10.0000/study-a",
    sourcePath: "/study-a.pdf",
    section: "Results",
    pageStart: 1,
    pageEnd: 1,
    content: "Study content with evidence.",
    lexicalRank: null,
    vectorRank: null,
    cosineSimilarity: null,
    score: 0.01,
    ...overrides,
  };
}

function source(id: string, item: Passage): Source {
  const { content: _content, tokenCount: _tokenCount, ...hit } = item;
  return { id, ...hit };
}

test("generation reviews a complete but reversed claim", async () => {
  const question = "Why can the index hide a growth disadvantage?";
  const hit = passage({ chunkId: "index", content: "Growth was significantly lower. The production index did not differ significantly." });
  const trace: GenerationTrace = {};
  const replies = [
    { findings: [{ text: "Growth did not differ significantly.", excerpts: ["S1.1", "S1.2"] }], conditions: null, unanswered: null },
    { decisions: [{ id: 0, reason: "reversed_relation" }] },
  ];
  const backend: GenerationBackend = {
    name: "test", model: "test", generate: async () => ({ message: { content: JSON.stringify(replies.shift()) } }),
  };
  const answer = await generateAnswer({ host: "", chatModel: "" }, question, [hit], {
    selection: selectContext(question, [hit], "keyword"), trace, validateQuantities: false,
  }, backend);
  assert.equal(answer.status, "insufficient_evidence");
  assert.equal(trace.validation?.rejected[0]?.reason, "reversed_relation");
  assert.equal(replies.length, 0);
});

test("a cited measurement method does not need a causal review", async () => {
  const question = "How did the study measure extract content?";
  const hit = passage({ chunkId: "method", content: "Extract content was measured by spectrophotometry and HPLC." });
  let calls = 0;
  const backend: GenerationBackend = {
    name: "test", model: "test", generate: async () => {
      calls++;
      return { message: { content: JSON.stringify({
        findings: [{ text: hit.content, excerpts: ["S1.1"] }], conditions: null, unanswered: null,
      }) } };
    },
  };
  const answer = await generateAnswer({ host: "", chatModel: "" }, question, [hit], {
    selection: selectContext(question, [hit], "keyword"), validateQuantities: false,
  }, backend);
  assert.equal(answer.status, "answered");
  assert.equal(calls, 1);
});

test("generation rejects a count substituted for a growth calculation", async () => {
  const question = "Describe the growth calculation.";
  const hit = passage({
    chunkId: "growth",
    content: "Growth was quantified based on the sum of all fragment weights. The number of fragments was also recorded.",
  });
  const trace: GenerationTrace = {};
  let calls = 0;
  const backend: GenerationBackend = {
    name: "test", model: "test", generate: async () => {
      calls++;
      return { message: { content: JSON.stringify({
        findings: [{ text: "Growth was calculated based on the total number of fragments.", excerpts: ["S1.1", "S1.2"] }],
        conditions: null, unanswered: null,
      }) } };
    },
  };
  const answer = await generateAnswer({ host: "", chatModel: "" }, question, [hit], {
    selection: selectContext(question, [hit], "keyword"), trace, validateQuantities: false,
  }, backend);
  assert.equal(answer.status, "insufficient_evidence");
  assert.equal(trace.validation?.rejected[0]?.reason, "count_aggregation_without_count_evidence");
  assert.equal(calls, 1);
});

test("staged generation assembles only extracted excerpts", async () => {
  const hit = passage({ chunkId: "measurement", content: "The index increased. Unrelated background." });
  const selection = selectContext(lookupPlan.question, [hit], "keyword");
  const backend: GenerationBackend = {
    name: "test", model: "test", generate: async (_system, input) => {
      const data = JSON.parse(input);
      const evidence = data.passages[0].excerpts;
      if (evidence.length === 2) {
        return { message: { content: JSON.stringify({ parts: [{ id: 0, excerpts: ["S1.1"] }] }) } };
      }
      assert.deepEqual(evidence.map(({ id }: { id: string }) => id), ["S1.1"]);
      return { message: { content: JSON.stringify({
        findings: [{ text: "The index increased.", excerpts: ["S1.1"] }], conditions: null, unanswered: null,
      }) } };
    },
  };
  const answer = await generateAnswer({ host: "", chatModel: "" }, lookupPlan.question, [hit], {
    selection, queryPlan: lookupPlan, stagedEvidence: true, validateQuantities: false,
  }, backend);
  assert.equal(answer.status, "answered");
  assert.equal(answer.findings[0]?.evidence[0]?.quote, "The index increased.");
});

test("complex generation retries an abstention with extracted evidence on the same context", async () => {
  const question = "Describe growth and survival.";
  const plan: QueryPlan = {
    ...lookupPlan, question, understanding: { ...lookup, requirements: ["growth", "survival"] },
  };
  const hit = passage({ chunkId: "trial", content: "Growth increased. Survival was unchanged." });
  const selection = selectContext(question, [hit], "keyword");
  const trace: GenerationTrace = {};
  const replies = [
    { findings: [], conditions: null, unanswered: null },
    { parts: [{ id: 0, excerpts: ["S1.1"] }, { id: 1, excerpts: ["S1.2"] }] },
    {
      findings: [
        { text: "Growth increased.", excerpts: "S1.1" },
        { text: "Survival was unchanged.", excerpts: ["S1.2"] },
      ],
      conditions: null, unanswered: null,
    },
  ];
  const backend: GenerationBackend = {
    name: "test", model: "test", generate: async () => ({ message: { content: JSON.stringify(replies.shift()) } }),
  };
  const answer = await generateAnswer({ host: "", chatModel: "" }, question, [hit], {
    selection, queryPlan: plan, trace, validateQuantities: false,
  }, backend);
  assert.equal(trace.stagedFallback?.used, true);
  assert.deepEqual(answer.findings.map(({ text }) => text), ["Growth increased.", "Survival was unchanged."]);
  assert.deepEqual(trace.cited, answer.sources);
});

test("lookup infers a dominant study from original candidates only", () => {
  const originals = Array.from({ length: 8 }, (_, i) => passage({
    chunkId: String(i), doi: i < 5 ? "target" : "other",
  }));
  const neighbors = Array.from({ length: 4 }, (_, i) => passage({
    chunkId: `neighbor${i}`, doi: "other", expandedFrom: "7",
  }));
  assert.equal(dominantLookupStudy("What happened?", [...neighbors, ...originals], lookup)?.doi, "target");
  assert.equal(dominantLookupStudy("What happened across the papers?", originals, lookup), undefined);
  assert.equal(dominantLookupStudy("What happened?", originals, { ...lookup, intent: "compare" }), undefined);
  assert.equal(dominantLookupStudy("What happened?", originals.slice(0, 4), lookup), undefined);
  assert.equal(dominantLookupStudy("What happened?", originals.slice(1), lookup), undefined);
});

test("fusion and ranking retain lexical rank 50 even outside the fused top 60", () => {
  const lexical = Array.from({ length: 60 }, (_, i) => passage({ chunkId: `l${i + 1}`, lexicalRank: i + 1 }));
  const vector = Array.from({ length: 24 }, (_, i) => passage({ chunkId: `v${i + 1}`, vectorRank: i + 1 }));
  const ordered = rankCandidates(fuseRetrievalRows([lexical, vector]), lookupPlan.question, lookupPlan, originalRetrieval);
  assert.ok(ordered.findIndex(({ chunkId }) => chunkId === "l50") >= 60);
  assert.equal(ordered.filter(({ lexicalRank }) => lexicalRank !== null).length, 60);
});

test("exact requirement phrase outranks a higher lexical hit with separated terms", () => {
  const chapters = [
    passage({ chunkId: "separate", lexicalRank: 3, content: "Production rose. The index fell." }),
    passage({ chunkId: "phrase", lexicalRank: 50, content: "The Production Index rose." }),
  ];
  assert.equal(rankCandidates(chapters, lookupPlan.question, lookupPlan, coverageRetrieval)[0]?.chunkId, "phrase");
});

test("lookup budget reserves room for the dominant study before unrelated hits", () => {
  const foreign = passage({ chunkId: "foreign", doi: "other", lexicalRank: 1, content: "Unrelated detail. ".repeat(25) });
  const own = Array.from({ length: 5 }, (_, i) => passage({
    chunkId: `target${i}`, lexicalRank: i + 2,
    content: `Results\n\nTable 1\n\nThe production index changed by ${i} units.`,
  }));
  const selected = selectContext("Explain the index", [foreign, ...own], "hybrid", {
    count: (value) => value.length, modelWindow: 8192, policy: { tokens: 430, maxChunks: 5 }, language: "en",
  }, { understanding: lookup });
  assert.ok(selected.context.length >= 2);
  assert.ok(selected.context.every(({ doi }) => doi === own[0]?.doi));
  assert.ok(selected.input.passages.every((p) => p.excerpts.every(({ text }) => text.startsWith("The production index"))));
  assert.ok(selected.budget!.payloadTokens! <= 430);
});

test("subqueries cover compare subjects, outcomes, keywords and constraints", () => {
  const question = "Hai nghiên cứu xử lý dinh dưỡng ở cửa sông và nước thải trại tôm khác nhau thế nào?";
  const plannerTerms = ["estuary nutrients", "oyster aquaculture", "shrimp effluent", "tilapia Spirulina", "26.3%", "20.8%"];
  const plan: QueryPlan = {
    method: "automatic",
    language: "vi",
    terms: plannerTerms,
    lexicalQuery: keywordQuery(plannerTerms),
    question,
    understanding: {
      intent: "compare",
      entities: ["cửa sông", "nước thải trại tôm"],
      constraints: ["26.3%", "20.8%"],
      requirements: ["môi trường", "bằng chứng hiệu quả"],
      comparison: {
        subjects: ["cửa sông", "nước thải trại tôm"],
        criteria: ["môi trường", "bằng chứng hiệu quả"],
        scope: "across_studies",
      },
      ambiguity: clear,
    },
  };
  const subqueries = buildRetrievalSubqueries(question, plan);
  assert.equal(subqueries[0]?.kind, "original");
  assert.ok(subqueries.length > 1);
  assert.ok(subqueries.length <= multiQueryConfig.maxSubqueries);
  assert.ok(subqueries[0]!.vectorTexts.some((text) => text.includes(plannerTerms.join(" "))));
  const pair = subqueries.find((item) => item.subject === "cửa sông" && item.criterion === "môi trường");
  assert.ok(pair);
  assert.match(pair.lexicalQuery, /26\.3/);
  assert.match(pair.lexicalQuery, /20\.8/);
  assert.ok(subqueries.some((item) => item.subject === "nước thải trại tôm" && item.criterion === "bằng chứng hiệu quả"));
});

test("multiple requirements produce focused subqueries for one study question", () => {
  const question = "Với cá Schizopygopsis younghusbandi, hệ nào dẫn đầu về tăng trưởng và tỷ lệ sống?";
  const plan: QueryPlan = {
    method: "automatic",
    language: "vi",
    terms: ["Schizopygopsis younghusbandi", "growth", "survival rate", "recirculating system", "pond"],
    lexicalQuery: keywordQuery(["Schizopygopsis younghusbandi", "growth", "survival rate"]),
    question,
    understanding: {
      intent: "lookup",
      entities: ["Schizopygopsis younghusbandi"],
      constraints: [],
      requirements: ["tăng trưởng", "tỷ lệ sống"],
      comparison: null,
      ambiguity: clear,
    },
  };
  const subqueries = buildRetrievalSubqueries(question, plan);
  assert.equal(subqueries.length, 3);
  assert.deepEqual(subqueries.slice(1).map(({ requirement }) => requirement), ["tăng trưởng", "tỷ lệ sống"]);
  for (const subquery of subqueries.slice(1)) {
    assert.equal(subquery.kind, "requirement");
    assert.match(subquery.lexicalQuery, /growth/);
    assert.match(subquery.lexicalQuery, /survival/);
  }
});

test("multi-subquery fusion deduplicates chunks and keeps best metadata", () => {
  const groupA = [
    passage({ chunkId: "chunk-b", lexicalRank: 2, vectorRank: null, cosineSimilarity: null, score: 0.02 }),
    passage({ chunkId: "chunk-a", lexicalRank: 1, vectorRank: null, cosineSimilarity: null, score: 0.04 }),
  ];
  const groupB = [
    passage({ chunkId: "chunk-a", lexicalRank: null, vectorRank: 4, cosineSimilarity: 0.62, score: 0.03 }),
    passage({ chunkId: "chunk-b", lexicalRank: 3, vectorRank: 2, cosineSimilarity: 0.81, score: 0.03 }),
    passage({ chunkId: "chunk-c", lexicalRank: null, vectorRank: 1, cosineSimilarity: 0.55, score: 0.01 }),
  ];
  const fused = fuseRetrievalRows([groupA, groupB]);
  assert.deepEqual(fused.map(({ chunkId }) => chunkId), ["chunk-a", "chunk-b", "chunk-c"]);
  const a = fused.find(({ chunkId }) => chunkId === "chunk-a")!;
  assert.equal(a.lexicalRank, 1);
  assert.equal(a.vectorRank, 4);
  assert.equal(a.cosineSimilarity, 0.62);
  assert.ok(Math.abs(a.score - 0.07) < 1e-9);
  const b = fused.find(({ chunkId }) => chunkId === "chunk-b")!;
  assert.equal(b.lexicalRank, 2);
  assert.equal(b.vectorRank, 2);
  assert.equal(b.cosineSimilarity, 0.81);
  assert.equal(new Set(fused.map(({ chunkId }) => chunkId)).size, fused.length);
});

test("study quota reserves top chunks for each study before global fill", () => {
  const items = [
    passage({ chunkId: "a1", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 0 }),
    passage({ chunkId: "a2", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 1 }),
    passage({ chunkId: "a3", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 2 }),
    passage({ chunkId: "b1", doi: "10.1000/b", sourcePath: "/b.pdf", chunkIndex: 0 }),
    passage({ chunkId: "b2", doi: "10.1000/b", sourcePath: "/b.pdf", chunkIndex: 1 }),
  ];
  assert.deepEqual(orderPassagesWithStudyQuota(items, { enabled: false, quota: 2 }).map(({ chunkId }) => chunkId),
    ["a1", "a2", "a3", "b1", "b2"]);
  const ordered = orderPassagesWithStudyQuota(items, { enabled: true, quota: 2, maxStudies: 2 });
  assert.deepEqual(ordered.slice(0, 4).map(({ chunkId }) => chunkId), ["a1", "b1", "a2", "b2"]);
  assert.equal(ordered.at(-1)?.chunkId, "a3");
});

test("neighbor expansion stays within study, adjacency and budget", () => {
  const seed = passage({ chunkId: "seed-a2", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 2, score: 0.05 });
  const otherA = passage({ chunkId: "a10", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 10, score: 0.04 });
  const otherB = passage({ chunkId: "b5", doi: "10.1000/b", sourcePath: "/b.pdf", chunkIndex: 5, score: 0.03 });
  const neighbors = [
    passage({ chunkId: "a1", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 1, expandedFrom: seed.chunkId }),
    passage({ chunkId: "a3", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 3, expandedFrom: seed.chunkId }),
    passage({ chunkId: "a4", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 4, expandedFrom: seed.chunkId }),
    passage({ chunkId: "b6", doi: "10.1000/b", sourcePath: "/b.pdf", chunkIndex: 6, expandedFrom: seed.chunkId }),
    passage({ chunkId: "a10", doi: "10.1000/a", sourcePath: "/a.pdf", chunkIndex: 10, expandedFrom: seed.chunkId }),
  ];
  const expanded = insertNeighborPassages([seed, otherA, otherB], neighbors, { topSeeds: 1, maxNeighbors: 6 });
  assert.deepEqual(expanded.map(({ chunkId }) => chunkId), ["seed-a2", "a1", "a3", "a10", "b5"]);
  const limited = insertNeighborPassages([seed, otherA], neighbors, { topSeeds: 1, maxNeighbors: 1 });
  assert.deepEqual(limited.map(({ chunkId }) => chunkId), ["seed-a2", "a1", "a10"]);
});

test("selectContext respects token budget with expanded candidates", () => {
  const items = [
    passage({ chunkId: "seed", chunkIndex: 2, content: "Seed evidence sentence. ".repeat(20), lexicalRank: 1, score: 0.05 }),
    passage({ chunkId: "neighbor", chunkIndex: 3, content: "Neighbor evidence sentence. ".repeat(20), expandedFrom: "seed", score: 0.04 }),
    passage({ chunkId: "other", doi: "10.1000/b", sourcePath: "/b.pdf", content: "Other study. ".repeat(20), score: 0.03 }),
  ];
  const tokenBudget = {
    count: (text: string) => Math.ceil(text.length / 20),
    modelWindow: 8192,
    policy: { tokens: 120, maxChunks: 12 },
    systemPrompt: "system",
  };
  const selection = selectContext(
    "Compare the two studies.", items, "hybrid", tokenBudget,
    { understanding: {
      intent: "compare", entities: [], constraints: [], requirements: ["evidence"],
      comparison: { subjects: ["study a", "study b"], criteria: ["evidence"], scope: "across_studies" },
      ambiguity: clear,
    } },
  );
  assert.ok(selection.context.length > 0);
  assert.ok(selection.context.length < items.length);
  assert.ok(selection.budget!.payloadTokens! <= selection.budget!.available);
});

test("a strong lexical hit is not removed by the cosine gate", () => {
  const lexicalHit = passage({
    chunkId: "lexical", content: "The applied dose was 5 mg/L.",
    lexicalRank: 2, vectorRank: null, cosineSimilarity: 0.05,
  });
  const weakVectorOnly = passage({
    chunkId: "weak", content: "Unrelated vector candidate.",
    lexicalRank: null, vectorRank: 3, cosineSimilarity: 0.10,
  });
  const strongVector = passage({
    chunkId: "vector", content: "Relevant vector candidate.",
    lexicalRank: null, vectorRank: 1, cosineSimilarity: 0.80,
  });
  const selection = selectContext("What dose was applied?", [lexicalHit, weakVectorOnly, strongVector], "hybrid");
  assert.deepEqual(selection.context.map(({ chunkId }) => chunkId), ["lexical", "vector"]);
  assert.equal(selection.skipped.find(({ chunkId }) => chunkId === "weak")?.reason, "cosine_gate");
  const gated = selectContext(
    "What dose was applied?",
    [passage({ chunkId: "only-weak", lexicalRank: null, vectorRank: 1, cosineSimilarity: 0.05 })],
    "hybrid",
  );
  assert.equal(gated.context.length, 0);
  assert.equal(gated.reason, "no_vector_candidate_above_threshold");
  const keyword = selectContext(
    "What dose was applied?",
    [passage({ chunkId: "keyword", lexicalRank: 1, cosineSimilarity: 0.01 })],
    "keyword",
  );
  assert.equal(keyword.context.length, 1);
});

test("completeness detection finds missing parts and merged answers remap sources", () => {
  const plan: QueryPlan = {
    method: "automatic",
    language: "en",
    terms: ["oyster", "mysid", "growth", "mortality", "17 mg/L", "96 h"],
    lexicalQuery: keywordQuery(["oyster", "mysid", "growth", "mortality"]),
    question: "How did oyster and mysid differ in growth and mortality?",
    understanding: {
      intent: "compare",
      entities: ["oyster", "mysid"],
      constraints: ["17 mg/L", "96 h"],
      requirements: ["growth", "mortality"],
      comparison: { subjects: ["oyster", "mysid"], criteria: ["growth", "mortality"], scope: "within_study" },
      ambiguity: clear,
    },
  };
  const baseChunk = passage({
    chunkId: "chunk-base", doi: "10.1000/study-b", sourcePath: "/b.pdf",
    content: "Oyster growth was reduced at 17 mg/L after 96 h.",
  });
  const addChunk = passage({
    chunkId: "chunk-add", doi: "10.1000/study-b", sourcePath: "/b.pdf", chunkIndex: 4,
    content: "Mysid mortality was observed at 1.7 mg/L.",
  });
  const base: RagAnswer = {
    status: "answered",
    findings: [{
      text: "Oyster growth was reduced at 17 mg/L after 96 h.",
      sources: ["S1"],
      evidence: [{ source: "S1", quote: baseChunk.content }],
    }],
    sources: [source("S1", baseChunk)],
    unanswered: "mysid mortality",
  };
  const missing = missingAnswerParts(base, plan);
  assert.ok(missing.some(({ label }) => label === "mysid: mortality"));
  assert.ok(!missing.some(({ label }) => label === "oyster: growth"));
  const parts = buildAnswerParts(plan);
  assert.equal(parts.length, 6);
  const narrow = completenessQueryPlan(plan, missing.find(({ label }) => label === "mysid: mortality")!, plan.question!);
  assert.equal(narrow.understanding?.intent, "lookup");
  assert.deepEqual(narrow.understanding?.constraints, ["17 mg/L", "96 h"]);
  assert.match(narrow.question ?? "", /mysid/i);
  const addition: RagAnswer = {
    status: "answered",
    findings: [
      {
        text: "Oyster growth was reduced at 17 mg/L after 96 h.",
        sources: ["S1"],
        evidence: [{ source: "S1", quote: "Oyster growth was reduced at 17 mg/L after 96 h." }],
      },
      {
        text: "Mysid mortality was observed at 1.7 mg/L.",
        sources: ["S2"],
        evidence: [{ source: "S2", quote: addChunk.content }],
      },
    ],
    sources: [source("S1", baseChunk), source("S2", addChunk)],
  };
  const merged = mergeAnswers(base, addition);
  assert.equal(merged.findings.filter(({ text }) => /Oyster growth/.test(text)).length, 1);
  assert.equal(new Set(merged.sources.map(({ id }) => id)).size, merged.sources.length);
  assert.deepEqual(merged.sources.map(({ id }) => id), ["S1", "S2"]);
  assert.ok(merged.findings.some((finding) => finding.evidence.some(({ source: id, quote }) =>
    id === "S2" && quote.includes("Mysid mortality"))));
  assert.ok(merged.sources.find(({ id }) => id === "S2")?.chunkId === "chunk-add");
});
