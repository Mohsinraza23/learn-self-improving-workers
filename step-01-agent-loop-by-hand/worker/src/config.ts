/** The one place where the model, the API address and the loop's limits are pinned. */
export const config = {
  /** Claude Haiku 5.5: the low-cost model, chosen to save money. */
  model: "claude-haiku-5-5",
  /** Written out so ANTHROPIC_BASE_URL in the shell can't redirect the worker. */
  baseURL: "https://api.anthropic.com",
  /** The most one reply may use, thinking included. */
  maxTokens: 16_000,
  /** A safety stop, so a mistake can't call the model forever. Step 2 adds real limits. */
  maxTurns: 20,
} as const;
