import { loadEnvironment } from "./environment.ts";

function apiBase() {
  const env = loadEnvironment();
  return (env("PIPELINE_API_URL") || "http://127.0.0.1:8000").replace(/\/+$/, "");
}

export async function forwardPipeline(path: string, init: RequestInit): Promise<Response> {
  try {
    const response = await fetch(`${apiBase()}${path}`, init);
    const body = await response.text();
    return new Response(body, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("content-type") ?? "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Pipeline API unavailable", error instanceof Error ? error.message : "Unknown error");
    return Response.json(
      { detail: "Không kết nối được dịch vụ nạp tri thức. Hãy chạy research/pipeline/service.py." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
