import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { loadCompany } from "../src/data.ts";
import { runLoop } from "../src/loop.ts";
import type { ModelClient } from "../src/retry.ts";
import { createTools } from "../src/tools.ts";
import { call, fakeClient, fakeClock, reply, say } from "./fakes.ts";

const tools = createTools(loadCompany("karachi-foods"));
const run = (client: ModelClient) => runLoop({ client, clock: fakeClock().clock, tools, system: "s", prompt: "p" });
const resultsIn = (message: Anthropic.MessageParam | undefined) => {
  assert.equal(message?.role, "user");
  return message.content as Anthropic.ToolResultBlockParam[];
};

test("every tool_use gets exactly one tool_result, matched by id, in one user message", async () => {
  const first = reply(
    "tool_use",
    say("Let me look these up."),
    call("id_receipt", "get_goods_receipt", { po_number: "KF-PO-109" }),
    call("id_order", "get_purchase_order", { po_number: "KF-PO-106" }),
  );
  const { client, requests } = fakeClient(first, reply("end_turn", say("done")));
  await run(client);

  const sent = requests[1]?.messages ?? [];
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1], { role: "assistant", content: first.content }, "the model's content goes back unchanged");
  const results = resultsIn(sent[2]);
  assert.deepEqual(results.map((r) => [r.type, r.tool_use_id]), [["tool_result", "id_receipt"], ["tool_result", "id_order"]]);
  assert.match(String(results[0]?.content), /KF-GRN-209/);
  assert.match(String(results[1]?.content), /"poNumber":"KF-PO-106"/);
});

test("a failing tool comes back as is_error, and the loop carries on", async () => {
  const { client, requests } = fakeClient(
    reply(
      "tool_use",
      call("missing", "get_purchase_order", { po_number: "KF-PO-999" }),
      call("bad_input", "get_goods_receipt", { po: 1 }),
      call("no_such_tool", "pay_invoice"),
      call("good", "list_open_invoices"),
    ),
    reply("end_turn", say("done")),
  );
  const result = await run(client);

  const results = resultsIn(requests[1]?.messages[2]);
  assert.deepEqual(
    results.map((r) => [r.tool_use_id, r.is_error ?? false]),
    [["missing", true], ["bad_input", true], ["no_such_tool", true], ["good", false]],
  );
  assert.match(String(results[0]?.content), /No purchase order KF-PO-999/);
  assert.equal(result.reason, "finished");
});

test("pause_turn carries on; every other unusable reply ends the batch and runs no tools", async () => {
  const paused = fakeClient(reply("pause_turn", say("wait")), reply("end_turn", say("done")));
  assert.equal((await run(paused.client)).reason, "finished");
  assert.equal(paused.requests.length, 2);

  const others = [
    ["max_tokens", "failed", true],
    ["model_context_window_exceeded", "failed", true],
    ["refusal", "model_declined", false],
    ["stop_sequence", "failed", false],
    ["something_new", "failed", false],
  ] as const;
  for (const [stopReason, reason, cutOff] of others) {
    const { client, requests } = fakeClient(reply(stopReason, say("half an ans"), call("id", "list_open_invoices")));
    const result = await run(client);
    assert.deepEqual([result.reason, result.cutOff, result.endsRun], [reason, cutOff, false], stopReason);
    assert.equal(requests.length, 1, stopReason);
    assert.equal(result.messages.length, 2, `${stopReason}: no tool results were added`);
  }
});

test("no tool lets the model choose a company, and every tool is strict", () => {
  for (const { definition } of tools) {
    const schema = definition.input_schema;
    assert.equal(definition.strict, true);
    assert.equal(schema["additionalProperties"], false);
    assert.ok(Object.keys(schema.properties ?? {}).every((name) => name === "po_number"));
  }
});
