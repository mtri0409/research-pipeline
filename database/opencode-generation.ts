import { setTimeout as delay } from "node:timers/promises";

export type OpenCodeConfig = { baseUrl: string; provider: string; model: string };

type OpenCodeReply = {
  info: {
    providerID: string;
    modelID: string;
    error?: { name: string; data?: { message?: string } };
    structured?: unknown;
    tokens?: { input: number; output: number };
  };
};

type SessionStatus = { type: string; message?: string; action?: { reason: string } };

export async function generateWithOpenCode(
  config: OpenCodeConfig, system: string, input: string, schema: object,
) {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  async function request<T>(
    path: string, method: "GET" | "POST" | "DELETE", body?: object, timeout = 30_000, signal?: AbortSignal,
  ): Promise<T> {
    const deadline = AbortSignal.timeout(timeout);
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body && JSON.stringify(body),
      signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    });
    if (!response.ok) throw new Error(`OpenCode ${method} ${path} returned HTTP ${response.status}`);
    return await response.json() as T;
  }

  const { id } = await request<{ id: string }>("/session", "POST", {
    title: "RAG generation",
    permission: [{ permission: "*", pattern: "*", action: "deny" }],
  });
  if (typeof id !== "string" || !id.startsWith("ses")) throw new Error("OpenCode returned an invalid session ID");
  const session = `/session/${encodeURIComponent(id)}`;
  const controller = new AbortController();
  const { signal } = controller;

  async function watchUsageLimit(): Promise<void> {
    while (!signal.aborted) {
      await delay(2_000, undefined, { signal });
      const statuses = await request<Record<string, SessionStatus>>("/session/status", "GET", undefined, 3_000, signal)
        .catch(() => undefined);
      const status = statuses?.[id];
      if (status?.type === "retry" && status.action?.reason === "free_tier_limit") {
        throw new Error(`OpenCode: ${status.message ?? "Free usage limit reached"}`);
      }
    }
  }

  try {
    const reply = request<OpenCodeReply>(`${session}/message`, "POST", {
      model: { providerID: config.provider, modelID: config.model },
      system,
      format: { type: "json_schema", schema },
      parts: [{ type: "text", text: input }],
    }, 180_000, signal);
    const result = await Promise.race([reply, watchUsageLimit()]);
    if (!result?.info) throw new Error("OpenCode returned an invalid RAG response");
    const { info } = result;
    if (info.error) throw new Error(`OpenCode: ${info.error.data?.message ?? info.error.name}`);
    if (info.providerID !== config.provider || info.modelID !== config.model) {
      throw new Error("OpenCode replied with an unexpected model");
    }
    return {
      message: { content: JSON.stringify(info.structured) },
      prompt_eval_count: info.tokens?.input,
      eval_count: info.tokens?.output,
    };
  } catch (error) {
    await request<boolean>(`${session}/abort`, "POST", undefined, 5_000).catch(() => {});
    throw error;
  } finally {
    controller.abort();
    // Delete only the temporary session created for this generation.
    await request<boolean>(session, "DELETE", undefined, 5_000).catch(() => {});
  }
}
