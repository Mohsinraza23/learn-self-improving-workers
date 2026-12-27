import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { CompanyData, Invoice } from "./data.ts";
import { documentNumber } from "./documents.ts";

export interface Tool {
  definition: Anthropic.Tool;
  run(input: unknown): unknown;
}

/** One Zod schema gives the type, the check in code and the strict JSON Schema the model sees. */
function tool<T>(name: string, description: string, input: z.ZodType<T>, run: (input: T) => unknown): Tool {
  const { $schema: _, ...schema } = z.toJSONSchema(input);
  return {
    definition: { name, description, strict: true, input_schema: schema as Anthropic.Tool.InputSchema },
    run: (raw) => run(input.parse(raw)),
  };
}

const noInput = z.strictObject({});
const byPoNumber = z.strictObject({
  po_number: z.string().describe("The purchase order number exactly as printed on the invoice, for example XX-PO-123"),
});

const percent = (part: number, whole: number) => Math.round((part / whole) * 10_000) / 100;

/**
 * The worker's three read-only tools, bound to one batch of one company's data. No tool takes
 * a company, so the model has no way to ask for another one's. All sums are done here.
 */
export function createTools(data: CompanyData): Tool[] {
  const invoicesFor = (poNumber: string) => data.openInvoices.filter((i) => i.poNumber === poNumber);

  const priceLines = (invoice: Invoice, agreed: Map<string, { unitPrice: number; quantity: number }>) =>
    invoice.lines.map((l) => {
      const po = agreed.get(l.sku);
      if (!po) return { sku: l.sku, problem: "this item is not on the purchase order" };
      const difference = l.unitPrice - po.unitPrice;
      return {
        sku: l.sku,
        billedUnitPrice: l.unitPrice,
        poUnitPrice: po.unitPrice,
        unitPriceDifference: difference,
        unitPriceDifferencePercent: percent(difference, po.unitPrice),
        rupeesMoreThanAgreed: difference * l.quantity,
        billedQuantity: l.quantity,
        orderedQuantity: po.quantity,
        billedMoreThanOrderedBy: Math.max(0, l.quantity - po.quantity),
      };
    });

  return [
    tool(
      "list_open_invoices",
      "Lists the open supplier documents to check, with line totals. Call it first, once. " +
        "Most are invoices with a poNumber to look up. A supplier may also send its own form, such as a credit, " +
        "which has no invoiceNumber or poNumber and is returned as received. repeatsInvoice appears only on an " +
        "invoice that repeats an earlier one, already checked against all of the company's open invoices.",
      noInput,
      () =>
        data.openDocuments.map((d) => {
          const invoice = data.openInvoices.find((i) => i === d);
          if (!invoice) return { documentNumber: documentNumber(d), document: d };
          const repeatsInvoice = data.repeats.get(invoice);
          const lines = invoice.lines.map((l) => ({ ...l, lineTotal: l.quantity * l.unitPrice }));
          return {
            documentNumber: documentNumber(d),
            ...invoice,
            lines,
            sumOfLineTotals: lines.reduce((sum, l) => sum + l.lineTotal, 0),
            ...(repeatsInvoice !== undefined && { repeatsInvoice }),
          };
        }),
    ),
    tool(
      "get_purchase_order",
      "Gets one purchase order: the items, quantities and prices agreed with the supplier. Also returns, for each " +
        "open invoice on that order, the price difference per line, already calculated (0 means equal, a minus " +
        "means billed below the agreed price). Use it to check prices. It doesn't say what arrived; use " +
        "get_goods_receipt for that.",
      byPoNumber,
      ({ po_number }) => {
        const po = data.purchaseOrders.find((p) => p.poNumber === po_number);
        if (!po) throw new Error(`No purchase order ${po_number}. Check the poNumber on the invoice.`);
        const agreed = new Map(po.lines.map((l) => [l.sku, l]));
        return {
          ...po,
          lines: po.lines.map((l) => ({ ...l, lineTotal: l.quantity * l.unitPrice })),
          openInvoicesComparedWithThisOrder: invoicesFor(po_number).map((i) => ({
            invoiceNumber: i.invoiceNumber,
            supplierIsTheSame: i.supplierId === po.supplierId,
            lines: priceLines(i, agreed),
          })),
        };
      },
    ),
    tool(
      "get_goods_receipt",
      "Gets the goods receipt for one purchase order: the quantities that actually arrived. Also returns, for each " +
        "open invoice on that order, billed minus received per line, already calculated (0 means equal, above 0 " +
        "means billed for more than arrived). Use it to check quantities. It has no prices; use " +
        "get_purchase_order for those.",
      byPoNumber,
      ({ po_number }) => {
        const receipt = data.goodsReceipts.find((r) => r.poNumber === po_number);
        if (!receipt) throw new Error(`No goods receipt for ${po_number}. Check the poNumber on the invoice.`);
        return {
          ...receipt,
          openInvoicesComparedWithThisReceipt: invoicesFor(po_number).map((i) => {
            const skus = new Set([...i.lines, ...receipt.lines].map((l) => l.sku));
            return {
              invoiceNumber: i.invoiceNumber,
              lines: [...skus].map((sku) => {
                const billed = i.lines.find((l) => l.sku === sku)?.quantity ?? 0;
                const received = receipt.lines.find((l) => l.sku === sku)?.quantityReceived ?? 0;
                return { sku, billedQuantity: billed, receivedQuantity: received, billedMinusReceived: billed - received };
              }),
            };
          }),
        };
      },
    ),
  ];
}
