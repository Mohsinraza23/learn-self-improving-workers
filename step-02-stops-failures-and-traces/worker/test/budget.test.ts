import assert from "node:assert/strict";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "../src/client.ts";
import { config } from "../src/config.ts";
import { loadCompany } from "../src/data.ts";
import { runLoop } from "../src/loop.ts";
import { costOf } from "../src/prices.ts";
import type { ModelClient } from "../src/retry.ts";
import { createTools } from "../src/tools.ts";
import { apiError, call, costing, fakeClient, fakeClock, reply, say } from "./fakes.ts";

const tools = createTools(loadCompany("karachi-foods"));
const run = (client: ModelClient, clock = fakeClock().clock) => runLoop({ client, clock, tools, system: "s", prompt: "p" });
const asks = () => reply("tool_use", call("id", "list_open_invoices"));
const done = () => reply("end_turn", say("done"));

const usage = (values: object) => ({ input_tokens: 0, output_tokens: 0, ...values }) as Anthropic.Usage;
const about = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual}, not ${expected}`);

test("the limits are the ones in my design call", () => {
  assert.deepEqual(config.batchLimits, { turns: 8, usd: 0.05, ms: 180_000 });
  assert.deepEqual(
    [config.batchSize, config.requestDeadlineMs, config.maxTokens, config.dailyCapUsd, config.retryWaitsMs],
    [25, 45_000, 4_000, 2, [2_000, 4_000, 8_000]],
  );
});

test("a cost follows the price list, with dearer rates only above 100,000 prompt tokens", () => {
  about(costOf("claude-haiku-5-5", usage({ input_tokens: 14_864, output_tokens: 1_152 })), 0.0020624); // turn 3 of my step 1 run
  about(costOf("claude-haiku-5-5", usage({ input_tokens: 100_000 })), 0.01);
  about(costOf("claude-haiku-5-5", usage({ input_tokens: 100_001 })), 0.0500005);
  about(costOf("claude-haiku-5-5", usage({ input_tokens: 1, cache_read_input_tokens: 100_000 })), 0.0050005);
  about(
    costOf(
      "claude-haiku-5-5",
      usage({ cache_creation_input_tokens: 3_000, cache_creation: { ephemeral_5m_input_tokens: 1_000, ephemeral_1h_input_tokens: 2_000 } }),
    ),
    0.000525,
  );
});

test("a cost that can't be worked out is an error, never zero", async () => {
  assert.throws(() => costOf("some-other-model", usage({})), /No price/);
  const { client, requests } = fakeClient({ ...asks(), usage: {} } as Anthropic.Message);
  const result = await run(client);
  assert.deepEqual([result.reason, result.endsRun, requests.length], ["failed", true, 1]);
});

test("finished: the model ends its turn", async () => {
  const { client, requests } = fakeClient(reply("end_turn", say("all done")));
  const result = await run(client);
  assert.deepEqual([result.reason, result.text, requests.length], ["finished", "all done", 1]);
});

test("turn_limit: a model that never stops asking gets 8 calls", async () => {
  const { client, requests } = fakeClient(...Array.from({ length: 12 }, asks));
  const result = await run(client);
  assert.deepEqual([result.reason, result.turns, requests.length], ["turn_limit", 8, 8]);
});

test("cost_cap: no call starts once the batch has spent $0.05", async () => {
  // 100,000 tokens in cost $0.01, so the fifth reply reaches the cap exactly.
  const { client, requests } = fakeClient(...Array.from({ length: 8 }, () => costing(asks(), 100_000, 0)));
  const result = await run(client);
  assert.deepEqual([result.reason, requests.length], ["cost_cap", 5]);
  about(result.usd, 0.05);
});

test("time_limit: no call starts after 180 s, and a late call gets only the time left", async () => {
  const { clock, advance } = fakeClock();
  const slow = (ms: number) => () => {
    advance(ms);
    return asks();
  };
  const { client, timeouts } = fakeClient(slow(40_000), slow(40_000), slow(40_000), slow(40_000), slow(20_000), asks());
  const result = await run(client, clock);
  assert.equal(result.reason, "time_limit");
  assert.deepEqual(timeouts, [45_000, 45_000, 45_000, 45_000, 20_000]);
});

test("model_declined: a refusal is shown and never sent again", async () => {
  const { client, requests } = fakeClient(reply("refusal", say("I can't help with that.")));
  const result = await run(client);
  assert.deepEqual([result.reason, result.endsRun, requests.length], ["model_declined", false, 1]);
  assert.match(result.detail, /I can't help with that/);
});

test("failed: our own mistakes and spend limits are never retried, and end the whole run", async () => {
  const errors = [
    ...[400, 401, 402, 403, 404, 413, 422].map((status) => apiError(status)),
    apiError(429, { code: "enforced_spend_limit_reached" }),
    apiError(500, { headers: { "x-should-retry": "false" } }),
  ];
  for (const error of errors) {
    const { clock, sleeps } = fakeClock();
    const { client, requests } = fakeClient(error, done());
    const result = await run(client, clock);
    assert.deepEqual([result.reason, result.endsRun, requests.length, sleeps], ["failed", true, 1, []], error.message);
    assert.deepEqual(result.requestIds, [`req_${error.status}`]);
  }
});

test("a retry succeeds on the third attempt, after 2 s and 4 s", async () => {
  const { clock, sleeps } = fakeClock();
  const { client, requests } = fakeClient(apiError(529), apiError(500), done());
  const result = await run(client, clock);
  assert.deepEqual([result.reason, result.turns, requests.length], ["finished", 1, 3]);
  assert.deepEqual(sleeps, [2_000, 4_000]);
  assert.deepEqual(result.requestIds, ["req_529", "req_500", "req_ok"], "failed attempts are recorded too");
});

test("every one of the service's errors is retried", async () => {
  const errors = [
    ...[408, 409, 429, 500, 502, 503, 504, 529].map((status) => apiError(status)),
    new Anthropic.APIConnectionError({ message: "dropped" }),
    new Anthropic.APIConnectionTimeoutError({ message: "too slow" }),
  ];
  for (const error of errors) {
    const result = await run(fakeClient(error, done()).client);
    assert.equal(result.reason, "finished", error.message);
    assert.equal(result.costUnknown, error.status === undefined ? 1 : 0, error.message);
  }
});

test("failed: after three retries of 2, 4 and 8 s it gives up and ends the run", async () => {
  const { clock, sleeps } = fakeClock();
  const { client, requests } = fakeClient(...Array.from({ length: 6 }, () => apiError(503)));
  const result = await run(client, clock);
  assert.deepEqual([result.reason, result.endsRun, requests.length, sleeps], ["failed", true, 4, [2_000, 4_000, 8_000]]);
});

test("jitter shortens a wait by at most a quarter", async () => {
  const { clock, sleeps } = fakeClock();
  await run(fakeClient(apiError(500), done()).client, { ...clock, random: () => 1 });
  assert.deepEqual(sleeps, [1_500]);
});

test("a wait follows retry-after, but never past the time limit", async () => {
  const short = fakeClock();
  await run(fakeClient(apiError(429, { headers: { "retry-after": "30" } }), done()).client, short.clock);
  assert.deepEqual(short.sleeps, [30_000]);

  const dated = fakeClock("2026-12-28T10:00:00Z");
  const header = { "retry-after": "Mon, 28 Dec 2026 10:00:10 GMT" };
  await run(fakeClient(apiError(429, { headers: header }), done()).client, dated.clock);
  assert.deepEqual(dated.sleeps, [10_000]);

  const long = fakeClock();
  const { client, requests } = fakeClient(apiError(429, { headers: { "retry-after": "180" } }), done());
  const result = await run(client, long.clock);
  assert.deepEqual([result.reason, result.endsRun, requests.length, long.sleeps], ["time_limit", true, 1, []]);
});

test("schema_enforcement_failed is asked again once, and the bad reply is billed but never kept or run", async () => {
  const bad = () => reply("schema_enforcement_failed", call("bad", "list_open_invoices"));
  const once = fakeClient(bad(), done());
  const recovered = await run(once.client);
  assert.deepEqual([recovered.reason, recovered.turns], ["finished", 2]);
  assert.deepEqual(once.requests[1]?.messages, once.requests[0]?.messages);

  const twice = fakeClient(bad(), bad(), done());
  const failed = await run(twice.client);
  assert.deepEqual([failed.reason, failed.endsRun, twice.requests.length], ["failed", false, 2]);
});

test("the real SDK client makes one request per attempt, so its retries never multiply ours", async () => {
  const statuses = [529, 529, 200];
  let sent = 0;
  const client = createClient("key-for-the-test").withOptions({
    fetch: async () => {
      const status = statuses[sent++] ?? 500;
      const body = status === 200 ? done() : { type: "error", error: { type: "overloaded_error", message: "busy" } };
      return Response.json(body, { status, headers: { "request-id": `req_real_${sent}` } });
    },
  });
  const { clock, sleeps } = fakeClock();
  const result = await run(client, clock);
  assert.deepEqual([result.reason, sent, sleeps], ["finished", 3, [2_000, 4_000]]);
  assert.deepEqual(result.requestIds, ["req_real_1", "req_real_2", "req_real_3"]);
});
