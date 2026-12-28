import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { config } from "../src/config.ts";
import type { Company, ReadFile } from "../src/data.ts";
import { CompanyStore } from "../src/store.ts";
import { triage, type TriageOptions } from "../src/triage.ts";
import { parseVerdicts } from "../src/verdicts.ts";
import { apiError, call, costing, fakeClient, fakeClock, reply, say } from "./fakes.ts";

const folder = mkdtempSync(join(tmpdir(), "lsiw-step-02-"));
after(() => rmSync(folder, { recursive: true }));
const newState = () => mkdtempSync(join(folder, "state-"));

/** Karachi Foods' files with a made-up list of invoices in place of its own. */
const withInvoices = (invoices: object[]): ReadFile => (path) =>
  basename(path) === "invoices.json" ? JSON.stringify(invoices) : readFileSync(path, "utf8");
const invoice = (n: number, changes: object = {}) => ({
  invoiceNumber: `INV-${n}`,
  supplierId: "KF-S1",
  poNumber: "KF-PO-101",
  invoiceDate: "2026-11-08",
  status: "open",
  currency: "PKR",
  lines: [{ sku: "RICE-BAS-25", description: "Rice", quantity: n, unit: "bag", unitPrice: 8200 }],
  total: n * 8200,
  ...changes,
});
const invoices = (count: number) => Array.from({ length: count }, (_, i) => invoice(i + 1));

const list = () => reply("tool_use", call("list", "list_open_invoices"));
/** Calls every document it was given a match, whatever is in it. */
const matchAll = (params: Anthropic.MessageCreateParamsNonStreaming) =>
  reply("end_turn", say(listed(params).map((d) => `${d.documentNumber}: match`).join("\n")));
function listed(params: Anthropic.MessageCreateParamsNonStreaming): { documentNumber: string; repeatsInvoice?: string }[] {
  const results = params.messages[2]?.content as Anthropic.ToolResultBlockParam[];
  return JSON.parse(String(results[0]?.content));
}

async function run(options: Partial<TriageOptions> & Pick<TriageOptions, "client">, company: Company = "karachi-foods") {
  const lines: string[] = [];
  const report = await triage(company, {
    clock: fakeClock().clock,
    stateFolder: newState(),
    tracesFolder: join(folder, "traces"),
    print: (line) => lines.push(line),
    ...options,
  });
  return { ...report, output: lines.join("\n") };
}

test("a month-end runs in batches of 25, each with its own budget", async () => {
  const big = costing(list(), 90_000, 0); // $0.009 a batch, so seven batches together pass one batch's cap
  const { client, requests } = fakeClient(...Array.from({ length: 7 }, () => [big, matchAll]).flat());
  const report = await run({ client, readFile: withInvoices(invoices(160)) });
  assert.deepEqual([report.reason, report.verdicts.size, report.unchecked.size], ["finished", 160, 0]);
  const sizes = requests.filter((_, i) => i % 2 === 1).map((r) => listed(r).length);
  assert.deepEqual(sizes, [25, 25, 25, 25, 25, 25, 10]);
});

test("a batch that hits a limit hands back only its own 25 as not checked, never as a match", async () => {
  const { client } = fakeClient(list(), matchAll, costing(list(), 200_000, 0), list(), matchAll);
  const report = await run({ client, readFile: withInvoices(invoices(60)) });
  assert.equal(report.reason, "cost_cap");
  assert.deepEqual([...report.unchecked.keys()], invoices(60).slice(25, 50).map((i) => i.invoiceNumber));
  assert.equal(report.verdicts.size, 35);
  assert.match(report.output, /^INV-26: not checked, needs a person \(its batch stopped: cost_cap\)$/m);
  assert.doesNotMatch(report.output, /^INV-26: match/m);
  assert.match(report.output, /ended: cost_cap \(the batch cap of \$0\.05 was reached\)/);
});

