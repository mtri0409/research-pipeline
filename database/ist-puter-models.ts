import { init } from "@heyputer/puter.js/src/init.cjs";
import { loadEnvironment } from "./environment.ts";

const token = loadEnvironment()("PUTER_AUTH_TOKEN");
if (!token) throw new Error("Set PUTER_AUTH_TOKEN in the repository .env");
const puter = init(token);

const models = await puter.ai.listModels();

const freeModels = models
  .filter((m: any) => {
    const input = m.costs?.[m.input_cost_key];
    const output = m.costs?.[m.output_cost_key];

    const isFree =
      input != null &&
      output != null &&
      Number(input) === 0 &&
      Number(output) === 0;

    const isFreeVariant =
      m.id?.endsWith(":free") ||
      m.puterId?.endsWith(":free");

    const supportsText =
      m.modalities?.output?.includes("text") ?? true;

    return supportsText && (isFree || isFreeVariant);
  })
  .map((m: any) => ({
    model: m.id,
    puterId: m.puterId,
    provider: m.provider,
    context: m.context,
    max_output: m.max_tokens,
    input_cost: m.costs?.[m.input_cost_key],
    output_cost: m.costs?.[m.output_cost_key],
  }));

console.log("Total models:", models.length);
console.log("Free models:", freeModels.length);

console.table(freeModels);
