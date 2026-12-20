import { createFileRoute } from "@tanstack/react-router";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const Route = createFileRoute("/api/knowledge/$jobId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const jobId = params.jobId ?? "";
        if (!/^[a-f0-9]{32}$/.test(jobId)) {
          return json({ detail: "Mã job không hợp lệ." }, 400);
        }
        const { forwardPipeline } = await import("../../server/rag/knowledge-proxy.ts");
        return forwardPipeline(`/jobs/${jobId}`, { method: "GET", headers: { accept: "application/json" } });
      },
    },
  },
});
