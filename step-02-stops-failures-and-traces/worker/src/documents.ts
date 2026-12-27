import { createHash } from "node:crypto";
import type { CompanyData, Invoice } from "./data.ts";

export type OpenDocument = CompanyData["openDocuments"][number];

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The name a document has everywhere: in the tools, the model's answer, the saved verdicts and the report. */
export function documentNumber(document: OpenDocument): string {
  const fields: [string, unknown][] = Object.entries(document);
  const own =
    fields.find(([key]) => key === "invoiceNumber") ??
    // A supplier's own form names its number as it likes, such as slipNumber or memoRef.
    fields.find(([key, value]) => /(number|no|ref)$/i.test(key) && typeof value === "string");
  return typeof own?.[1] === "string" ? own[1] : `document-${hash(document).slice(0, 8)}`;
}

/**
 * Finds every invoice that repeats an earlier one: same supplier, order, lines and total under
 * another number. Run it on the whole list before batching, or a repeat in another batch is missed.
 */
export function findRepeats(invoices: Invoice[]): Map<Invoice, string> {
  const firsts = new Map<string, string>();
  const repeats = new Map<Invoice, string>();
  for (const invoice of invoices.toSorted((a, b) => a.invoiceDate.localeCompare(b.invoiceDate))) {
    const lines = invoice.lines.map((l) => JSON.stringify([l.sku, l.quantity, l.unitPrice])).sort();
    const contents = JSON.stringify([invoice.supplierId, invoice.poNumber, invoice.currency, invoice.total, lines]);
    const first = firsts.get(contents);
    if (first === undefined) firsts.set(contents, invoice.invoiceNumber);
    else if (first !== invoice.invoiceNumber) repeats.set(invoice, first);
  }
  return repeats;
}

/** Changes when anything a verdict was based on changes, so a restart never reuses an outdated verdict. */
export function fingerprint(document: OpenDocument, data: CompanyData): string {
  const invoice = data.openInvoices.find((i) => i === document);
  return hash([
    document,
    data.purchaseOrders.filter((p) => p.poNumber === invoice?.poNumber),
    data.goodsReceipts.filter((r) => r.poNumber === invoice?.poNumber),
    invoice && data.repeats.get(invoice),
  ]);
}
