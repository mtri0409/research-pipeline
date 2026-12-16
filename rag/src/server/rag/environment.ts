import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

export function loadEnvironment() {
  const sourcePath = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../.env");
  // The bundled server runs from rag/ rather than from src/.
  const path = [sourcePath, resolve(process.cwd(), ".env"), resolve(process.cwd(), "../.env")].find(existsSync) ?? sourcePath;
  const { parsed, error } = config({ path, processEnv: {} });
  if (error && (!("code" in error) || error.code !== "ENOENT")) {
    throw new Error("Could not load the repository .env", { cause: error });
  }
  return (name: string) => process.env[name]?.trim() || parsed?.[name]?.trim();
}
