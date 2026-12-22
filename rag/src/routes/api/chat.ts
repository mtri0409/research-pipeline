import { createFileRoute } from "@tanstack/react-router";
import type { ChatAnswer, ChatResponse } from "../../shared/chat-response.ts";
import type { GenerationTrace } from "../../server/rag/rag.ts";

const json = (body: ChatResponse, status = 200, completed?: number) =>
  Response.json(body, { status, headers: {
    "Cache-Control": "no-store",
    ...(completed !== undefined && { "X-Simulation-Completed": String(completed) }),
  } });

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const sessionId = new URL(request.url).searchParams.get("simulation");
        if (!sessionId || !/^[A-Za-z0-9_-]{1,100}$/.test(sessionId)) {
          return json({ error: "Mã phiên mô phỏng không hợp lệ." }, 400);
        }
        try {
          const { readSimulationCheckpoint, withSimulationSession } = await import("../../server/rag/chat-log.ts");
          const checkpoint = await withSimulationSession(sessionId, () => readSimulationCheckpoint(sessionId));
          return checkpoint
            ? Response.json(checkpoint, { headers: { "Cache-Control": "no-store" } })
            : json({ error: "Log không khớp thứ tự câu hỏi của bộ mô phỏng." }, 409);
        } catch (error) {
          console.error("Could not read simulation checkpoint", error);
          return json({ error: "Không đọc được checkpoint mô phỏng." }, 500);
        }
      },
      POST: async ({ request }) => {
        const started = performance.now();
        if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
          return json({ error: "Yêu cầu phải có định dạng JSON." }, 415);
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json({ error: "Không đọc được JSON của yêu cầu." }, 400);
        }
        const question = body && typeof body === "object" && "question" in body && typeof body.question === "string"
          ? body.question.trim() : "";
        if (!question || new TextEncoder().encode(question).length > 1500) {
          return json({ error: "Câu hỏi cần có nội dung và dài tối đa 1.500 byte UTF-8." }, 400);
        }
        const requestedSessionId = body && typeof body === "object" && "sessionId" in body && typeof body.sessionId === "string"
          ? body.sessionId : undefined;
        if (body && typeof body === "object" && "simulationIndex" in body) {
          const index = body.simulationIndex;
          const { default: questions } = await import("../../../benchmarks/benchmark_100/questions.json");
          if (typeof index !== "number" || !Number.isInteger(index) || questions[index] !== question ||
              !requestedSessionId || !/^[A-Za-z0-9_-]{1,100}$/.test(requestedSessionId)) {
            return json({ error: "Câu hỏi hoặc mã phiên mô phỏng không hợp lệ." }, 400);
          }
          try {
            const { readSimulationCheckpoint, withSimulationSession } = await import("../../server/rag/chat-log.ts");
            return await withSimulationSession(requestedSessionId, async () => {
              const checkpoint = await readSimulationCheckpoint(requestedSessionId);
              if (!checkpoint || index > checkpoint.completed) {
                return json({ error: "Vị trí câu hỏi không khớp checkpoint." }, 409);
              }
              if (index < checkpoint.completed) {
                return json({ answers: [] }, 200, checkpoint.completed);
              }
              if (request.signal.aborted) return json({ error: "Yêu cầu đã dừng." }, 408);
              return answerQuestion(question, requestedSessionId, started, index + 1);
            });
          } catch (error) {
            console.error("Could not process simulation checkpoint", error);
            return json({ error: "Không xử lý được checkpoint mô phỏng." }, 500);
          }
        }
        return answerQuestion(question, requestedSessionId, started);
      },
    },
  },
});

async function answerQuestion(question: string, requestedSessionId: string | undefined, started: number, completed?: number) {
  let chatLog: typeof import("../../server/rag/chat-log.ts") | undefined;
  let sessionId: string | undefined;
  try {
    chatLog = await import("../../server/rag/chat-log.ts");
    sessionId = chatLog.resolveSessionId(requestedSessionId);
  } catch (error) {
    console.error("Chat log unavailable", error instanceof Error ? error.message : "Unknown error");
  }
  let config: Record<string, unknown> = {};
  try {
    const [{ defaultGeneration }, { defaultContextPolicy, ragSettings }] = await Promise.all([
      import("../../server/rag/rag-generation.ts"),
      import("../../server/rag/rag.ts"),
    ]);
    config = {
      generationProfile: defaultGeneration.profile,
      validateQuantities: defaultGeneration.validateQuantities,
      contextPolicy: defaultContextPolicy,
      generationParameters: ragSettings.generationParameters,
    };
  } catch (error) {
    console.error("Chat config unavailable", error instanceof Error ? error.message : "Unknown error");
  }
  let retrieval: unknown;
  let context: unknown;
  try {
    const { createRagService } = await import("../../server/rag/rag-service.ts");
    const service = createRagService(undefined, { generation: "puter" });
    config = { ...config, models: service.models, queryModel: service.queryModel };
    try {
      const search = await service.search(question);
      if (chatLog) retrieval = chatLog.retrievalLog(search);
      const traces: Record<string, GenerationTrace> = Object.fromEntries(
        service.models.map(({ name }) => [name, {}]),
      );
      const results = await service.generate(question, search, traces);
      if (chatLog) context = chatLog.contextLog(traces);
      const answers: ChatAnswer[] = results.map((result, index) => {
        if (result.status === "needs_clarification") {
          return { provider: "Ollama", ...result };
        }
        const provider = service.models[index].name;
        if (result.status === "error") {
          return { provider, model: result.model, status: "error", error: `Không lấy được phản hồi từ ${provider}.` };
        }
        return {
          provider, model: result.model, status: result.status, findings: result.findings, unanswered: result.unanswered,
          sources: result.sources.map(({ id, title, doi, section, pageStart, pageEnd }) => ({ id, title, doi, section, pageStart, pageEnd })),
        };
      });
      const latency = { totalMs: performance.now() - started };
      const saved = await chatLog?.appendChatTurn({
        sessionId, source: "web", question, latency, config, retrieval, context, answers,
      });
      return json({ answers }, answers.every(({ status }) => status === "error") ? 502 : 200, saved ? completed : undefined);
    } finally {
      await service.close().catch((error) => console.error("Could not close chat service", error));
    }
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
    console.error("RAG chat failed", error instanceof Error
      ? [error.name, error.message, cause].filter(Boolean).join(": ") : String(error));
    const saved = await chatLog?.appendChatTurn({
      sessionId, source: "web", question, latency: { totalMs: performance.now() - started },
      config, retrieval, context,
      error: "Không truy cập được pipeline RAG. Vui lòng thử lại khi dịch vụ sẵn sàng.",
    });
    return json({ error: "Không truy cập được pipeline RAG. Vui lòng thử lại khi dịch vụ sẵn sàng." }, 503, saved ? completed : undefined);
  }
}
