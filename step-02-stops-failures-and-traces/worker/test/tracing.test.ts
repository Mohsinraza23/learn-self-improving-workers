import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "../src/client.ts";
import type { Company } from "../src/data.ts";
import { runRecord } from "../src/run-record.ts";
import type { ModelClient } from "../src/retry.ts";
import { brief, summarizeInput } from "../src/tracing.ts";
import { triage } from "../src/triage.ts";
import { apiError, call, fakeClient, fakeClock, reply, say } from "./fakes.ts";

const folder = mkdtempSync(join(tmpdir(), "lsiw-step-02-traces-"));
after(() => rmSync(folder, { recursive: true }));

interface SavedSpan {
  name: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  attributes: { key: string; value: Record<string, unknown> }[];
  status: { code?: number }; // left out when it is 0, which means no error
}

/** Runs a triage and reads its trace back from the file. */
async function traced(client: ModelClient, company: Company = "karachi-foods") {
  const tracesFolder = mkdtempSync(join(folder, "run-"));
  const stateFolder = mkdtempSync(join(folder, "state-"));
  const lines: string[] = [];
  const report = await triage(company, { client, clock: fakeClock().clock, tracesFolder, stateFolder, print: (l) => lines.push(l) });
  const files = readdirSync(join(tracesFolder, company));
  assert.deepEqual([readdirSync(tracesFolder), files.length], [[company], 1], "one file, under the company's own name");
  const text = readFileSync(join(tracesFolder, company, files[0] ?? ""), "utf8");
  const spans: SavedSpan[] = JSON.parse(text).resourceSpans[0].scopeSpans[0].spans;
  const named = (start: string) => spans.filter((s) => s.name.startsWith(start));
  return { report, text, spans, named, printed: lines.join("\n") };
}
const read = (span: SavedSpan | undefined, key: string) => Object.values(span?.attributes.find((a) => a.key === key)?.value ?? {})[0];

const withUsage = (message: Anthropic.Message, usage: object) => ({ ...message, usage }) as Anthropic.Message;

test("a run is one trace: the run, its batch, then a span for every model call and tool call", async () => {
  const { client } = fakeClient(
    withUsage(
      reply("tool_use", call("t1", "get_purchase_order", { po_number: "KF-PO-101" }), call("t2", "get_goods_receipt", { po_number: "KF-PO-999" })),
      { input_tokens: 100, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 0, output_tokens: 50 },
    ),
    reply("end_turn", say("done")),
  );
  const { spans, named, report } = await traced(client);
  const [run] = named("invoke_agent ap-triage");
  const [batch] = named("triage batch");
  assert.equal(new Set(spans.map((s) => s.traceId)).size, 1);
  assert.equal(run?.parentSpanId, undefined);
  assert.equal(batch?.parentSpanId, run?.spanId);
  assert.ok([...named("chat "), ...named("execute_tool ")].every((s) => s.parentSpanId === batch?.spanId));
  assert.equal(spans.length, 6);

  const [first] = named("chat claude-haiku-5-5");
  assert.deepEqual(
    ["gen_ai.request.model", "gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens", "gen_ai.usage.cache_read.input_tokens", "stockroom.request_id"].map((k) => read(first, k)),
    ["claude-haiku-5-5", 1_100, 50, 1_000, "req_ok"],
  );
  assert.match(JSON.stringify(read(first, "gen_ai.response.finish_reasons")), /tool_use/);
  assert.ok(Math.abs(Number(read(first, "stockroom.cost_usd")) - 0.000045) < 1e-12);

  const [good, bad] = named("execute_tool ");
  assert.deepEqual([good?.name, read(good, "stockroom.tool.input_summary"), good?.status.code], ["execute_tool get_purchase_order", "po_number=KF-PO-101", undefined]);
  assert.deepEqual([bad?.status.code, read(bad, "error.type")], [2, "tool_error"]);
  assert.deepEqual([read(run, "stockroom.stop_reason"), read(run, "stockroom.company")], [report.reason, "karachi-foods"]);
});

test("every attempt gets its own span, failed ones with their error and request id", async () => {
  const { client } = fakeClient(apiError(529), new Anthropic.APIConnectionTimeoutError({ message: "slow" }), reply("end_turn", say("done")));
  const { named } = await traced(client);
  assert.deepEqual(
    named("chat ").map((s) => [read(s, "stockroom.retry"), read(s, "error.type"), read(s, "stockroom.request_id"), s.status.code]),
    [[0, "529", "req_529", 2], [1, "timeout", undefined, 2], [2, undefined, "req_ok", undefined]],
  );
});

