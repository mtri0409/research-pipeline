import { fileURLToPath } from "node:url";
import { config } from "dotenv";

export function loadEnvironment() {
  const path = fileURLToPath(new URL("../.env", import.meta.url));
  const { parsed, error } = config({ path, processEnv: {} });
  if (error && (!("code" in error) || error.code !== "ENOENT")) {
    throw new Error("Could not load the repository .env", { cause: error });
  }
  return (name: string) => process.env[name]?.trim() || parsed?.[name]?.trim();
}
