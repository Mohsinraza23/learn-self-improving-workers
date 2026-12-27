import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { findRepeats } from "./documents.ts";

// A fixed list, so a company name can never become a path to other files.
export const COMPANIES = ["karachi-foods", "lahore-traders"] as const;
export type Company = (typeof COMPANIES)[number];

const line = z.object({
  sku: z.string(),
  description: z.string(),
  quantity: z.number(),
  unit: z.string(),
  unitPrice: z.number(),
});
const purchaseOrder = z.object({
  poNumber: z.string(),
  supplierId: z.string(),
  orderDate: z.string(),
  currency: z.string(),
  lines: z.array(line),
  total: z.number(),
});
const goodsReceipt = z.object({
  receiptNumber: z.string(),
  poNumber: z.string(),
  receivedDate: z.string(),
  lines: z.array(z.object({ sku: z.string(), quantityReceived: z.number(), unit: z.string() })),
});
const invoice = z.object({
  invoiceNumber: z.string(),
  supplierId: z.string(),
  poNumber: z.string(),
  invoiceDate: z.string(),
  status: z.string(),
  currency: z.string(),
  lines: z.array(line),
  total: z.number(),
});
// Some suppliers send their own form, so anything else with a status is kept as it came.
const otherDocument = z.looseObject({ status: z.string() });

export type Invoice = z.infer<typeof invoice>;
export type ReadFile = (path: string) => string;

const DATA = new URL("../data/", import.meta.url);

/** Reads one company's folder and nothing else. */
export function loadCompany(company: Company, readFile: ReadFile = (path) => readFileSync(path, "utf8")) {
  const read = <T>(file: string, schema: z.ZodType<T>): T[] =>
    z.array(schema).parse(JSON.parse(readFile(fileURLToPath(new URL(`${company}/${file}.json`, DATA)))));

  const documents = read("invoices", z.union([invoice, otherDocument])).filter((d) => d.status === "open");
  const invoices = documents.filter((d): d is Invoice => invoice.safeParse(d).success);
  return {
    openDocuments: documents,
    openInvoices: invoices,
    /** Found across the whole list, so a batch still knows about a first invoice that is in another one. */
    repeats: findRepeats(invoices),
    purchaseOrders: read("purchase-orders", purchaseOrder),
    goodsReceipts: read("goods-receipts", goodsReceipt),
  };
}
export type CompanyData = ReturnType<typeof loadCompany>;
