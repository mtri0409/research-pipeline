import { init } from "@heyputer/puter.js/src/init.cjs";
import type { GenerationBackend } from "./rag.ts";

export const nemotronModel = "nvidia/nemotron-3-ultra-550b-a55b:free";
export const queryModel = "nvidia/nemotron-3.5-lightning:free";
const outputName = "rag_answer";
const maxTokens = 2048;
const timeoutMs = 180_000;

type OpenRouterReply = {
  error?: unknown;
  choices?: {
    finish_reason?: string;
    message?: { tool_calls?: { function: { name: string; arguments: string } }[] };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

export function openRouterBackend(apiKey?: string, model = nemotronModel): GenerationBackend {
  const toolName = model === queryModel ? "query_plan" : outputName;
  const description = model === queryModel
    ? "Return the keywords and structured analysis for the search query."
    : "Return the final answer with its evidence citations.";
  return {
    name: "OpenRouter",
    model,
    async generate(system, input, schema) {
      if (!apiKey) throw new Error("Set OPENROUTER_API_KEY in the repository .env");
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, { role: "user", content: input }],
          temperature: 0,
          max_tokens: maxTokens,
          reasoning: { enabled: false },
          tools: [{
            type: "function",
            function: { name: toolName, description, parameters: schema },
          }],
          tool_choice: { type: "function", function: { name: toolName } },
          provider: { require_parameters: true },
        }),
      });
      if (!response.ok) throw new Error(`OpenRouter returned HTTP ${response.status}`);
      const reply = await response.json() as OpenRouterReply;
      if (reply.error) throw new Error("OpenRouter returned a generation error");
      const choice = reply.choices?.[0];
      const calls = choice?.message?.tool_calls;
      return {
        message: { content: calls?.length === 1 && calls[0].function.name === toolName ? calls[0].function.arguments : undefined },
        done_reason: choice?.finish_reason,
        prompt_eval_count: reply.usage?.prompt_tokens,
        eval_count: reply.usage?.completion_tokens,
      };
    },
  };
}

export function puterBackend(authToken?: string, model?: string): GenerationBackend {
  let puter: ReturnType<typeof init> | undefined;
  return {
    name: "Puter",
    model: model ?? "Puter",
    async generate(system, input, schema) {
      if (!authToken) throw new Error("Set PUTER_AUTH_TOKEN in the repository .env");
      if (!model) throw new Error("Set PUTER_MODEL in the repository .env");
      try {
        puter ??= init(authToken);
        const reply = await puter.ai.chat([
          {
            role: "system",
            content: `${system}\nReturn only a JSON object that matches this schema.\n${JSON.stringify(schema)}`,
          },
          { role: "user", content: input },
        ], {
          model, normalize: true, max_tokens: maxTokens,
          signal: AbortSignal.timeout(timeoutMs),
          outputFormat: { type: "json_schema", name: outputName, strict: true, schema },
        });
        const content = reply.message?.content;
        return {
          message: {
            content: typeof content === "string"
              ? content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu, "$1")
              : undefined,
          },
          done_reason: reply.finish_reason,
          prompt_eval_count: reply.usageDetails?.inputTokens ?? reply.usage?.prompt_tokens,
          eval_count: reply.usageDetails?.outputTokens ?? reply.usage?.completion_tokens,
        };
      } catch (error) {
        // The SDK can reject with an object that includes request data.
        const status = typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
        throw new Error(typeof status === "number" && status > 0 ? `Puter returned HTTP ${status}` : "Puter chat request failed");
      }
    },
  };
}
