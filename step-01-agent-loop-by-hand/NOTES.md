# Step 01 notes

## Decisions

| Decision | Options weighed | Chosen | Why | Decided by |
|---|---|---|---|---|
| What counts as a match | A) exact match on price and quantity; B) small tolerance (price within 1% or Rs 500, quantity exact); C) exact match, and anything unusual goes to a person | C | Money is involved, so no tolerance: any price or quantity difference is a mismatch with its reason. Anything the worker can't judge for sure (a credit on its own form, an invoice that repeats another, a missing PO or receipt) is "needs a person", never a guess. | Me |
| What counts as a match: final choice after Claude's challenge (2026-12-28) | A, B and C above, plus from the challenge: D) judge by direction, so being billed less is a match; E) allow a small fixed rupee amount per invoice; F) judge each line separately; G) judge by cause, so a short delivery goes to a person | C, with two additions: 1) Repeats: the first invoice is checked normally, and only the later one is "needs a person", with the reason "repeats <first invoice number>". 2) Two problems at once: "needs a person" wins over "mismatch", and the worker prints every reason it found, line by line. 3) Quantity: the billed quantity is compared with the goods receipt, not the PO. Billing exactly what was received is fine, even if less than ordered. Billing more than was received, or more than the PO, is a mismatch. Billing less than was received is also a mismatch. Price is always compared with the PO. 4) Arithmetic: code does the sums, not the model. The tools return line totals and the differences already computed (price vs PO, billed vs received), and the model decides the mark and writes the reason from those numbers | Any price or quantity difference, up or down, is a mismatch with its reason, even 0.4%. The worker never decides which money differences are acceptable. If small differences become common, the fix is a tolerance the customer company sets and approves in its own settings later, not a guess by the worker. Printing every reason lets the person see all of them. | Me |

## Where my loop makes its three decisions
- Which tools run: the model only asks (tool_use blocks); my code in loop.ts runs
  each one it asked for, from the three read-only tools for one company only.
- What is kept: my code keeps the whole conversation in the messages array and
  appends the model's content unchanged, then one tool_result per tool_use by id.
- When to stop: my code checks stop_reason; tool_use and pause_turn continue, end_turn
  finishes, anything else is reported as NOT FINISHED, with a safety cap of 20 calls.

## Practice
I answered the 13 questions on my own, without AI. Score: 11/13.
Misses: Q9 and Q11.
- Q9: domain 2, Messages API Mechanics, re-read section [21.3 How does my code know why the model stopped?](https://agentfactory.panaversity.org/building-ai-workers/agent-loop-by-hand/one-turn-request-response-and-stop-reason/)
- Q11: domain 2, Messages API Mechanics, re-read section [21.3 How does my code know why the model stopped?](https://agentfactory.panaversity.org/building-ai-workers/agent-loop-by-hand/one-turn-request-response-and-stop-reason/)

## Reflection
- What I learned: An agent is just a loop I own: the model asks for tools, my code
  runs them, keeps the array and decides when to stop.
- What was hard, and how I got past it: Deciding the match rule (quantity vs receipt,
  repeats, small differences); I wrote options first and answered Claude's challenge.
- What I will learn next on my own: Turn, cost and time limits and real traces (Step 02).
