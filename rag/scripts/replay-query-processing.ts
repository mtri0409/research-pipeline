import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnvironment } from "../src/server/rag/environment.ts";
import type { prepareQuery as prepareCurrent, QueryPlan } from "../src/server/rag/rag.ts";

const [logPath, outputPath, ...args] = process.argv.slice(2);
if (!logPath || !outputPath) throw new Error("Provide the benchmark log path and an output JSON path");
const implementation = args.find((arg) => arg.startsWith("--implementation="))?.slice("--implementation=".length);
const warmup = args.includes("--warmup");
const useOpenRouter = args.includes("--openrouter");
const positions = args.filter((arg) => /^\d+$/.test(arg));
const { prepareQuery, ragSettings }: { prepareQuery: typeof prepareCurrent; ragSettings: { queryParameters: object } } =
  implementation
    ? await import(pathToFileURL(resolve(implementation)).href)
    : await import("../src/server/rag/rag.ts");
const expected = JSON.parse(await readFile(new URL("../benchmarks/query-processing-expected.json", import.meta.url), "utf8"));
const { turns } = JSON.parse(await readFile(logPath, "utf8"));
if (turns.length !== 154 || !turns[0].timestamp.startsWith("2026-12-17")) {
  throw new Error("Expected the 154-turn benchmark dated 2026-12-17");
}
const env = loadEnvironment();
const queryBackend = useOpenRouter ? await import("../src/server/rag/remote-generation.ts").then(({ openRouterBackend, queryModel }) =>
  openRouterBackend(env("OPENROUTER_API_KEY"), queryModel)) : undefined;
const ollama = {
  host: env("OLLAMA_HOST") || "http://127.0.0.1:11434",
  chatModel: env("OLLAMA_CHAT_MODEL") || "qwen3:4b",
  queryBackend,
};
const results = [];
console.log(`Query replay PID ${process.pid}`);
if (warmup) {
  const plan = await prepareQuery(ollama, "What monitoring methods did the river survey use?", {});
  if (plan.warning) throw new Error(`Warm-up failed: ${plan.warning}`);
}
for (const [key, expectation] of Object.entries(expected.cases)) {
  if (positions.length && !positions.includes(key)) continue;
  const position = Number(key);
  const turn = turns[position - 1];
  const trace: NonNullable<Parameters<typeof prepareQuery>[3]> = { start: warmup ? "warm" : "unknown" };
  const started = performance.now();
  const after = await prepareQuery(ollama, turn.question, {}, trace);
  const before: QueryPlan = turn.retrieval.queryPlan;
  results.push({
    position, question: turn.question, expectation, before, after,
    beforeMs: turn.retrieval.timings.queryMs, afterMs: performance.now() - started,
    trace, previousAnswerStatus: turn.answers?.map(({ status }: { status: string }) => status),
  });
  await writeFile(outputPath, JSON.stringify({
    model: queryBackend?.model ?? ollama.chatModel,
    ...(queryBackend ? { provider: queryBackend.name } : { queryParameters: ragSettings.queryParameters }),
    warmup, pairs: expected.pairs, results,
  }, null, 2) + "\n");
  console.log(position, after.understanding?.intent, after.understanding?.ambiguity.status, after.warning ?? "");
}
