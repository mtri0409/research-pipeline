import "dotenv/config";

async function pingPuter(
  model = "infron:deepseek/deepseek-v4.1-flash-1017:free"
): Promise<void> {
  const token = process.env.PUTER_AUTH_TOKEN;

  if (!token) {
    throw new Error("Missing PUTER_AUTH_TOKEN");
  }

  const start = performance.now();

  try {
    const response = await fetch(
      "https://api.puter.com/drivers/call",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          interface: "puter-chat-completion",
          driver: "ai-chat",
          method: "complete",
          args: {
            model,
            messages: [
              { role: "user", content: "Reply only: PONG" },
            ],
            max_tokens: 16,
            temperature: 0,
          },
        }),
        signal: AbortSignal.timeout(30_000),
      }
    );

    const body = await response.text();

    console.log({
      status: response.ok ? "OK" : "FAILED",
      model,
      httpStatus: response.status,
      latency: `${Math.round(performance.now() - start)} ms`,
      retryAfter: response.headers.get("retry-after"),
      response: body,
    });
  } catch (error) {
    console.error({
      status: "FAILED",
      model,
      latency: `${Math.round(performance.now() - start)} ms`,
      error: error instanceof Error ? error.message : error,
    });
  }
}

await pingPuter(process.argv[2]);