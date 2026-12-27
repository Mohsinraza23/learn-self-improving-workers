import Anthropic from "@anthropic-ai/sdk";
import type { Clock } from "../src/budget.ts";
import type { ModelClient } from "../src/retry.ts";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
export const say = (text: string): Block => ({ type: "text", text });
export const call = (id: string, name: string, input: unknown = {}): Block => ({ type: "tool_use", id, name, input });

export const reply = (stop_reason: string, ...content: Block[]) =>
  ({ stop_reason, content, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_ok" }) as unknown as Anthropic.Message;

/** The same reply, but it used this many tokens. */
export const costing = (message: Anthropic.Message, input_tokens: number, output_tokens: number) =>
  ({ ...message, usage: { input_tokens, output_tokens } }) as Anthropic.Message;

/** The error the SDK throws for a status, built by the SDK itself. */
export function apiError(status: number, { headers = {}, code }: { headers?: Record<string, string>; code?: string } = {}) {
  const body = { type: "error", error: { type: "api_error", message: "from the test", ...(code && { details: { error_code: code } }) } };
  return Anthropic.APIError.generate(status, body, undefined, new Headers({ "request-id": `req_${status}`, ...headers }));
}

/** Time moves only when a test or a sleep moves it. */
export function fakeClock(date = "2026-12-28T10:00:00Z") {
  const sleeps: number[] = [];
  let now = 0;
  const clock: Clock = {
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    random: () => 0,
    date: () => new Date(Date.parse(date) + now),
  };
  return { clock, sleeps, advance: (ms: number) => void (now += ms) };
}

type Step = Anthropic.Message | Error | ((params: Anthropic.MessageCreateParamsNonStreaming) => Anthropic.Message);

/** A model that follows a script and records what it was sent. It never touches the network. */
export function fakeClient(...script: Step[]) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const timeouts: number[] = [];
  const client: ModelClient = {
    messages: {
      create: async (params, { timeout }) => {
        requests.push(structuredClone(params));
        timeouts.push(timeout);
        const next = script[requests.length - 1];
        if (!next) throw new Error("The model was called after the run should have stopped.");
        if (next instanceof Error) throw next;
        return typeof next === "function" ? next(params) : next;
      },
    },
  };
  return { client, requests, timeouts };
}
