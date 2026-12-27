# Step 01 notes

## Decisions

| Decision | Options weighed | Chosen | Why | Decided by |
|---|---|---|---|---|
| What counts as a match | A) exact match on price and quantity; B) small tolerance (price within 1% or Rs 500, quantity exact); C) exact match, and anything unusual goes to a person | C | Money is involved, so no tolerance: any price or quantity difference is a mismatch with its reason. Anything the worker can't judge for sure (a credit on its own form, an invoice that repeats another, a missing PO or receipt) is "needs a person", never a guess. | Me |
| What counts as a match: final choice after Claude's challenge (2026-12-28) | A, B and C above, plus from the challenge: D) judge by direction, so being billed less is a match; E) allow a small fixed rupee amount per invoice; F) judge each line separately; G) judge by cause, so a short delivery goes to a person | C, with two additions: 1) Repeats: the first invoice is checked normally, and only the later one is "needs a person", with the reason "repeats <first invoice number>". 2) Two problems at once: "needs a person" wins over "mismatch", and the worker prints every reason it found, line by line | Any price or quantity difference, up or down, is a mismatch with its reason, even 0.4%. The worker never decides which money differences are acceptable. If small differences become common, the fix is a tolerance the customer company sets and approves in its own settings later, not a guess by the worker. Printing every reason lets the person see all of them. | Me |
