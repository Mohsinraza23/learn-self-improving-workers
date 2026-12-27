/**
 * The match rule from my design call (NOTES.md, Decisions, 2026-12-28), as the
 * worker's instructions. The loop puts it in the system prompt. To change the
 * rule, add a new row to the Decisions table first, then edit this file.
 */
export const MATCH_RULE = `
Give every open document exactly one mark: "match", "mismatch" or "needs a person".

What to compare, line by line (join lines by sku):
- the invoice's unit price with the purchase order's unit price
- the invoice's quantity with the purchase order's quantity
- the invoice's quantity with the quantity received on the goods receipt

match: every price and quantity is exactly equal, and nothing below applies.

mismatch: any price or quantity differs, up or down, however small. There is no
tolerance. Never decide that a difference is small enough to accept.

needs a person: you can't judge the document for certain. Never guess. This covers:
- a document that isn't a normal invoice, such as a credit on the supplier's own form
- a missing purchase order or goods receipt
- an invoice that repeats an earlier one: same supplier, purchase order, lines and
  total under a different invoice number. Check the first one (the earliest invoice
  date) normally. Only the later one is "needs a person" for this reason.
- anything else you are not sure about

If a document has more than one problem, "needs a person" wins over "mismatch".
Check everything you can even after you find a problem, and give every reason you
found, one per line.

Word the reasons like this, naming the sku when the invoice has several lines:
- unit price 0.4% above PO KF-PO-102 (Rs 2,456 more than agreed)
- quantity 10 above PO KF-PO-102 (50 invoiced, 40 ordered)
- quantity 10 above receipt KF-GRN-202 (50 invoiced, 40 received)
- repeats <first invoice number>
- credit on the supplier's own form, against <invoice number>
`.trim();
