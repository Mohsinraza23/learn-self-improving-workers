import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

/** The git-ignored .env in the repo root, found from this file, not from the current folder. */
export const ENV_FILE = fileURLToPath(new URL("../../../.env", import.meta.url));

const PLACEHOLDER = "your-bootcamp-workspace-key-here";

/**
 * Reads the key from the .env file only. process.env is ignored on purpose:
 * Claude Code sets its own ANTHROPIC_API_KEY there, and Node's --env-file
 * would let that one win. Errors never include the key.
 */
export function readApiKey(envFile: string = ENV_FILE): string {
  let text: string;
  try {
    text = readFileSync(envFile, "utf8");
  } catch {
    throw new Error(`Can't read ${envFile}. Copy .env.example to .env and add your key.`);
  }

  const key = parseEnv(text)["ANTHROPIC_API_KEY"]?.trim();
  if (!key || key === PLACEHOLDER) {
    throw new Error(`ANTHROPIC_API_KEY has no real value in ${envFile}.`);
  }
  return key;
}
