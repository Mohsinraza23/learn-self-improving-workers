# Step 02 notes

## Decisions

| Decision | Options weighed | Chosen | Why | Decided by |
|---|---|---|---|---|
| Run limits and retries | A) tight: 5 turns, $0.01, 60 s; B) room to spare: 8 turns, $0.05, 120 s; C) a budget per invoice | B | My step 1 run took 3 turns, $0.0035 and about 14 s, so B gives about ten times that room and still stays cheap. Every request gets a 60 s deadline and max_tokens 4,000, so one call can't blow the cap. Retry only the service's errors (429 except a spend limit, 408, 409, 500, 504, 529, dropped connections): up to 3 retries, waiting 2, 4 and 8 s with jitter, or the retry-after time if given, never past the time limit. Never retry 400, 401, 403, 404, 413 or a spend-limit error. A run that hits a limit hands back the invoices it finished, lists every invoice it didn't judge as "not checked, needs a person" (never as a match), and says which limit stopped it. | Me |
| Run limits and retries: final choice after Claude's challenge (2026-12-28) | A, B and C above, plus from the challenge: D) fixed-size batches, each with its own limits; E) limits that grow with the invoice count; F) two levels, a cap per run and one per company per day or month; G) save each verdict as it is made; H) stop early and use the last call to report; I) resume from where it stopped | Keep B, now per batch, with these changes: 1) Batches of 25 invoices. Code finds repeated invoices across the whole list before batching (code does this, not the model), so a repeat in another batch is still caught. 2) Per batch: 8 turns, $0.05, 180 s. Per request: 45 s deadline and max_tokens 4,000. 3) Per company per day: $2.00 cap, stored between runs. When it is reached, no new batch starts and the rest are "not checked, needs a person". 4) Retry (our code only, SDK maxRetries 0): 429 except spend limits, 408, 409, 500, 502, 503, 504, 529, dropped connections. Up to 3 retries, waiting 2, 4 and 8 s with jitter, or retry-after if given, never past the batch time limit. 5) schema_enforcement_failed: retry once. 6) Never retry: 400, 401, 402, 403, 404, 413, spend-limit errors. The run ends "failed". 7) Reply cut off at max_tokens: that batch ends "failed", its invoices are "not checked, needs a person", and the run report says to use a smaller batch. | What a capped run hands back: the month-end runs in batches of 25 invoices, and each batch's verdicts are saved as soon as that batch finishes. If a batch hits a limit, the AP clerk sees every verdict from the batches that finished, the stopped batch's 25 invoices and any batches not started listed as "not checked, needs a person" (never as a match), and which limit stopped it. A person can restart the run later for only the unchecked invoices. Has the cap protected Stockroom? With batches, a normal month-end finishes every batch inside its budget, so the customer gets their work done. The cap only trips on a runaway batch, and then only those 25 invoices go back to a person. That protects Stockroom without handing back the whole month. | Me |
| Which failures end the whole run (2026-12-28) | A) every failure ends the run; B) every failure ends only its batch; C) it depends on the cause | C: a batch limit, a refusal, a cut-off reply or another unusable reply ends only that batch. An API error that can't be retried, or still fails after its retries, ends the run | After an API error such as a wrong key or an outage, the next batch would most likely fail the same way | Claude's suggestion I accepted |
| When the daily cap's day ends (2026-12-28) | A) midnight UTC; B) midnight in Karachi | B | The customers are in Pakistan, so the cap follows their working day | Claude's suggestion I accepted |
| How exact the caps are (2026-12-28) | A) stop at exactly the cap, by holding back room for the next call or batch; B) check before each batch and each call, and let the one under way finish | B: the last batch can take a day a little past $2.00, and the last call can take a batch a little past $0.05 | A call under way is paid for anyway, and stopping a batch halfway would waste what it already spent | Claude's suggestion I accepted |
| Unclear answers (2026-12-28) | A) accept the closest mark; B) count the document as not checked | B: a missing, duplicate or vague verdict is "not checked, needs a person", and so are open documents that share a number | The worker must never guess, and an unclear answer must never become a match | Claude's suggestion I accepted |
| Attempts whose cost is unknown (2026-12-28) | A) leave them out silently; B) count them and say so in the report | B: the report says "or more" and how many attempts got no answer | A timed-out or dropped attempt returns no token counts, so the total could be too low | Claude's suggestion I accepted |
| How to use a smaller batch (2026-12-28) | A) edit config.ts; B) a --batch-size option, from 1 to 25 | B | A clerk can follow the report's advice after a cut-off reply without changing code | Claude's suggestion I accepted |

## Cost with and without prompt caching

Two real runs for Karachi Foods, started 32 seconds apart (2026-12-28, Karachi time). Both checked the same 15 documents in 3 model calls and 27 tool calls, and gave the same verdicts. The second run is the one in `run.md`.

| | First run | Second run |
|---|---|---|
| Prompt tokens | 21,590 | 21,590 |
| Written to the cache | 1,651 | 0 |
| Read from the cache | 3,302 (turns 2 and 3) | 4,953 (every turn) |
| Output tokens | 2,471 | 2,382 |
| Cost with caching | $0.00314 | $0.00290 |
| Same tokens without caching | $0.00339 | $0.00335 |
| Saved | 7.5% | 13.3% |

- The first call cost $0.00023 in the first run, which wrote the cache, and $0.00004 in the second, which read it.
- The saving is small because only the tools and the system prompt are cached: 1,651 tokens per call, 23% of the second run's prompt tokens. The invoices, orders and receipts are paid in full, and output tokens are 41% of the second run's cost.
- Compare each run with its own "without caching" row, not with the other run. $0.00004 of the difference between the two runs is only a shorter last answer.
- A cached prefix lasts 5 minutes after its last use, so a run started later than that pays for the write again, like the first run.

Not verified:

- The costs are the API's token counts times the list prices checked on 2026-12-28. They haven't been compared with the Console's bill.
- The "without caching" costs are worked out, not measured. The nearest measured run is step 1's, without caching: about $0.0035 for 21,005 prompt tokens and 2,750 output tokens, with a different prompt.
- This is one pair of runs, so it doesn't show how much the cost varies.

## Practice
I answered the 13 questions on my own, without AI. Score: 13/13. No misses.

## Reflection
- What I learned: A model never stops for cost, so my code must check turns, dollars
  and time before every call, retry only the service's errors, and trace every call.
- What was hard, and how I got past it: My first $0.05 cap would have stopped a
  600-invoice month-end on its second call with nothing judged; I changed it to
  batches of 25 with saved verdicts, a daily company cap and repeats found by code.
- What I will learn next on my own: Using my Part I MCP server as the worker's
  hands (Step 03).
