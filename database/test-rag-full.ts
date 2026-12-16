import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadEnvironment } from "./environment.ts";
import { qwenTokenizer } from "./qwen-context.ts";
import { defaultContextPolicy, generateAnswer, hybridSearch, selectContext, type GenerationTrace, type RagAnswer } from "./rag.ts";
import { puterBackend } from "./remote-generation.ts";
import { embeddingModel } from "./schema.ts";

const fixture = new URL("../outputs/rag-dual-model-20261212/questions.tsv", import.meta.url);
const directory = new URL("../outputs/rag-full-20261214/", import.meta.url);
const model = "infron:deepseek/deepseek-v4.1-flash-1017:free";
const ollamaModel = "qwen3:4b";
const sourceFiles = ["rag.ts", "rag-prompt.ts", "rag-generation.ts", "rag-retrieval.ts", "remote-generation.ts", "qwen-context.ts", "schema.ts"];
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

async function main() {
  const tsv = await readFile(fixture, "utf8");
  const rows = tsv.trim().split(/\r?\n/).slice(1).map((line) => {
    const [id, language, kind, doi, question] = line.split("\t");
    assert.ok(/^Q\d+$/.test(id) && question && (language === "vi" || language === "en"));
    return { id, language, kind, expectedDoi: doi || null, question };
  });
  assert.equal(rows.length, 36);
  assert.equal(new Set(rows.map(({ id }) => id)).size, rows.length);
  const env = loadEnvironment();
  const url = env("DATABASE_URL");
  const token = env("PUTER_AUTH_TOKEN");
  assert.ok(url && token, "Set DATABASE_URL and PUTER_AUTH_TOKEN in .env");
  const ollama = { host: env("OLLAMA_HOST") || "http://127.0.0.1:11434", chatModel: ollamaModel };
  const config = {
    questionHash: sha256(tsv), ollamaModel, embeddingModel, generationModel: model,
    retrieval: "keyword + pgvector + RRF, no reranker", context: defaultContextPolicy,
    sourceHashes: Object.fromEntries(await Promise.all(sourceFiles.map(async (name) =>
      [name, sha256(await readFile(new URL(name, import.meta.url)))]))),
  };
  await mkdir(directory, { recursive: true });
  const manifest = new URL("manifest.json", directory);
  const savedConfig = await readFile(manifest, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (savedConfig) assert.deepEqual(JSON.parse(savedConfig), config, "Benchmark configuration changed");
  else await writeFile(manifest, JSON.stringify(config, null, 2) + "\n", { flag: "wx" });

  const client = postgres(url, { max: 1, connect_timeout: 5 });
  const provider = puterBackend(token, model);
  try {
    const db = drizzle(client);
    const tokenizer = await qwenTokenizer(ollama.host, ollama.chatModel);
    for (const row of rows) {
      const file = new URL(`${row.id}.json`, directory);
      const saved = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      const previous = saved && JSON.parse(saved);
      if (previous && previous.outcome !== "provider_error" && previous.outcome !== "retrieval_error") {
        console.log(`${row.id} checkpoint: ${previous.outcome}`);
        continue;
      }
      const started = performance.now();
      let search: Awaited<ReturnType<typeof hybridSearch>> | undefined;
      let selection: ReturnType<typeof selectContext> | undefined;
      const trace: GenerationTrace = {};
      let result: RagAnswer | undefined;
      let error: string | undefined;
      let outcome = "completed";
      try {
        search = await hybridSearch(db, ollama, row.question);
        selection = selectContext(row.question, search.passages, undefined, {
          ...tokenizer, policy: defaultContextPolicy, language: search.queryPlan.language,
        });
        result = await generateAnswer(ollama, row.question, [], {
          selection, language: search.queryPlan.language, trace, profile: true, captureRawReply: true,
        }, provider);
      } catch (cause) {
        error = cause instanceof Error ? cause.message : "Unknown error";
        outcome = !selection ? "retrieval_error" : trace.rawModelReply !== undefined ? "response_error" : "provider_error";
      }
      const elapsedMs = performance.now() - started;
      const targetStudy = selection?.input.targetStudy;
      const targetReason = targetStudy && (
        targetStudy.doi && row.question.toLowerCase().includes(targetStudy.doi.toLowerCase()) ? "explicit_doi"
          : row.question.toLowerCase().includes(targetStudy.title.replace(/[.]$/u, "").toLowerCase()) ? "explicit_title"
            : "paired_scientific_names_in_title");
      const previousFailures = previous ? [...(previous.previousFailures ?? []), {
        outcome: previous.outcome, error: previous.error, elapsedMs: previous.elapsedMs,
      }] : [];
      await writeFile(file, JSON.stringify({ row, outcome, error, search, selection, targetReason, trace, result, elapsedMs, previousFailures }, null, 2) + "\n");
      console.log(`${row.id}: ${result?.status ?? outcome}${error ? " (" + error + ")" : ""}`);
    }
  } finally {
    await client.end({ timeout: 5 });
  }
  console.log(fileURLToPath(directory));
}

main().then(
  () => process.stdout.write("", () => process.exit(0)),
  (cause: unknown) => process.stderr.write(`${cause instanceof Error ? cause.message : "Benchmark failed"}\n`, () => process.exit(1)),
);
