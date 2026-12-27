/**
 * The match rule from my step 1 design call, as the worker's instructions. triage.ts puts
 * it in the system prompt. Since my step 2 design call, code finds the repeated invoices.
 * To change the rule, change the Decisions table in NOTES.md first, then edit this file.
 */
export const MATCH_RULE = `
Give every open document exactly one mark: "match", "mismatch" or "needs a person".

The tools have already done the arithmetic. Decide from the differences they return.
Never calculate or adjust a number yourself.

match: the billed price equals the purchase order's price on every line, the billed
quantity equals the quantity received on every line, and nothing below applies.
Billing exactly what was received is fine, even if it is less than was ordered.

mismatch: any of these, however small. There is no tolerance. Never decide that a
difference is small enough to accept.
- a billed unit price differs from the purchase order's, up or down
- a billed quantity differs from the quantity received
- a billed quantity is more than the quantity ordered

needs a person: you can't judge the document for certain. Never guess. This covers:
- a document that isn't a normal invoice, such as a credit on the supplier's own form
- a missing purchase order or goods receipt
- an invoice with a repeatsInvoice field, because it repeats that earlier invoice. Code
  has already looked for repeats, so never look for them yourself. Still check its price
  and quantity, and give those reasons too.
- anything else you are not sure about

If a document has more than one problem, "needs a person" wins over "mismatch".
Check everything you can even after you find a problem, and give every reason you found.

Word the reasons like this, adding the sku when the invoice has several lines:
- unit price 0.4% above PO KF-PO-102 (Rs 2,456 more than agreed)
- quantity 10 above receipt KF-GRN-202 (50 billed, 40 received)
- quantity 10 above PO KF-PO-102 (50 billed, 40 ordered)
- repeats <the number in repeatsInvoice>
- credit on the supplier's own form, against <invoice number>
`.trim();
