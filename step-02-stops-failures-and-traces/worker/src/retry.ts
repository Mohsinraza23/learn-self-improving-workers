import Anthropic from "@anthropic-ai/sdk";
import { SpanKind, type Span } from "@opentelemetry/api";
import { Stop, type Clock, type RunBudget } from "./budget.ts";
import { config } from "./config.ts";
import { costOf, PRICES, promptTokens } from "./prices.ts";
import { inSpan, type Scope } from "./tracing.ts";

export type Reply = Anthropic.Message & { _request_id?: string | null };

/** The one part of the SDK client the worker needs, so a test can pass a fake. */
export interface ModelClient {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming, options: { timeout: number; maxRetries: 0 }): PromiseLike<Reply>;
  };
}

/** One attempt that got no reply, for the run's record. */
export interface FailedAttempt {
  requestId: string | null;
  error: string;
  /** The connection dropped or timed out, so we can't tell whether it was billed. */
  costUnknown: boolean;
  /** Null when it won't be retried. */
  waitMs: number | null;
}

/** The call failed for good. The next batch would most likely meet the same problem, so the whole run ends. */
export class CallFailed extends Stop {}

const RETRY_STATUSES = new Set([408, 409, 429, 500, 502, 503, 504, 529]);

/** True only for the service's problems. The rest are ours to fix, and sending the same thing again can't help. */
function isWorthRetrying(error: unknown): boolean {
  if (error instanceof Anthropic.APIConnectionError) return true; // a dropped connection or a missed deadline
  if (!(error instanceof Anthropic.APIError) || error.status === undefined) return false;
  // A spend limit is a 429 too, but it lasts until somebody raises it or the month ends.
  if (error.errorCode?.endsWith("spend_limit_reached")) return false;
  if (error.headers?.get("x-should-retry") === "false") return false;
  return RETRY_STATUSES.has(error.status);
}

/** How long the service asked us to wait, if it gave a usable time. */
function retryAfterMs(error: unknown, clock: Clock): number | undefined {
  const header = error instanceof Anthropic.APIError ? error.headers?.get("retry-after") : undefined;
  if (!header) return undefined;
  const seconds = Number(header);
  const ms = Number.isNaN(seconds) ? Date.parse(header) - clock.date().getTime() : seconds * 1000;
  return ms > 0 ? ms : undefined;
}

/** Makes one model call. This is the only place that retries, and it checks the budget before every attempt. */
export async function callModel(
  client: ModelClient,
  params: Anthropic.MessageCreateParamsNonStreaming,
  budget: RunBudget,
  clock: Clock,
  scope: Scope,
  onFailedAttempt: (attempt: FailedAttempt) => void,
): Promise<Reply> {
  for (let retry = 0; ; retry++) {
    budget.check();
    const timeout = Math.ceil(Math.min(config.requestDeadlineMs, budget.remainingMs()));
    try {
      return await attempt(client, params, timeout, retry, scope);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const backoff = config.retryWaitsMs[retry];
      let waitMs: number | null = null;
      let stop: CallFailed | undefined;

      if (!isWorthRetrying(error)) {
        stop = new CallFailed("failed", `not retried, because trying again can't fix it: ${message}`);
      } else if (backoff === undefined) {
        stop = new CallFailed("failed", `still failing after ${retry} retries: ${message}`);
      } else {
        // The jitter shortens a wait by up to a quarter, so workers don't all come back at once.
        waitMs = retryAfterMs(error, clock) ?? backoff * (1 - clock.random() * 0.25);
        if (waitMs >= budget.remainingMs()) {
          stop = new CallFailed("time_limit", `the next retry would pass the batch's time limit: ${message}`);
          waitMs = null;
        }
      }

      onFailedAttempt({
        requestId: (error instanceof Anthropic.APIError && error.requestID) || null,
        error: message,
        costUnknown: error instanceof Anthropic.APIConnectionError,
        waitMs,
      });
      if (stop) throw stop;
      await clock.sleep(waitMs ?? 0);
    }
  }
}

/** Sends the request once, in a span of its own. The span holds counts and ids, never the prompt or the answer. */
function attempt(
  client: ModelClient,
  params: Anthropic.MessageCreateParamsNonStreaming,
  timeout: number,
  retry: number,
  scope: Scope,
): Promise<Reply> {
  const attributes = {
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": "anthropic",
    "gen_ai.request.model": params.model,
    "gen_ai.request.max_tokens": params.max_tokens,
    "stockroom.retry": retry,
  };
  return inSpan(scope, `chat ${params.model}`, { kind: SpanKind.CLIENT, attributes }, async (span) => {
    try {
      const reply = await client.messages.create(params, { timeout, maxRetries: 0 });
      describe(span, params.model, reply);
      return reply;
    } catch (error) {
      if (error instanceof Anthropic.APIError && error.requestID) span.setAttribute("stockroom.request_id", error.requestID);
      throw error;
    }
  });
}

function describe(span: Span, model: string, { id, model: answeredBy, stop_reason, usage, _request_id }: Reply): void {
  // The names under gen_ai are OpenTelemetry's. It has none for a request id or a cost, so those are ours.
  span.setAttributes({
    ...(id && { "gen_ai.response.id": id }),
    ...(answeredBy && { "gen_ai.response.model": answeredBy }),
    "gen_ai.response.finish_reasons": [String(stop_reason)],
    "gen_ai.usage.input_tokens": promptTokens(usage),
    "gen_ai.usage.output_tokens": usage.output_tokens,
    "gen_ai.usage.cache_read.input_tokens": usage.cache_read_input_tokens ?? 0,
    "gen_ai.usage.cache_write.input_tokens": usage.cache_creation_input_tokens ?? 0,
    ...(_request_id && { "stockroom.request_id": _request_id }),
    "stockroom.prices_checked_on": PRICES.checkedOn,
  });
  try {
    span.setAttribute("stockroom.cost_usd", costOf(model, usage));
  } catch {
    // The loop works out the cost as well, and ends the run when it can't.
  }
}
