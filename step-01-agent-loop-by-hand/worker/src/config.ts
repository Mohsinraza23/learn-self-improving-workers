/** The one place where the model and the API address are pinned. */
export const config = {
  /** Claude Haiku 5.5: the low-cost model, chosen to save money. */
  model: "claude-haiku-5-5",
  /** Written out so ANTHROPIC_BASE_URL in the shell can't redirect the worker. */
  baseURL: "https://api.anthropic.com",
} as const;
