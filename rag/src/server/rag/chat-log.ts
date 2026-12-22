import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import simulationQuestions from "../../../benchmarks/benchmark_100/questions.json";
import type { GenerationTrace, Passage } from "./rag.ts";

export type ChatLogSource = "web" | "cli";

export type ChatLogTurn = {
  id: string;
  timestamp: string;
  source: ChatLogSource;
  question: string;
  latency?: unknown;
  config?: unknown;
  retrieval?: unknown;
  context?: unknown;
  answers?: unknown[];
  error?: string;
};

export type ChatLogFile = {
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  turns: ChatLogTurn[];
};

type ChatLogInput = {
  sessionId?: string | null;
  source: ChatLogSource;
  question: string;
  latency?: unknown;
  config?: unknown;
  retrieval?: unknown;
  context?: unknown;
  answers?: unknown[];
  error?: string;
};

export function retrievalLog(search: {
  queryPlan: unknown;
  timings: unknown;
  models?: unknown;
  vector?: unknown[];
  lexical?: unknown[];
  retrievalPlan?: unknown;
  passages: readonly Passage[];
}) {
  return {
    queryPlan: search.queryPlan,
    timings: search.timings,
    models: search.models,
    vector: search.vector,
    lexical: search.lexical,
    ...(search.retrievalPlan !== undefined ? { retrievalPlan: search.retrievalPlan } : {}),
    passages: search.passages.map(({ content: _content, tokenCount: _tokenCount, ...hit }) => hit),
  };
}

export function contextLog(traces: Record<string, GenerationTrace>) {
  return Object.fromEntries(Object.entries(traces).map(([provider, trace]) => [provider, {
    model: trace.model,
    context: trace.context,
    contextInput: trace.contextInput,
    contextBytes: trace.contextBytes,
    sourceTokenCount: trace.sourceTokenCount,
    contextBudget: trace.contextBudget,
    contextSkipped: trace.contextSkipped,
    contextMs: trace.contextMs,
    generationMs: trace.generationMs,
    reason: trace.reason,
    cited: trace.cited,
    rawModelReply: trace.rawModelReply,
    ...(trace.extractedEvidence ? { extractedEvidence: trace.extractedEvidence } : {}),
    ...(trace.stagedFallback ? { stagedFallback: trace.stagedFallback } : {}),
    beforeValidation: trace.beforeValidation,
    validation: trace.validation,
    ...(trace.completeness ? { completeness: trace.completeness } : {}),
    error: trace.error,
  }]));
}

const sessionIdPattern = /^[A-Za-z0-9_-]{1,100}$/;
const writeQueues = new Map<string, Promise<void>>();
const simulationQueues = new Map<string, Promise<unknown>>();

export async function withSimulationSession<T>(sessionId: string, handler: () => Promise<T>): Promise<T> {
  const previous = simulationQueues.get(sessionId);
  const current = (previous ?? Promise.resolve()).catch(() => undefined).then(handler);
  simulationQueues.set(sessionId, current);
  try {
    return await current;
  } finally {
    if (simulationQueues.get(sessionId) === current) simulationQueues.delete(sessionId);
  }
}

export async function readSimulationCheckpoint(sessionId: string) {
  if (!sessionIdPattern.test(sessionId)) throw new Error("Invalid simulation session ID");
  const log = await readLog(join(chatLogDirectory(), `${sessionId}.json`));
  const turns = log?.turns ?? [];
  if (turns.length > simulationQuestions.length ||
      turns.some((turn, index) => turn.source !== "web" || turn.question !== simulationQuestions[index])) {
    return undefined;
  }
  return { completed: turns.length, total: simulationQuestions.length };
}

export function resolveSessionId(value?: string | null) {
  const trimmed = value?.trim();
  return trimmed && sessionIdPattern.test(trimmed) ? trimmed : randomUUID();
}

function findRepositoryRoot(start: string) {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, ".git")) || existsSync(join(current, "rag", "package.json"))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

export function chatLogDirectory() {
  const configured = process.env.CHAT_LOG_DIR?.trim();
  return configured || join(findRepositoryRoot(process.cwd()), "output", "log-chat");
}

export async function appendChatTurn(input: ChatLogInput) {
  const sessionId = resolveSessionId(input.sessionId);
  const file = join(chatLogDirectory(), `${sessionId}.json`);
  const previous = writeQueues.get(file) ?? Promise.resolve();
  const current = previous.then(() => writeTurn(file, sessionId, input));
  const queued = current.catch(() => undefined);
  writeQueues.set(file, queued);
  try {
    await current;
    return file;
  } catch (error) {
    console.error("Could not write chat log", error instanceof Error ? error.message : "Unknown error");
    return undefined;
  } finally {
    if (writeQueues.get(file) === queued) writeQueues.delete(file);
  }
}

async function writeTurn(file: string, sessionId: string, input: ChatLogInput) {
  await mkdir(dirname(file), { recursive: true });
  const now = new Date().toISOString();
  const existing = await readLog(file);
  const log: ChatLogFile = existing ?? { sessionId, createdAt: now, updatedAt: now, turns: [] };
  log.updatedAt = now;
  log.turns.push({
    id: randomUUID(),
    timestamp: now,
    source: input.source,
    question: input.question,
    ...(input.latency !== undefined ? { latency: input.latency } : {}),
    ...(input.config !== undefined ? { config: input.config } : {}),
    ...(input.retrieval !== undefined ? { retrieval: input.retrieval } : {}),
    ...(input.context !== undefined ? { context: input.context } : {}),
    ...(input.answers ? { answers: input.answers } : {}),
    ...(input.error ? { error: input.error } : {}),
  });
  const temporaryFile = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryFile, `${JSON.stringify(log, null, 2)}\n`, "utf8");
    await rename(temporaryFile, file);
  } catch (error) {
    await rm(temporaryFile, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readLog(file: string): Promise<ChatLogFile | undefined> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as ChatLogFile;
    return parsed && Array.isArray(parsed.turns) ? parsed : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
