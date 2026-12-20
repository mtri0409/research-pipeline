import { appendFile, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadEnvironment } from "../src/server/rag/environment.ts";
import { defaultGeneration, type GenerationProfile } from "../src/server/rag/rag-generation.ts";
import { coverageRetrieval } from "../src/server/rag/rag-retrieval.ts";
import { generateAnswer, hybridSearch, type GenerationTrace, type QueryPlan } from "../src/server/rag/rag.ts";

const profiles = ["baseline", "prompt", "evidence-first", "focused", "direct"] satisfies GenerationProfile[];
const { values } = parseArgs({ options: {
  plans: { type: "string" }, output: { type: "string" }, matrix: { type: "boolean" },
  ids: { type: "string" }, profile: { type: "string" }, completeness: { type: "boolean" },
  staged: { type: "boolean" }, "staged-complex": { type: "boolean" },
} });
if (!values.plans || !values.output) throw new Error("--plans and --output are required");
if (values.profile && !profiles.some((profile) => profile === values.profile)) throw new Error("Unknown generation profile");

const dataset = JSON.parse(await readFile(new URL("../benchmarks/benchmark_200/benchmark_200.json", import.meta.url), "utf8")) as {
  id: string; question: string; expected_behavior: string; category: string; difficulty: string; split: string; language: string;
}[];
const log = JSON.parse(await readFile(values.plans, "utf8")) as { turns: { retrieval: { queryPlan: QueryPlan } }[] };
const selected = values.ids?.split(",") ?? (values.matrix ? ["Q0010", "Q0012", "Q0013", "Q0015", "Q0016", "Q0017", "Q0018"] : undefined);
const env = loadEnvironment();
const client = postgres(env("DATABASE_URL"), { max: 1, connect_timeout: 5 });
const db = drizzle(client);
const ollama = { host: env("OLLAMA_HOST") || "http://127.0.0.1:11434", chatModel: env("OLLAMA_CHAT_MODEL") || "qwen3:4b" };
const prior = await readFile(values.output, "utf8").catch((error: NodeJS.ErrnoException) => {
  if (error.code !== "ENOENT") throw error;
  return "";
});
const completed = new Set(prior.split("\n").filter(Boolean).map((line) => {
  const row = JSON.parse(line) as { id: string; profile: string; answer: { status: string } };
  return row.answer.status === "error" ? "" : `${row.id}/${row.profile}`;
}));
const completion = values.completeness ? {
  retrieve: async (question: string, queryPlan: QueryPlan) =>
    (await hybridSearch(db, ollama, question, { queryPlan, rankingPolicy: coverageRetrieval })).passages,
} : undefined;

try {
  const jobs = [];
  for (const [index, record] of dataset.entries()) {
    if (selected && !selected.includes(record.id)) continue;
    const choices: (GenerationProfile | undefined)[] = values.matrix ? profiles : [values.profile as GenerationProfile | undefined];
    const pending = choices.filter((profile) => !completed.has(`${record.id}/${profile ?? defaultGeneration.profile}`));
    if (!pending.length) continue;
    const queryPlan = log.turns[index]?.retrieval.queryPlan;
    if (!queryPlan || queryPlan.question !== record.question) throw new Error(`Query plan mismatch for ${record.id}`);
    const search = await hybridSearch(db, ollama, record.question, { queryPlan });
    jobs.push({ record, search, queryPlan, pending });
  }
  if (jobs.length) console.log(`Retrieved ${jobs.length} turns for ${ollama.chatModel}`);
  for (const { record, search, queryPlan, pending } of jobs) {
    const ambiguity = queryPlan.understanding?.ambiguity;
    for (const generationProfile of pending) {
      const trace: GenerationTrace = {};
      const started = performance.now();
      const answer = ambiguity?.status === "clarify"
        ? { status: "needs_clarification", clarification: ambiguity.question }
        : await generateAnswer(ollama, record.question, search.passages, {
          generationProfile, validateQuantities: true, queryPlan, language: queryPlan.language,
          mode: "hybrid", trace, captureRawReply: true, completeness: completion,
          stagedEvidence: values["staged-complex"] ? "complex" : values.staged,
          auditEvidence: true,
        }).catch((error: unknown) => ({ status: "error", error: String(error) }));
      const row = {
        ...record, profile: generationProfile ?? defaultGeneration.profile, model: ollama.chatModel,
        queryMethod: queryPlan.method, ms: Math.round(performance.now() - started), answer, trace,
      };
      await appendFile(values.output, `${JSON.stringify(row)}\n`, "utf8");
      console.log(record.id, row.profile, answer.status, row.ms);
    }
  }
} finally {
  await client.end({ timeout: 5 });
}