test("no span holds a key, a prompt, an answer or a whole invoice", async () => {
  const key = ["sk", "ant", "test", "0123456789"].join("-"); // built here, so no key-shaped text is in the file
  const document = JSON.stringify({ invoiceNumber: "IRM-4401", lines: Array(40).fill("Basmati rice 25 kg") });
  const { client } = fakeClient(
    reply(
      "tool_use",
      say("SECRET-ANSWER"),
      call("list", "list_open_invoices"),
      call("text", "get_purchase_order", { po_number: document }),
      call("object", "get_purchase_order", { invoice: JSON.parse(document) }),
      call("name", document),
    ),
    new Anthropic.APIConnectionError({ message: `can't connect with ${key}` }),
    reply("end_turn", say("SECRET-ANSWER")),
  );
  const { text } = await traced(client);
  for (const leaked of [key, "SECRET-ANSWER", "Never calculate", "Triage all", "Basmati rice 25 kg", "unitPrice"]) {
    assert.ok(!text.includes(leaked), `${leaked} is in the trace`);
  }
  assert.match(text, /key removed/);
});

test("a summary is short, whatever the input", () => {
  assert.equal(summarizeInput({}), "none");
  assert.equal(summarizeInput({ po_number: "KF-PO-101", lines: [1, 2], deep: { a: 1 } }), "po_number=KF-PO-101, lines=[…], deep=[…]");
  const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`field_${i}`, "x".repeat(500)]));
  assert.ok(summarizeInput(many).length <= 160);
  assert.equal(brief("a\n b"), "a b");
});

test("the trace is saved when the run throws, and a trace that can't be saved doesn't lose the report", async () => {
  const tracesFolder = mkdtempSync(join(folder, "throws-"));
  const { client } = fakeClient();
  await assert.rejects(triage("karachi-foods", { client, tracesFolder, stateFolder: folder, batchSize: 99, print: () => {} }));
  assert.equal(readdirSync(join(tracesFolder, "karachi-foods")).length, 1);

  const outside = { client, tracesFolder, stateFolder: folder, resume: "../lahore-traders/x", print: () => {} };
  await assert.rejects(triage("karachi-foods", outside), /isn't a run id/);
  assert.deepEqual(readdirSync(tracesFolder), ["karachi-foods"], "nothing is written for another company");

  const blocked = join(folder, "a-file");
  writeFileSync(blocked, "");
  const lines: string[] = [];
  const report = await triage("karachi-foods", {
    client: fakeClient(reply("end_turn", say("IRM-4401: match"))).client,
    tracesFolder: blocked,
    stateFolder: mkdtempSync(join(folder, "state-")),
    print: (line) => lines.push(line),
  });
  assert.equal(report.verdicts.size, 1);
  assert.match(lines.join("\n"), /trace could not be saved/);
});

test("the SDK adds no spans of its own", () => {
  assert.equal(createClient("key-for-the-test").openTelemetry.traces.enabled, false);
});

test("the tools and the system prompt are marked for caching, the same in every request", async () => {
  const { client, requests } = fakeClient(reply("tool_use", call("list", "list_open_invoices")), reply("end_turn", say("done")));
  await traced(client);
  const [first, second] = requests;
  const system = first?.system as Anthropic.TextBlockParam[];
  assert.deepEqual([system.length, system[0]?.cache_control], [1, { type: "ephemeral" }]);
  assert.deepEqual([second?.system, second?.tools], [first?.system, first?.tools], "one changed letter would miss the cache");
});

test("the run record is filled in from the run's own numbers", async () => {
  const { client } = fakeClient(
    withUsage(reply("tool_use", call("list", "list_open_invoices")), { input_tokens: 0, cache_read_input_tokens: 1_000_000 / 100, output_tokens: 0 }),
    withUsage(reply("end_turn", say("IRM-4401: match")), { input_tokens: 1_000, output_tokens: 100 }),
  );
  const { report, printed } = await traced(client);
  const record = runRecord("karachi-foods", report, { command: "npm run triage", started: "now", printed });
  for (const expected of [
    /\| Tools called \| list_open_invoices x1 \|/,
    /\| Stop reason \| finished \(every batch finished\) \|/,
    /\| Prompt tokens \| 11000, of which 10000 read from the cache and 0 written to it \|/,
    /\| Cost \| \$0\.00025,/, // 10,000 x $0.01 + 1,000 x $0.10 + 100 x $0.50, per million
    /\| Cost without caching \| \$0\.00115,/, // 11,000 x $0.10 + 100 x $0.50, per million
    /\| Request ids \| `req_ok` `req_ok` \|/,
  ]) assert.match(record, expected);
});
