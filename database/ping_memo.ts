import { loadEnvironment } from "./environment.ts";

const API_KEY = loadEnvironment()("OPENROUTER_API_KEY");
const MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";

async function ping() {
  if (!API_KEY) throw new Error("Missing API key");

  const start = performance.now();

  const res = await fetch(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "user", content: "Reply only with PONG" },
        ],
        temperature: 0.1,
        max_tokens: 256,
        reasoning: { enabled: false },
        stream: false,
      }),
      signal: AbortSignal.timeout(60000),
    }
  );

  const data = await res.json();

  console.log("Status:", res.status);
  console.log("Latency:", ((performance.now() - start) / 1000).toFixed(2), "s");

  if (!res.ok || data.error) {
    console.error("FAILED:", data);
    process.exitCode = 1;
    return;
  }

  console.log("Model:", data.model);
  console.log("Provider:", data.provider);
  console.log("Reply:", data.choices?.[0]?.message?.content);
  console.log("Usage:", data.usage);
  console.log("Raw:", JSON.stringify(data, null, 2));
}

ping().catch(console.error);