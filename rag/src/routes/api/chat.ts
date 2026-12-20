import { createFileRoute } from "@tanstack/react-router";
import type { ChatAnswer, ChatResponse } from "../../shared/chat-response.ts";
import type { GenerationTrace } from "../../server/rag/rag.ts";

const json = (body: ChatResponse, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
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
            await chatLog?.appendChatTurn({
              sessionId, source: "web", question, latency, config, retrieval, context, answers,
            });
            return json({ answers }, answers.every(({ status }) => status === "error") ? 502 : 200);
          } finally {
            await service.close();
          }
        } catch (error) {
          const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
          console.error("RAG chat failed", error instanceof Error
            ? [error.name, error.message, cause].filter(Boolean).join(": ") : String(error));
          await chatLog?.appendChatTurn({
            sessionId, source: "web", question, latency: { totalMs: performance.now() - started },
            config, retrieval, context,
            error: "Không truy cập được pipeline RAG. Vui lòng thử lại khi dịch vụ sẵn sàng.",
          });
          return json({ error: "Không truy cập được pipeline RAG. Vui lòng thử lại khi dịch vụ sẵn sàng." }, 503);
        }
      },
    },
  },
});
