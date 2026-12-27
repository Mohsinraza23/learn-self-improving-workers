import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCompany, type Company } from "../src/data.ts";
import { createTools } from "../src/tools.ts";

interface Compared {
  invoiceNumber: string;
  lines: Record<string, number | string>[];
}

/** Calls the real tools on the seed data and keeps only the lines with a difference. */
function differences(company: Company) {
  const data = loadCompany(company);
  const tools = new Map(createTools(data).map((t) => [t.definition.name, t]));
  const found: unknown[] = [];
  for (const { poNumber } of data.purchaseOrders) {
    const order = tools.get("get_purchase_order")?.run({ po_number: poNumber }) as { openInvoicesComparedWithThisOrder: Compared[] };
    const receipt = tools.get("get_goods_receipt")?.run({ po_number: poNumber }) as { openInvoicesComparedWithThisReceipt: Compared[] };
    for (const { invoiceNumber, lines } of order.openInvoicesComparedWithThisOrder)
      for (const l of lines)
        if (l["unitPriceDifference"] !== 0 || l["billedMoreThanOrderedBy"] !== 0)
          found.push([invoiceNumber, l["sku"], "price", l["unitPriceDifferencePercent"], l["rupeesMoreThanAgreed"]]);
    for (const { invoiceNumber, lines } of receipt.openInvoicesComparedWithThisReceipt)
      for (const l of lines)
        if (l["billedMinusReceived"] !== 0) found.push([invoiceNumber, l["sku"], "quantity", l["billedMinusReceived"]]);
  }
  return found;
}

test("the tools compute exactly the planted price and quantity differences", () => {
  assert.deepEqual(differences("karachi-foods"), [
    ["MEO/26/829", "OIL-SUN-16", "price", 5.06, 22_500],
    ["TPC-0371", "PUL-MAS-20", "quantity", 18],
  ]);
  assert.deepEqual(differences("lahore-traders"), [
    ["CSW-9046", "SOP-DET-12", "quantity", 12],
    ["SP-0761", "PLA-JAR-36", "price", 8.33, 13_500],
  ]);
});

test("billing exactly what was received is no difference, even when less than ordered", () => {
  const data = loadCompany("karachi-foods");
  const short = data.openInvoices.find((i) => i.invoiceNumber === "TPC-0371");
  assert.ok(short?.lines[0]);
  short.lines[0].quantity = 62; // 80 ordered, 62 received

  const tools = new Map(createTools(data).map((t) => [t.definition.name, t]));
  const order = tools.get("get_purchase_order")?.run({ po_number: short.poNumber }) as { openInvoicesComparedWithThisOrder: Compared[] };
  const receipt = tools.get("get_goods_receipt")?.run({ po_number: short.poNumber }) as { openInvoicesComparedWithThisReceipt: Compared[] };
  assert.equal(order.openInvoicesComparedWithThisOrder[0]?.lines[0]?.["billedMoreThanOrderedBy"], 0);
  assert.equal(receipt.openInvoicesComparedWithThisReceipt[0]?.lines[0]?.["billedMinusReceived"], 0);
});
