/**
 * The one place where the model, the API address and every limit are pinned. The limits
 * are my design call (NOTES.md, Decisions, 2026-12-28): change the table first.
 */
export const config = {
  /** Claude Haiku 5.5: the low-cost model, chosen to save money. Its prices are in prices.ts. */
  model: "claude-haiku-5-5",
  /** Written out so ANTHROPIC_BASE_URL in the shell can't redirect the worker. */
  baseURL: "https://api.anthropic.com",
  /** The most one reply may use, thinking included. */
  maxTokens: 4_000,
  /** The most time one attempt at a request may take. */
  requestDeadlineMs: 45_000,
  /** The wait before each retry, so there are three. The SDK's own retries are off. */
  retryWaitsMs: [2_000, 4_000, 8_000] as readonly number[],

  /** The most documents in one batch. */
  batchSize: 25,
  /** Checked before every model call. */
  batchLimits: { turns: 8, usd: 0.05, ms: 180_000 },

  /** Per company, checked before every batch from the spending saved between runs. */
  dailyCapUsd: 2,
  /** Where the customers are, so the day ends at their midnight. */
  timeZone: "Asia/Karachi",
} as const;
