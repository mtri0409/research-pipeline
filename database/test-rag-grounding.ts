import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadEnvironment } from "./environment.ts";
import { qwenTokenizer } from "./qwen-context.ts";
import { defaultContextPolicy, generateAnswer, hybridSearch, selectContext, type GenerationTrace, type Passage } from "./rag.ts";
import { puterBackend } from "./remote-generation.ts";

type SavedRow = {
  question: { id: string; question: string; expectedDoi: string | null };
  search: Awaited<ReturnType<typeof hybridSearch>>;
  selection: ReturnType<typeof selectContext>;
};

const baseline = new URL("../outputs/rag-three-models-db-2026-12-14T09-06-36-010Z/results.json", import.meta.url);
const directory = new URL("../outputs/rag-grounding-fix/", import.meta.url);
const env = loadEnvironment();
const ollama = { host: env("OLLAMA_HOST") || "http://127.0.0.1:11434", chatModel: env("OLLAMA_CHAT_MODEL") || "qwen3:4b" };

async function main() {
  const rows = JSON.parse(await readFile(baseline, "utf8")) as SavedRow[];
  const tokenizer = await qwenTokenizer(ollama.host, ollama.chatModel);
  const context = (question: string, passages: Passage[], language?: "en" | "vi") =>
    selectContext(question, passages, undefined, { ...tokenizer, policy: defaultContextPolicy, language });
  const get = (id: string) => {
    const row = rows.find(({ question }) => question.id === id);
    assert.ok(row, `Missing saved benchmark question ${id}`);
    return row;
  };
  const rebuilt = ["Q03", "Q32", "Q31", "Q33", "Q35"].map((id) => {
    const row = get(id);
    const selection = context(row.question.question, row.search.passages, row.search.queryPlan.language);
    assert.ok(selection.context.length <= 12 && (selection.budget?.payloadTokens ?? Infinity) <= 4096, id);
    return { id, selection };
  });
  const lookup = (id: string) => rebuilt.find((item) => item.id === id)!.selection;
  const q03 = get("Q03");
  const q32 = get("Q32");
  const abstract = q32.search.passages[9];
  assert.equal(q32.selection.skipped.find(({ chunkId }) => chunkId === abstract.chunkId)?.reason, "token_budget");
  assert.ok(lookup("Q32").context.some(({ chunkId }) => chunkId === abstract.chunkId));
  assert.ok(lookup("Q32").context.every(({ doi }) => doi === q32.question.expectedDoi));
  const q31 = get("Q31");
  assert.ok(lookup("Q31").context.some(({ chunkId }) => chunkId === q31.search.passages[10].chunkId));
  const multiQuestion = `Compare the study in ${q32.question.expectedDoi} with the study in ${q03.question.expectedDoi}.`;
  const multi = context(multiQuestion, q32.search.passages);
  assert.ok(new Set(multi.context.map(({ doi }) => doi)).size > 1);

  const simulate = async (row: SavedRow, selection: SavedRow["selection"], raw: object, question = row.question.question) => {
    const trace: GenerationTrace = {};
    const result = await generateAnswer(ollama, question, [], { selection, trace, captureRawReply: true }, {
      name: "Offline", model: "fixture", async generate() {
        return { message: { content: JSON.stringify(raw) } };
      },
    });
    return { result, trace };
  };
  const q03Selection = lookup("Q03");
  const supporting = q03Selection.input.passages.flatMap(({ excerpts }) => excerpts)
    .find(({ text }) => /nitrite concentrations remained at 0 mg\/L from day 4/i.test(text));
  assert.ok(supporting);
  const split = await simulate(q03, q03Selection, {
    findings: [
      { text: "Nitrite remained at 0 mg/L from day 4.", excerpts: [supporting.id] },
      { text: "Nitrate reached 0 mg/L on day 6.", excerpts: [supporting.id] },
      { text: "A finding with an invalid citation.", excerpts: ["S999.1"] },
    ],
    conditions: null, unanswered: "When nitrate reached 0 mg/L",
  });
  assert.equal(split.trace.beforeValidation?.findings.length, 2);
  assert.equal(split.result.findings.length, 1);
  assert.deepEqual(split.trace.validation?.rejected.map(({ reason }) => reason), [
    "invalid_source_citations", "quantity_not_supported_by_citation: 6",
  ]);
  assert.equal(split.result.unanswered, "When nitrate reached 0 mg/L");
  const firstDoc = multi.context[0];
  const otherIndex = multi.context.findIndex(({ doi }) => doi !== firstDoc.doi);
  const firstExcerpt = multi.input.passages[0].excerpts[0].id;
  const otherExcerpt = multi.input.passages[otherIndex].excerpts[0].id;
  const differentStudies = await simulate(q32, multi, {
    findings: [
      { text: "The first study used bioaugmentation.", excerpts: [firstExcerpt] },
      { text: "The studies used the same treatment.", excerpts: [firstExcerpt, otherExcerpt] },
    ],
    conditions: null, unanswered: null,
  }, multiQuestion);
  assert.equal(differentStudies.result.findings.length, 1);
  assert.equal(differentStudies.trace.validation?.rejected[0].reason, "mixed_study_citations");
  for (const id of ["Q33", "Q35"]) {
    const { result } = await simulate(get(id), lookup(id), { findings: [], conditions: null, unanswered: null });
    assert.equal(result.status, "insufficient_evidence");
    assert.equal(result.sources.length, 0);
  }
  await mkdir(directory, { recursive: true });
  await writeFile(new URL("offline.json", directory), JSON.stringify({ rebuilt, split, differentStudies }, null, 2) + "\n");
  console.log("Offline: Q03 independent validation, Q32 study scope, Q31 rank 11, Q33/Q35 abstention, multi-study isolation OK");
  if (!process.argv.includes("--live")) return;

  const url = env("DATABASE_URL");
  const token = env("PUTER_AUTH_TOKEN");
  const model = env("PUTER_MODEL");
  assert.ok(url && token && model && /deepseek-v4\.1-flash/i.test(model), "Set DATABASE_URL, PUTER_AUTH_TOKEN and DeepSeek V4.1 Flash as PUTER_MODEL");
  const client = postgres(url, { max: 1, connect_timeout: 5 });
  const remote = puterBackend(token, model);
  const outcomes = [];
  try {
    const db = drizzle(client);
    for (const id of ["Q03", "Q32"]) {
      const { question } = get(id);
      const search = await hybridSearch(db, ollama, question.question);
      const selection = context(question.question, search.passages, search.queryPlan.language);
      const trace: GenerationTrace = {};
      try {
        const result = await generateAnswer(ollama, question.question, [], {
          selection, language: search.queryPlan.language, trace, profile: true, captureRawReply: true,
        }, remote);
        outcomes.push({ question, search, selection, trace, result, model });
        console.log(`${id}: ${result.status}, ${result.findings.length} findings, ${selection.budget?.payloadTokens} context tokens`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Generation failed";
        outcomes.push({ question, search, selection, trace, model, error: message });
        console.error(`${id}: ${message}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await client.end({ timeout: 5 });
  }
  await writeFile(new URL("after.json", directory), JSON.stringify(outcomes, null, 2) + "\n");
}

main().then(
  () => process.stdout.write("", () => process.exit(process.exitCode ?? 0)),
  (error: unknown) => process.stderr.write(`${error instanceof Error ? error.message : "Grounding test failed"}\n`, () => process.exit(1)),
);
