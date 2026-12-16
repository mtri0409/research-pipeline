import { init } from "@heyputer/puter.js/src/init.cjs";
import { loadEnvironment } from "./environment.ts";

async function main() {
  try {
    const env = loadEnvironment();
    const token = env("PUTER_AUTH_TOKEN");
    const model = process.argv[2]?.trim() || env("PUTER_MODEL");
    if (!token || !model) {
      console.error("Set PUTER_AUTH_TOKEN and PUTER_MODEL in the repository .env");
      process.exitCode = 1;
      return;
    }
    const puter = init(token);

    console.log("Testing:", model);

    const start = performance.now();

    const response = await puter.ai.chat(
      "Reply only with PONG",
      { model, signal: AbortSignal.timeout(60_000) }
    );

    console.log("Status: SUCCESS");
    console.log("Latency:", Math.round(performance.now() - start), "ms");
    console.log("Reply:", response.message?.content);

  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
    console.error(typeof status === "number" ? `Puter returned HTTP ${status}` : "Puter ping failed");
    process.exitCode = 1;
  }
}

main();
