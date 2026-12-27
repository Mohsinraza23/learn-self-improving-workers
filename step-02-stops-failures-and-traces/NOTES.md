# Step 02 notes

## Decisions

| Decision | Options weighed | Chosen | Why | Decided by |
|---|---|---|---|---|
| Run limits and retries | A) tight: 5 turns, $0.01, 60 s; B) room to spare: 8 turns, $0.05, 120 s; C) a budget per invoice | B | My step 1 run took 3 turns, $0.0035 and about 14 s, so B gives about ten times that room and still stays cheap. Every request gets a 60 s deadline and max_tokens 4,000, so one call can't blow the cap. Retry only the service's errors (429 except a spend limit, 408, 409, 500, 504, 529, dropped connections): up to 3 retries, waiting 2, 4 and 8 s with jitter, or the retry-after time if given, never past the time limit. Never retry 400, 401, 403, 404, 413 or a spend-limit error. A run that hits a limit hands back the invoices it finished, lists every invoice it didn't judge as "not checked, needs a person" (never as a match), and says which limit stopped it. | Me |
