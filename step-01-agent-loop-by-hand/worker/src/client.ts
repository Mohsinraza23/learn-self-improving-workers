import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.ts";
import { readApiKey } from "./env.ts";

/**
 * The only place that creates the client. Both options are passed explicitly,
 * because the SDK falls back to environment variables for any that are missing.
 */
export function createClient(apiKey: string = readApiKey()): Anthropic {
  return new Anthropic({ apiKey, baseURL: config.baseURL });
}
