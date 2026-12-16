import { createFileRoute } from "@tanstack/react-router";
import type { ChatAnswer, ChatResponse } from "../../shared/chat-response.ts";

const json = (body: ChatResponse, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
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
        try {
          const { createRagService } = await import("../../server/rag/rag-service.ts");
          const service = createRagService(undefined, { generation: "puter" });
          try {
            const search = await service.search(question);
            const results = await service.generate(question, search);
            const answers: ChatAnswer[] = results.map((result, index) => {
              const provider = service.models[index].name;
              if (result.status === "error") {
                return { provider, model: result.model, status: "error", error: `Không lấy được phản hồi từ ${provider}.` };
              }
              return {
                provider, model: result.model, status: result.status, findings: result.findings, unanswered: result.unanswered,
                sources: result.sources.map(({ id, title, doi, section, pageStart, pageEnd }) => ({ id, title, doi, section, pageStart, pageEnd })),
              };
            });
            return json({ answers }, answers.every(({ status }) => status === "error") ? 502 : 200);
          } finally {
            await service.close();
          }
        } catch (error) {
          console.error("RAG chat failed", error instanceof Error ? error.name : "Unknown error");
          return json({ error: "Không truy cập được pipeline RAG. Vui lòng thử lại khi dịch vụ sẵn sàng." }, 503);
        }
      },
    },
  },
});
