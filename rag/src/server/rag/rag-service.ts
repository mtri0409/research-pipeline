import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadEnvironment } from "./environment.ts";
import { generateAnswer, generateAnswers, hybridSearch, type GenerationTrace } from "./rag.ts";
import { openRouterBackend, puterBackend } from "./remote-generation.ts";

type Search = Awaited<ReturnType<typeof hybridSearch>>;
type RagServiceOptions = { generation?: "all" | "puter" };

export function createRagService(onnotice?: (notice: postgres.Notice) => void, options: RagServiceOptions = {}) {
  const env = loadEnvironment();
  const url = env("DATABASE_URL");
  if (!url) throw new Error("Set DATABASE_URL in the environment or the repository .env file");
  const ollama = {
    host: env("OLLAMA_HOST") || "http://127.0.0.1:11434",
    chatModel: env("OLLAMA_CHAT_MODEL") || "qwen3:4b",
  };
  const remotes = [
    openRouterBackend(env("OPENROUTER_API_KEY")),
    puterBackend(env("PUTER_AUTH_TOKEN"), env("PUTER_MODEL")),
  ];
  const puter = remotes[1];
  const client = postgres(url, { max: 1, connect_timeout: 5, onnotice });
  const db = drizzle(client);
  const puterOnly = options.generation === "puter";
  const models = puterOnly
    ? [{ name: puter.name, model: puter.model }]
    : [{ name: "Ollama", model: ollama.chatModel }, ...remotes.map(({ name, model }) => ({ name, model }))];
  return {
    models,
    search: (question: string, options?: Parameters<typeof hybridSearch>[3]) => hybridSearch(db, ollama, question, options),
    generate: async (question: string, search: Search, traces?: Record<string, GenerationTrace>) => {
      if (!puterOnly) {
        return generateAnswers(ollama, remotes, question, search.passages, { language: search.queryPlan.language }, traces);
      }
      const trace = traces?.Puter;
      try {
        const answer = await generateAnswer(ollama, question, search.passages, { language: search.queryPlan.language, trace }, puter);
        return [{ model: puter.model, ...answer }];
      } catch (cause) {
        const error = cause instanceof Error ? cause.message : `${puter.name} generation failed`;
        if (trace) trace.error = error;
        return [{ model: puter.model, status: "error" as const, error }];
      }
    },
    close: () => client.end({ timeout: 5 }),
  };
}