test("an error that can't be retried ends the run, and batches not started are not checked", async () => {
  const { client, requests } = fakeClient(list(), matchAll, apiError(401));
  const report = await run({ client, readFile: withInvoices(invoices(75)) });
  assert.deepEqual([report.reason, report.verdicts.size, report.unchecked.size, requests.length], ["failed", 25, 50, 3]);
  assert.match(report.unchecked.get("INV-75") ?? "", /wasn't started/);
  assert.deepEqual(report.requestIds, ["req_ok", "req_ok", "req_401"]);
});

test("a reply that is cut off fails its batch, and the report says to use a smaller one", async () => {
  const { client } = fakeClient(list(), reply("max_tokens", say("INV-1: match\nINV-2: mat")));
  const report = await run({ client, readFile: withInvoices(invoices(3)) });
  assert.deepEqual([report.reason, report.verdicts.size, report.unchecked.size], ["failed", 0, 3]);
  assert.match(report.output, /use a smaller batch: add --batch-size 12/);
});

test("a restart checks only the unchecked invoices, and any whose papers changed", async () => {
  const stateFolder = newState();
  const first = await run({
    client: fakeClient(list(), matchAll, reply("refusal")).client,
    readFile: withInvoices(invoices(30)),
    stateFolder,
  });
  assert.deepEqual([first.reason, first.verdicts.size], ["model_declined", 25]);

  const changed = invoices(30);
  changed[2] = invoice(3, { total: 1 });
  const { client, requests } = fakeClient(list(), matchAll);
  const second = await run({ client, readFile: withInvoices(changed), stateFolder, resume: first.runId });
  assert.deepEqual(
    listed(requests[1] as Anthropic.MessageCreateParamsNonStreaming).map((d) => d.documentNumber),
    ["INV-3", "INV-26", "INV-27", "INV-28", "INV-29", "INV-30"],
  );
  assert.deepEqual([second.reason, second.verdicts.size, second.unchecked.size], ["finished", 30, 0]);
});

test("a run can only be restarted by its own company", async () => {
  const stateFolder = newState();
  const { runId } = await run({ client: fakeClient(list(), matchAll).client, stateFolder });
  const nobody = fakeClient().client;
  await assert.rejects(run({ client: nobody, stateFolder, resume: runId }, "lahore-traders"), /no saved run/);
  await assert.rejects(run({ client: nobody, stateFolder, resume: `../../karachi-foods/runs/${runId}` }, "lahore-traders"), /isn't a run id/);
});

test("the daily cap is per company, lasts between runs, and ends at midnight in Karachi", async () => {
  const stateFolder = newState();
  const { clock } = fakeClock("2026-12-28T18:59:00Z"); // 23:59 in Karachi
  new CompanyStore("karachi-foods", clock, stateFolder).recordSpending("earlier", null, 1.995);

  // The first batch may start below the cap, and takes the day past it. The second may not start.
  const { client, requests } = fakeClient(costing(list(), 100_000, 0), matchAll);
  const report = await run({ client, clock, stateFolder, readFile: withInvoices(invoices(50)) });
  assert.deepEqual([report.reason, report.verdicts.size, report.unchecked.size, requests.length], ["cost_cap", 25, 25, 2]);
  assert.match(report.detail, /daily cap of \$2\.00/);

  const none = fakeClient();
  assert.equal((await run({ client: none.client, clock, stateFolder })).reason, "cost_cap");
  assert.equal(none.requests.length, 0);

  const other = await run({ client: fakeClient(list(), matchAll).client, clock, stateFolder }, "lahore-traders");
  assert.equal(other.reason, "finished");
  const nextDay = fakeClock("2026-12-28T19:00:00Z").clock;
  assert.equal((await run({ client: fakeClient(list(), matchAll).client, clock: nextDay, stateFolder })).reason, "finished");
});

test("code catches a repeat whose first invoice is in another batch, even if the model says match", async () => {
  const many = invoices(30);
  many[29] = invoice(1, { invoiceNumber: "INV-AGAIN", invoiceDate: "2026-12-01" });
  const { client, requests } = fakeClient(list(), matchAll, list(), matchAll);
  const report = await run({ client, readFile: withInvoices(many) });
  assert.deepEqual(report.verdicts.get("INV-AGAIN"), { document: "INV-AGAIN", mark: "needs a person", reasons: ["repeats INV-1"] });
  assert.equal(report.verdicts.get("INV-1")?.mark, "match");
  assert.equal(listed(requests[3] as Anthropic.MessageCreateParamsNonStreaming).at(-1)?.repeatsInvoice, "INV-1");
});

test("two open documents with one number go to a person, not to the model", async () => {
  const twins = [invoice(1), invoice(2), invoice(3, { invoiceNumber: "INV-2" })];
  const { client, requests } = fakeClient(list(), matchAll);
  const report = await run({ client, readFile: withInvoices(twins) });
  assert.deepEqual([[...report.verdicts.keys()], [...report.unchecked.keys()]], [["INV-1"], ["INV-2"]]);
  assert.equal(listed(requests[1] as Anthropic.MessageCreateParamsNonStreaming).length, 1);
});

test("only a clear entry becomes a verdict", () => {
  const text = [
    "Here are the results:",
    "A-1: match",
    "A-10: mismatch: price 5% above PO",
    "  - quantity 3 above receipt",
    "A-2: match, probably",
    "  - this reason belongs to no verdict",
    "A-3: match",
    "A-3: mismatch: price",
    "A-4: mismatch",
    "A-5: needs a person: credit",
    "A-6: match: but the price is off",
    "Z-9: match",
  ].join("\n");
  const documents = ["A-1", "A-10", "A-2", "A-3", "A-4", "A-5", "A-6", "A-7"];
  assert.deepEqual(parseVerdicts(text, documents, new Map()), [
    { document: "A-1", mark: "match", reasons: [] },
    { document: "A-10", mark: "mismatch", reasons: ["price 5% above PO", "quantity 3 above receipt"] },
    { document: "A-5", mark: "needs a person", reasons: ["credit"] },
  ]);
});

test("the seed data gives every document a number, and code finds each planted repeat", async () => {
  for (const [company, numbers] of [["karachi-foods", ["CP-ADJ-19", "SST-1231"]], ["lahore-traders", ["GS/RET/08"]]] as const) {
    const { client, requests } = fakeClient(list(), matchAll);
    const report = await run({ client }, company);
    assert.equal(report.unchecked.size, 0);
    for (const number of numbers) assert.ok(report.verdicts.has(number), number);
    const repeats = listed(requests[1] as Anthropic.MessageCreateParamsNonStreaming).filter((d) => d.repeatsInvoice);
    assert.ok(repeats.length >= 1, `${company} has a planted repeat`);
  }
});

for (const [company, other] of [["karachi-foods", "LT-"], ["lahore-traders", "KF-"]] as const) {
  test(`a ${company} triage never reads the other company's files`, async () => {
    const paths: string[] = [];
    const stateFolder = newState();
    const { client, requests } = fakeClient(
      reply(
        "tool_use",
        call("list", "list_open_invoices"),
        call("theirs", "get_purchase_order", { po_number: `${other}PO-101` }),
        call("path", "get_goods_receipt", { po_number: "../lahore-traders/goods-receipts" }),
      ),
      reply("end_turn", say("done")),
    );
    await run(
      {
        client,
        stateFolder,
        readFile: (path) => {
          paths.push(path);
          return readFileSync(path, "utf8");
        },
      },
      company,
    );

    assert.equal(paths.length, 3);
    assert.deepEqual([...new Set(paths.map((p) => basename(dirname(p))))], [company]);
    assert.deepEqual(readdirSync(stateFolder), [company], "its state is saved only under its own name");
    const [mine, theirs, path] = requests[1]?.messages[2]?.content as Anthropic.ToolResultBlockParam[];
    assert.ok(!String(mine?.content).includes(other), "nothing from the other company was sent to the model");
    assert.deepEqual([theirs?.is_error, path?.is_error], [true, true]);
  });
}

test("a batch never holds more than the design call allows", async () => {
  for (const batchSize of [0, 26, 1.5, Number.NaN]) {
    await assert.rejects(run({ client: fakeClient().client, batchSize }), new RegExp(`1 to ${config.batchSize}`));
  }
});
