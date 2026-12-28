import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.ts";
import { readApiKey } from "./env.ts";

/**
 * The only place that creates the client. The key and the address are passed explicitly,
 * because the SDK falls back to environment variables for any that are missing. The SDK's
 * retries are off, because retry.ts does them and two layers would multiply the attempts.
 * Its own tracing is off too, because tracing.ts decides what may go in a span.
 */
export function createClient(apiKey: string = readApiKey()): Anthropic {
  return new Anthropic({
    apiKey,
    baseURL: config.baseURL,
    maxRetries: 0,
    timeout: config.requestDeadlineMs,
    openTelemetry: false,
  });
}
