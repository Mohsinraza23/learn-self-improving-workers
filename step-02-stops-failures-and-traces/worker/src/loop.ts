import type Anthropic from "@anthropic-ai/sdk";
import { SpanKind } from "@opentelemetry/api";
import { RunBudget, Stop, systemClock, type Clock, type StopReason } from "./budget.ts";
import { config } from "./config.ts";
import { costOf } from "./prices.ts";
import { callModel, CallFailed, type FailedAttempt, type ModelClient, type Reply } from "./retry.ts";
import type { Tool } from "./tools.ts";
import { brief, markFailed, noTrace, summarizeInput, type Scope } from "./tracing.ts";

export interface LoopResult {
  /** Only "finished" means the model ended its turn itself. Anything else is not an answer. */
  reason: StopReason;
  /** The same in words, for a person. */
  detail: string;
  /** True when the next batch would most likely fail the same way, such as a wrong key or an outage. */
  endsRun: boolean;
  /** True when the reply didn't fit, so a smaller batch would help. */
  cutOff: boolean;
  /** The text of the last reply. */
  text: string;
  /** The whole conversation, owned by this program: the API keeps nothing between calls. */
  messages: Anthropic.MessageParam[];
  turns: number;
  usd: number;
  ms: number;
  /** Every request id the service gave us, failed attempts included. */
  requestIds: string[];
  /** Attempts that got no answer, so usd may be too low. */
  costUnknown: number;
}

export interface LoopOptions {
  client: ModelClient;
  system: string;
  prompt: string;
  tools: Tool[];
  clock?: Clock;
  /** Where the spans go. */
  scope?: Scope;
  /** Called after each reply and each batch of tool results, to print or record them. */
  onReply?: (turn: number, reply: Reply, usd: number) => void;
  onResults?: (results: Anthropic.ToolResultBlockParam[]) => void;
  onFailedAttempt?: (attempt: FailedAttempt) => void;
}

export async function runLoop(options: LoopOptions): Promise<LoopResult> {
  const { client, system, prompt, tools, clock = systemClock, scope = noTrace, onReply, onResults, onFailedAttempt } = options;
  const budget = new RunBudget(config.batchLimits, clock);
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
  const requestIds: string[] = [];
  let text = "";
  let costUnknown = 0;
  let schemaRetried = false;

  const end = (reason: StopReason, detail: string, { endsRun = false, cutOff = false } = {}): LoopResult => ({
    ...{ reason, detail, endsRun, cutOff, text, messages, requestIds, costUnknown },
    ...{ turns: budget.turns, usd: budget.usd, ms: budget.elapsedMs() },
  });

  try {
    for (;;) {
      // 1. Call: send the whole conversation every time. callModel checks the budget first.
      const params = {
        model: config.model,
        max_tokens: config.maxTokens,
        // The API reads the tools before the system prompt, so this one mark caches both.
        system: [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } }],
        tools: tools.map((t) => t.definition),
        messages,
      };
      const reply = await callModel(client, params, budget, clock, scope, (attempt) => {
        if (attempt.requestId) requestIds.push(attempt.requestId);
        if (attempt.costUnknown) costUnknown++;
        onFailedAttempt?.(attempt);
      });
      if (reply._request_id) requestIds.push(reply._request_id);
      const usd = costOf(config.model, reply.usage);
      budget.record(usd);
      onReply?.(budget.turns, reply, usd);

      // The service couldn't make the reply fit a tool's schema. It was billed, but it is
      // never kept or run. The same question can work the second time.
      if (reply.stop_reason === "schema_enforcement_failed" && !schemaRetried) {
        schemaRetried = true;
        continue;
      }
      schemaRetried = false;

      // 2. Keep: the content goes back unchanged, tool_use and thinking blocks included.
      messages.push({ role: "assistant", content: reply.content });
      text = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

      // 3. Check: the stop reason decides, never the kind of content.
      switch (reply.stop_reason) {
        case "tool_use": {
          // 4. Run every tool asked for. 5. Return all the results in one user message.
          const results = reply.content.filter((block) => block.type === "tool_use").map((call) => runTool(tools, call, scope));
          messages.push({ role: "user", content: results });
          onResults?.(results);
          break;
        }
        case "pause_turn":
          break; // The reply is already in the array, so calling again lets the model carry on.
        case "end_turn":
          return end("finished", "the model ended its turn");
        case "refusal":
          return end("model_declined", `the model declined: ${text || (reply.stop_details?.explanation ?? "it gave no reason")}`);
        case "max_tokens":
        case "model_context_window_exceeded":
          return end("failed", `the reply was cut off (${reply.stop_reason})`, { cutOff: true });
        case "schema_enforcement_failed":
          return end("failed", "the reply didn't fit the tool's schema, twice in a row");
        default:
          return end("failed", `the reply can't be used: stop reason ${String(reply.stop_reason)}`);
      }
    }
  } catch (error) {
    if (error instanceof Stop) return end(error.reason, error.message, { endsRun: error instanceof CallFailed });
    // Our own bug, or a record that couldn't be saved. Carrying on could spend money nobody counts.
    return end("failed", error instanceof Error ? error.message : String(error), { endsRun: true });
  }
}

/** Exactly one result per call, matched by id. A failure goes back to the model as an error it can act on. */
function runTool(tools: Tool[], call: Anthropic.ToolUseBlock, { tracer, parent }: Scope): Anthropic.ToolResultBlockParam {
  const result = { type: "tool_result", tool_use_id: call.id } as const;
  // The model wrote the name, so it may be any text. Only something shaped like a name goes in the span.
  const name = /^[\w-]{1,64}$/.test(call.name) ? brief(call.name) : "not_a_tool_name";
  const attributes = {
    "gen_ai.operation.name": "execute_tool",
    "gen_ai.tool.name": name,
    "gen_ai.tool.type": "function",
    "gen_ai.tool.call.id": call.id,
    "stockroom.tool.input_summary": summarizeInput(call.input),
  };
  const span = tracer.startSpan(`execute_tool ${name}`, { kind: SpanKind.INTERNAL, attributes }, parent);
  try {
    const tool = tools.find((t) => t.definition.name === call.name);
    if (!tool) throw new Error(`There is no tool called ${name}.`);
    return { ...result, content: JSON.stringify(tool.run(call.input)) };
  } catch (error) {
    markFailed(span, "tool_error", error, 60); // short, because the message can repeat what the model sent
    return { ...result, is_error: true, content: error instanceof Error ? error.message : String(error) };
  } finally {
    span.end();
  }
}
