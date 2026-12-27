import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { config } from "../src/config.ts";
import { loadCompany } from "../src/data.ts";
import { runLoop, type ModelClient } from "../src/loop.ts";
import { createTools } from "../src/tools.ts";
import { triage } from "../src/triage.ts";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
const say = (text: string): Block => ({ type: "text", text });
const call = (id: string, name: string, input: unknown = {}): Block => ({ type: "tool_use", id, name, input });
const reply = (stop_reason: string, ...content: Block[]) =>
  ({ stop_reason, content, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_fake" }) as unknown as Anthropic.Message;

/** A model that gives scripted replies and records what it was sent. It never touches the network. */
function fakeClient(...replies: Anthropic.Message[]) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client: ModelClient = {
    messages: {
      create: async (params) => {
        requests.push(structuredClone(params));
        const next = replies[requests.length - 1];
        if (!next) throw new Error("The loop called the model after it should have stopped.");
        return next;
      },
    },
  };
  return { client, requests };
}

const tools = createTools(loadCompany("karachi-foods"));
const run = (client: ModelClient) => runLoop({ client, tools, system: "s", prompt: "p" });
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
  assert.equal(result.finished, true);
});

test("the loop stops on end_turn", async () => {
  const { client, requests } = fakeClient(reply("end_turn", say("all done")));
  const result = await run(client);
  assert.equal(requests.length, 1);
  assert.deepEqual([result.finished, result.text], [true, "all done"]);
});

test("pause_turn carries on; every other stop reason ends unfinished and runs no tools", async () => {
  const paused = fakeClient(reply("pause_turn", say("wait")), reply("end_turn", say("done")));
  assert.equal((await run(paused.client)).finished, true);
  assert.equal(paused.requests.length, 2);

  const others = ["max_tokens", "model_context_window_exceeded", "refusal", "stop_sequence", "schema_enforcement_failed", "something_new"];
  for (const reason of others) {
    const { client, requests } = fakeClient(reply(reason, say("half an ans"), call("id", "list_open_invoices")));
    const result = await run(client);
    assert.equal(result.finished, false, reason);
    assert.equal(requests.length, 1, reason);
    assert.equal(result.messages.length, 2, `${reason}: no tool results were added`);
  }
});

test("a model that never stops asking for tools hits the safety limit", async () => {
  const { client, requests } = fakeClient(
    ...Array.from({ length: config.maxTurns + 5 }, (_, i) => reply("tool_use", call(`id_${i}`, "list_open_invoices"))),
  );
  assert.equal((await run(client)).finished, false);
  assert.equal(requests.length, config.maxTurns);
});

for (const [company, other] of [["karachi-foods", "LT-"], ["lahore-traders", "KF-"]] as const) {
  test(`a ${company} triage never reads the other company's files`, async () => {
    const paths: string[] = [];
    const { client, requests } = fakeClient(
      reply(
        "tool_use",
        call("list", "list_open_invoices"),
        call("theirs", "get_purchase_order", { po_number: `${other}PO-101` }),
        call("path", "get_goods_receipt", { po_number: "../lahore-traders/goods-receipts" }),
      ),
      reply("end_turn", say("done")),
    );
    await triage(company, {
      client,
      print: () => {},
      readFile: (path) => {
        paths.push(path);
        return readFileSync(path, "utf8");
      },
    });

    assert.equal(paths.length, 3);
    assert.deepEqual([...new Set(paths.map((p) => basename(dirname(p))))], [company]);
    const [list, theirs, path] = resultsIn(requests[1]?.messages[2]);
    assert.ok(!String(list?.content).includes(other), "nothing from the other company was sent to the model");
    assert.deepEqual([theirs?.is_error, path?.is_error], [true, true]);
  });
}

test("no tool lets the model choose a company, and every tool is strict", () => {
  for (const { definition } of tools) {
    const schema = definition.input_schema;
    assert.equal(definition.strict, true);
    assert.equal(schema["additionalProperties"], false);
    assert.ok(Object.keys(schema.properties ?? {}).every((name) => name === "po_number"));
  }
});
