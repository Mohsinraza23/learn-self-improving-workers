import type Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.ts";
import type { Tool } from "./tools.ts";

type Reply = Anthropic.Message & { _request_id?: string | null };

/** The one part of the SDK client the loop needs, so a test can pass a fake. */
export interface ModelClient {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): PromiseLike<Reply> };
}

export interface LoopResult {
  /** True only when the model ended its turn itself. Anything else is not an answer. */
  finished: boolean;
  /** Why the loop stopped. */
  reason: string;
  /** The text of the last reply. */
  text: string;
  /** The whole conversation, owned by this program: the API keeps nothing between calls. */
  messages: Anthropic.MessageParam[];
}

export interface LoopOptions {
  client: ModelClient;
  system: string;
  prompt: string;
  tools: Tool[];
  /** Called after each reply and each batch of tool results, to print or record them. */
  onReply?: (turn: number, reply: Reply) => void;
  onResults?: (results: Anthropic.ToolResultBlockParam[]) => void;
}

export async function runLoop({ client, system, prompt, tools, onReply, onResults }: LoopOptions): Promise<LoopResult> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
  let text = "";
  const stop = (finished: boolean, reason: string): LoopResult => ({ finished, reason, text, messages });

  for (let turn = 1; turn <= config.maxTurns; turn++) {
    // 1. Call: send the whole conversation every time.
    const reply = await client.messages.create({
      model: config.model,
      max_tokens: config.maxTokens,
      system,
      tools: tools.map((t) => t.definition),
      messages,
    });

    // 2. Keep: the content goes back unchanged, tool_use and thinking blocks included.
    messages.push({ role: "assistant", content: reply.content });
    text = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    onReply?.(turn, reply);

    // 3. Check: the stop reason decides, never the kind of content.
    switch (reply.stop_reason) {
      case "tool_use": {
        // 4. Run every tool asked for. 5. Return all the results in one user message.
        const results = reply.content.filter((block) => block.type === "tool_use").map((call) => runTool(tools, call));
        messages.push({ role: "user", content: results });
        onResults?.(results);
        break;
      }
      case "pause_turn":
        break; // The reply is already in the array, so calling again lets the model carry on.
      case "end_turn":
        return stop(true, "end_turn");
      case "max_tokens":
      case "model_context_window_exceeded":
        return stop(false, `${reply.stop_reason}: the reply was cut off`);
      case "refusal":
        return stop(false, "refusal: the model declined, so a person should look. Don't retry it unchanged");
      case "stop_sequence":
      case "schema_enforcement_failed":
        return stop(false, `${reply.stop_reason}: this reply can't be used`);
      default:
        return stop(false, `unknown stop reason: ${String(reply.stop_reason)}`);
    }
  }
  return stop(false, `the safety limit of ${config.maxTurns} turns was reached`);
}

/** Exactly one result per call, matched by id. A failure goes back to the model as an error it can act on. */
function runTool(tools: Tool[], call: Anthropic.ToolUseBlock): Anthropic.ToolResultBlockParam {
  const result = { type: "tool_result", tool_use_id: call.id } as const;
  try {
    const tool = tools.find((t) => t.definition.name === call.name);
    if (!tool) throw new Error(`There is no tool called ${call.name}.`);
    return { ...result, content: JSON.stringify(tool.run(call.input)) };
  } catch (error) {
    return { ...result, is_error: true, content: error instanceof Error ? error.message : String(error) };
  }
}
