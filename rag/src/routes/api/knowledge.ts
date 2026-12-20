import { createFileRoute } from "@tanstack/react-router";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const Route = createFileRoute("/api/knowledge")({
  server: {
    handlers: {
      GET: async () => {
        const { forwardPipeline } = await import("../../server/rag/knowledge-proxy.ts");
        return forwardPipeline("/status", { method: "GET", headers: { accept: "application/json" } });
      },
      POST: async ({ request }) => {
        const contentType = request.headers.get("content-type") ?? "";
        if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
          return json({ detail: "Yêu cầu phải có định dạng multipart/form-data." }, 415);
        }
        if (!request.body) {
          return json({ detail: "Thiếu nội dung tệp tải lên." }, 400);
        }
        const { forwardPipeline } = await import("../../server/rag/knowledge-proxy.ts");
        return forwardPipeline("/ingest", {
          method: "POST",
          headers: { "content-type": contentType, accept: "application/json" },
          body: request.body,
          duplex: "half",
        } as RequestInit & { duplex: "half" });
      },
    },
  },
});
