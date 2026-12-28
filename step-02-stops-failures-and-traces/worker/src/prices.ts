import type Anthropic from "@anthropic-ai/sdk";

interface Rates {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
}

interface ModelPrices {
  /** A prompt with more tokens than this pays the longPrompt rates for the whole request. */
  longPromptOver: number;
  standard: Rates;
  longPrompt: Rates;
}

/** US dollars per million tokens. When a price changes, update it and checkedOn together. */
export const PRICES: { checkedOn: string; source: string; models: Record<string, ModelPrices> } = {
  checkedOn: "2026-12-28",
  source: "https://platform.claude.com/docs/en/about-claude/pricing",
  models: {
    "claude-haiku-5-5": {
      longPromptOver: 100_000,
      standard: { input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5 },
      longPrompt: { input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 },
    },
  },
};

/** Throws when a model has no price, because its dollar cap could then never trigger. */
export function pricesFor(model: string): ModelPrices {
  const prices = PRICES.models[model];
  if (!prices) throw new Error(`No price for ${model} in src/prices.ts, so its dollar cap can't work.`);
  return prices;
}

/** The prompt's whole length. The API counts the cached part apart from input_tokens. */
export function promptTokens(usage: Anthropic.Usage): number {
  return usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
}

/** What one reply cost, in US dollars. */
export function costOf(model: string, usage: Anthropic.Usage): number {
  const prices = pricesFor(model);
  const written = usage.cache_creation_input_tokens ?? 0;
  const written1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const rates = promptTokens(usage) > prices.longPromptOver ? prices.longPrompt : prices.standard;

  const usd =
    (usage.input_tokens * rates.input +
      (written - written1h) * rates.cacheWrite5m +
      written1h * rates.cacheWrite1h +
      read * rates.cacheRead +
      usage.output_tokens * rates.output) /
    1_000_000;
  // A cost that isn't a number would never reach any cap.
  if (!Number.isFinite(usd)) throw new Error("The reply has no usable token counts, so its cost is unknown.");
  return usd;
}

/** What the same tokens would have cost if no part of the prompt had been cached. */
export function uncachedCostOf(model: string, usage: Anthropic.Usage): number {
  return costOf(model, {
    ...usage,
    input_tokens: promptTokens(usage),
    cache_creation: null,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  });
}
