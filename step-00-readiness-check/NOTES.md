# Step 00 notes: Are You Ready? Readiness Check

## Check 1: A Part I server you can build on

Result: not finished

Result: pass, from CI (run #1, commit 1512505, cross-tenant and injection suites passed).

## Check 2: Git, GitHub Desktop and your Claude project

Result: pass. Committed, tagged step-00-done and pushed by me in GitHub Desktop.

## Check 3: A Console workspace with a spending limit

Result: not passed yet. I have not seen the spending limit in the Console.

Key only in .env (git-ignored). Spending limit set by my friend, not seen by me yet.
To do: friend invites me to the workspace.

## Check 4: Reading an agent loop in TypeScript

Result: Partly. I will learn the loop properly in Step 01 (book 21.3 to 21.5).

## Check 5: Reading a trace

- Slowest span: s6, the tool call get_purchase_order (4720 ms), the second lookup
  for PO-1187. It took longer than any model call.
- Failed tool call: s4, get_purchase_order with po_number "2041". Error:
  "Purchase order not found: 2041". The model passed the invoice number instead
  of the PO number.
- What happened next: the model saw the error (s5), tried again with PO-1187 (s6),
  which worked, and the run ended with stop_reason end_turn (s7).
- Total cost: $0.0242.

Result: pass (checked by Claude against the example trace)

## Check 6: Managing AI work

Four-part brief: "Close this week's supplier invoices for one company"

1. Result: Every supplier invoice received this week for Sunrise Traders is either
   closed (matched to its purchase order and goods receipt) or listed as an
   exception with the reason (price changed, short shipment, duplicate invoice).

2. Background: The company is Sunrise Traders. Invoices, purchase orders and goods
   receipts come from the Stockroom server. Only this company's records may be used.
   Prices must match the purchase order; quantities must match the goods receipt.

3. Form: One table with invoice number, supplier, amount, status (closed or
   exception) and the reason for each exception, plus a short summary at the top.

4. Limits: Read-only lookups. Do not change any record, contact any supplier or
   approve anything. Stop and ask a person if anything is unclear.

The worker may never pay an invoice, or mark it ready to pay, without a person's approval.

Result: pass (all four parts, and a real limit; checked by Claude)

I passed PCAO-F.

## Skill self-tests

- work-checker: 52 of 53 passed on Windows. Its `--run` option can't start npm.
- practice-questions: crashed on Windows because of a file path bug.
- Both are bugs in the skills' scripts. I have a GitHub issue drafted and have not changed the skills.

## Reflection
- What I learned: How to block git push and key-file reads with deny rules, and
  why .env must be git-ignored before any key goes in.
- What was hard, and how I got past it: This laptop had no Python and no Part I
  fork; I installed Python and cloned learn-mcp again. The skills' self-tests
  failed on Windows, so I drafted an issue instead of editing bootcamp files.
- What I will learn next on my own: How the agent loop works on the Claude
  Messages API (stop_reason, tool_use, tool_result) in Step 01.