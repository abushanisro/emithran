import type Anthropic from '@anthropic-ai/sdk';

export interface AiModelPrice {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
}

interface LongPromptPrice {
  over: number;
  price: AiModelPrice;
}

const PRICES: Record<string, AiModelPrice & { longPrompt?: LongPromptPrice }> = {
  'claude-fable-5-2': {
    input: 8,
    cacheWrite5m: 10,
    cacheWrite1h: 16,
    cacheRead: 0.2,
    output: 40,
  },
  'claude-opus-5-5': {
    input: 4,
    cacheWrite5m: 5,
    cacheWrite1h: 8,
    cacheRead: 0.2,
    output: 20,
  },
  'claude-opus-5': {
    input: 5,
    cacheWrite5m: 6.25,
    cacheWrite1h: 10,
    cacheRead: 0.5,
    output: 25,
  },
  'claude-sonnet-5-5': {
    input: 2,
    cacheWrite5m: 2.5,
    cacheWrite1h: 4,
    cacheRead: 0.1,
    output: 10,
  },
  'claude-sonnet-5': {
    input: 2,
    cacheWrite5m: 2.5,
    cacheWrite1h: 4,
    cacheRead: 0.2,
    output: 10,
  },
  'claude-haiku-5-5': {
    input: 0.1,
    cacheWrite5m: 0.125,
    cacheWrite1h: 0.2,
    cacheRead: 0.01,
    output: 0.5,
    longPrompt: {
      over: 100_000,
      price: {
        input: 0.5,
        cacheWrite5m: 0.625,
        cacheWrite1h: 1,
        cacheRead: 0.05,
        output: 2.5,
      },
    },
  },
  'claude-haiku-4-5': {
    input: 1,
    cacheWrite5m: 1.25,
    cacheWrite1h: 2,
    cacheRead: 0.1,
    output: 5,
  },
};

export const AI_PRICED_MODELS: readonly string[] = Object.keys(PRICES);

export const WEB_SEARCH_USD = 0.01;

const DEAREST: AiModelPrice = Object.values(PRICES).reduce<AiModelPrice>(
  (dearest, price) => ({
    input: Math.max(dearest.input, price.input),
    cacheWrite5m: Math.max(dearest.cacheWrite5m, price.cacheWrite5m),
    cacheWrite1h: Math.max(dearest.cacheWrite1h, price.cacheWrite1h),
    cacheRead: Math.max(dearest.cacheRead, price.cacheRead),
    output: Math.max(dearest.output, price.output),
  }),
  { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
);

export interface AiCallUsage {
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  outputTokens: number;
  webSearches: number;
}

const whole = (value: number | null | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;

export function aiCallUsage(usage: Anthropic.Usage): AiCallUsage {
  const written = whole(usage.cache_creation_input_tokens);
  const hour = Math.min(whole(usage.cache_creation?.ephemeral_1h_input_tokens), written);
  return {
    uncachedInputTokens: whole(usage.input_tokens),
    cacheReadTokens: whole(usage.cache_read_input_tokens),
    cacheWrite5mTokens: written - hour,
    cacheWrite1hTokens: hour,
    outputTokens: whole(usage.output_tokens),
    webSearches: whole(usage.server_tool_use?.web_search_requests),
  };
}

export function aiModelPriced(model: string): boolean {
  return listed(model) !== undefined;
}

function listed(
  model: string,
): (AiModelPrice & { longPrompt?: LongPromptPrice }) | undefined {
  return PRICES[model] ?? PRICES[model.replace(/-\d{8}$/, '')];
}

export function aiCallCostUsd(model: string, usage: AiCallUsage): number {
  const base: AiModelPrice & { longPrompt?: LongPromptPrice } = listed(model) ?? DEAREST;
  const prompt =
    usage.uncachedInputTokens +
    usage.cacheReadTokens +
    usage.cacheWrite5mTokens +
    usage.cacheWrite1hTokens;
  const price =
    base.longPrompt && prompt > base.longPrompt.over ? base.longPrompt.price : base;
  const tokens =
    usage.uncachedInputTokens * price.input +
    usage.cacheReadTokens * price.cacheRead +
    usage.cacheWrite5mTokens * price.cacheWrite5m +
    usage.cacheWrite1hTokens * price.cacheWrite1h +
    usage.outputTokens * price.output;
  return (
    Math.round((tokens / 1_000_000 + usage.webSearches * WEB_SEARCH_USD) * 1e8) / 1e8
  );
}
