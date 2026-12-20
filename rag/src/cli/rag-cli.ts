import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { appendChatTurn, contextLog, retrievalLog } from "../server/rag/chat-log.ts";
import { defaultGeneration } from "../server/rag/rag-generation.ts";
import { defaultContextPolicy, ragSettings, searchHit, type GenerationTrace, type RagAnswer } from "../server/rag/rag.ts";
import { embeddingModel } from "../server/rag/schema.ts";
import { coverageRetrieval } from "../server/rag/rag-retrieval.ts";
import { createRagService } from "../server/rag/rag-service.ts";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      keywords: { type: "string" }, "search-only": { type: "boolean" },
      debug: { type: "boolean" }, rerank: { type: "boolean" }, help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log('node --experimental-strip-types rag/src/cli/rag-cli.ts [--search-only] [--debug] [--rerank] [--keywords "English terms"] ["Question"]');
    console.log("Bỏ đối số câu hỏi để mở phiên chat. Nhập /exit để thoát.");
    return;
  }
  const question = positionals.join(" ").trim();
  const notices: string[] = [];
  const sessionId = randomUUID();
  const service = createRagService((notice) => notices.push(notice.message));
  const config = {
    generationProfile: defaultGeneration.profile,
    validateQuantities: defaultGeneration.validateQuantities,
    contextPolicy: defaultContextPolicy,
    generationParameters: ragSettings.generationParameters,
    queryModel: service.queryModel,
    models: service.models,
  };

  async function answer(input: string, interactive: boolean) {
    const started = performance.now();
    notices.length = 0;
    const search = await service.search(input, {
      keywords: values.keywords, rankingPolicy: values.rerank ? coverageRetrieval : undefined,
    });
    if (search.queryPlan.warning && !values.debug) console.error(search.queryPlan.warning);
    const retrieval = retrievalLog(search);
    const traces: Record<string, GenerationTrace> = { Ollama: {}, OpenRouter: {}, Puter: {} };
    const qwenTrace = traces.Ollama;
    try {
      if (values["search-only"]) {
        const ambiguity = search.queryPlan.understanding?.ambiguity;
        const output = ambiguity?.status === "clarify"
          ? { status: "needs_clarification", clarification: ambiguity.question }
          : search.passages.slice(0, 6).map(searchHit);
        console.log(JSON.stringify(output, null, 2));
      } else {
        const answers = await service.generate(input, search, traces);
        await appendChatTurn({
          sessionId, source: "cli", question: input, latency: { totalMs: performance.now() - started },
          config, retrieval, context: contextLog(traces), answers,
        });
        if (interactive) {
          for (const result of answers) {
            if (result.status === "needs_clarification") {
              console.log(result.clarification);
              continue;
            }
            console.log(`\n${result.model}`);
            if (result.status === "error") console.log(`Lỗi generation: ${result.error}\n`);
            else printAnswer(result);
          }
        } else {
          console.log(JSON.stringify({ answers }, null, 2));
          if (answers.every(({ status }) => status === "error")) process.exitCode = 1;
        }
      }
    } catch (error) {
      await appendChatTurn({
        sessionId, source: "cli", question: input, latency: { totalMs: performance.now() - started },
        config, retrieval, context: contextLog(traces),
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      if (values.debug) {
        const directory = new URL(`../../../debug/${randomUUID()}/`, import.meta.url);
        const traceFile = new URL("trace.json", directory);
        const diagnostics = {
          question: input, queryPlan: search.queryPlan, embeddingModel, notices,
          reranking: values.rerank ? coverageRetrieval.rerank : undefined,
          vector: search.vector, lexical: search.lexical, fused: search.passages.map(searchHit),
          context: qwenTrace.context ?? [], cited: qwenTrace.cited ?? [], reason: qwenTrace.reason,
          contextBudget: qwenTrace.contextBudget, contextSkipped: qwenTrace.contextSkipped,
          generation: service.models.map(({ name, model }) => ({ provider: name, model, ...modelDiagnostics(traces[name]) })),
          timings: {
            ...search.timings, contextMs: qwenTrace.contextMs ?? 0, generationMs: qwenTrace.generationMs ?? 0,
            totalMs: performance.now() - started,
          },
        };
        await mkdir(directory, { recursive: true });
        await writeFile(traceFile, JSON.stringify(diagnostics, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
        console.error(`Debug: ${fileURLToPath(traceFile)}`);
      }
    }
  }

  try {
    if (question) {
      await answer(question, false);
      return;
    }

    const terminal = Boolean(process.stdin.isTTY && process.stderr.isTTY);
    const chat = createInterface({ input: process.stdin, output: process.stderr, terminal, crlfDelay: Infinity });
    chat.setPrompt("Bạn: ");
    if (terminal) chat.prompt();
    try {
      for await (const line of chat) {
        const input = line.trim();
        if (input === "/exit") break;
        if (input) {
          try {
            await answer(input, true);
          } catch (error) {
            reportError(error);
          }
        }
        if (terminal) chat.prompt();
      }
    } finally {
      chat.close();
    }
  } finally {
    await service.close();
  }
}

function modelDiagnostics({ cited, reason, generationMs, validation, error }: GenerationTrace) {
  return { cited, reason, generationMs, validation, error };
}

function printAnswer(result: RagAnswer) {
  if (result.status === "insufficient_evidence") {
    console.log("LLM: Chưa đủ bằng chứng trong tài liệu để trả lời.\n");
    return;
  }
  console.log("LLM:");
  for (const { text, sources } of result.findings) {
    console.log(`- ${text} ${sources.map((id) => `[${id}]`).join(" ")}`);
  }
  if (result.unanswered) console.log(`- Chưa đủ bằng chứng: ${result.unanswered}`);
  console.log("\nNguồn");
  for (const source of result.sources) {
    const page = source.pageStart === null ? "" : source.pageEnd && source.pageEnd !== source.pageStart
      ? `, trang ${source.pageStart}–${source.pageEnd}` : `, trang ${source.pageStart}`;
    console.log(`[${source.id}] ${source.doi ? `DOI ${source.doi}` : source.title}${page}`);
  }
  console.log();
}

function reportError(error: unknown) {
  if (error instanceof DrizzleQueryError) {
    const cause = error.cause;
    console.error("PostgreSQL hybrid search failed", cause instanceof Error ? cause.message : "");
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
}

main().catch((error: unknown) => {
  reportError(error);
  process.exitCode = 1;
});
