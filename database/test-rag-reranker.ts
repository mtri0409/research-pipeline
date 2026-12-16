import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { generateAnswer, hybridSearch, searchHit, type GenerationTrace, type Passage } from "./rag.ts";

const runFile = promisify(execFile);

async function scorePassages(python: string, question: string, passages: Passage[]) {
  if (!passages.length) return { scores: [], modelLoadMs: 0, scoringMs: 0 };

  const worker = fileURLToPath(new URL("../reranker/score-passages.py", import.meta.url));
  const result = runFile(python, [worker], {
    env: { ...process.env, PYTHONUTF8: "1" },
    timeout: 300_000,
    windowsHide: true,
  });
  const input = result.child.stdin!;
  input.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") result.child.kill();
  });
  input.end(JSON.stringify({ question, passages: passages.map(({ content }) => content) }));
  const { stdout } = await result;
  const parsed = JSON.parse(stdout) as { scores: number[]; modelLoadMs: number; scoringMs: number };
  if (!Array.isArray(parsed.scores) || parsed.scores.length !== passages.length || !parsed.scores.every(Number.isFinite)) {
    throw new Error("Expected one finite reranker score per passage");
  }
  return parsed;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      python: { type: "string", default: "python" },
      keywords: { type: "string" },
      output: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log('node --experimental-strip-types database/test-rag-reranker.ts [--python PATH] [--keywords TERMS] [--output FILE] "Question"');
    return;
  }
  const question = positionals.join(" ").trim();
  if (!question) throw new Error("Provide a question or use --help");
  config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL in the environment or the repository .env file");
  const ollama = {
    host: process.env.OLLAMA_HOST || "http://127.0.0.1:11434",
    chatModel: process.env.OLLAMA_CHAT_MODEL || "qwen3:4b",
  };

  const client = postgres(url, { max: 1, connect_timeout: 5 });
  const search = await client`select 1`
    .then(() => hybridSearch(drizzle(client), ollama, question, { keywords: values.keywords }))
    .finally(() => client.end());
  console.error(`Hybrid Search returned ${search.passages.length} candidates. Scoring with BGE on CPU.`);

  const { scores, modelLoadMs, scoringMs } = await scorePassages(values.python, question, search.passages);
  const ranked = search.passages.map((passage, index) => ({
    passage, rrfRank: index + 1, rerankerScore: scores[index],
  })).sort((a, b) => b.rerankerScore - a.rerankerScore || a.rrfRank - b.rrfRank);

  const language = search.queryPlan.language;
  const baselineTrace: GenerationTrace = {};
  console.error("Running context selection and generation in RRF order.");
  const baseline = await generateAnswer(ollama, question, search.passages, { language, trace: baselineTrace });
  const rerankedTrace: GenerationTrace = {};
  console.error("Running context selection and generation in BGE order.");
  const reranked = await generateAnswer(ollama, question, ranked.map(({ passage }) => passage), { language, trace: rerankedTrace });

  const before = new Set(baselineTrace.context?.map(({ chunkId }) => chunkId));
  const after = new Set(rerankedTrace.context?.map(({ chunkId }) => chunkId));
  const report = {
    question,
    queryPlan: search.queryPlan,
    retrievalTimingsMs: search.timings,
    candidateCount: search.passages.length,
    reranker: { model: "BAAI/bge-reranker-v2-m3", device: "cpu", batchSize: 2, modelLoadMs, scoringMs },
    candidates: ranked.map(({ passage, rrfRank, rerankerScore }, index) => ({
      rrfRank, rerankRank: index + 1, rerankerScore, ...searchHit(passage),
    })),
    contextChanges: {
      addedChunkIds: [...after].filter((id) => !before.has(id)),
      removedChunkIds: [...before].filter((id) => !after.has(id)),
    },
    baseline: { answer: baseline, trace: baselineTrace },
    reranked: { answer: reranked, trace: rerankedTrace },
  };
  const json = JSON.stringify(report, null, 2) + "\n";
  if (values.output) {
    await writeFile(values.output, json, { encoding: "utf8", flag: "wx" });
    console.log(`Report: ${values.output}`);
  } else {
    process.stdout.write(json);
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
