/**
 * The match rule from my design call (NOTES.md, Decisions, 2026-12-28), as the
 * worker's instructions. triage.ts puts it in the system prompt. To change the
 * rule, change the Decisions table first, then edit this file.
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
- an invoice that repeats an earlier one: same supplier, purchase order, lines and
  total under a different invoice number. Check the first one (the earliest invoice
  date) normally. Only the later one is "needs a person" for this reason.
- anything else you are not sure about

If a document has more than one problem, "needs a person" wins over "mismatch".
Check everything you can even after you find a problem, and give every reason you found.

Word the reasons like this, adding the sku when the invoice has several lines:
- unit price 0.4% above PO KF-PO-102 (Rs 2,456 more than agreed)
- quantity 10 above receipt KF-GRN-202 (50 billed, 40 received)
- quantity 10 above PO KF-PO-102 (50 billed, 40 ordered)
- repeats <first invoice number>
- credit on the supplier's own form, against <invoice number>
`.trim();
