import {
  AI_PRICED_MODELS,
  WEB_SEARCH_USD,
  aiCallCostUsd,
  aiCallUsage,
  aiModelPriced,
  type AiCallUsage,
} from './ai-pricing';

import type Anthropic from '@anthropic-ai/sdk';

const used = (parts: Partial<AiCallUsage>): AiCallUsage => ({
  uncachedInputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  outputTokens: 0,
  webSearches: 0,
  ...parts,
});
const MILLION = 1_000_000;

describe('what a call costs', () => {
  it('prices each kind of token at its own price: a million of each on Claude Opus 5.5 and on Claude Sonnet 5.5', () => {
    expect(aiCallCostUsd('claude-opus-5-5', used({ uncachedInputTokens: MILLION }))).toBe(
      4,
    );
    expect(aiCallCostUsd('claude-opus-5-5', used({ cacheReadTokens: MILLION }))).toBe(
      0.2,
    );
    expect(aiCallCostUsd('claude-opus-5-5', used({ cacheWrite5mTokens: MILLION }))).toBe(
      5,
    );
    expect(aiCallCostUsd('claude-opus-5-5', used({ cacheWrite1hTokens: MILLION }))).toBe(
      8,
    );
    expect(aiCallCostUsd('claude-opus-5-5', used({ outputTokens: MILLION }))).toBe(20);
    expect(
      aiCallCostUsd(
        'claude-sonnet-5-5',
        used({
          uncachedInputTokens: MILLION,
          cacheReadTokens: MILLION,
          cacheWrite5mTokens: MILLION,
          outputTokens: MILLION,
        }),
      ),
    ).toBe(2 + 0.1 + 2.5 + 10);
  });

  it("comes to what Anthropic billed: the account's Claude Sonnet 5.5 calls of the week to 2026-11-30", () => {
    const week = used({
      uncachedInputTokens: 342_986,
      cacheReadTokens: 687_130,
      cacheWrite5mTokens: 164_291,
      outputTokens: 47_065,
    });
    expect(aiCallCostUsd('claude-sonnet-5-5', week)).toBeCloseTo(1.6361, 4);
  });

  it('adds a cent for each web search the model ran', () => {
    expect(WEB_SEARCH_USD).toBe(0.01);
    expect(aiCallCostUsd('claude-opus-5-5', used({ webSearches: 5 }))).toBe(0.05);
  });

  it('keeps a small call from rounding to nothing', () => {
    expect(aiCallCostUsd('claude-sonnet-5-5', used({ cacheReadTokens: 100 }))).toBe(
      0.00001,
    );
    expect(aiCallCostUsd('claude-sonnet-5-5', used({}))).toBe(0);
  });

  it('charges Claude Haiku 5.5 its higher prices for a prompt over 100,000 tokens, counting cached input', () => {
    expect(
      aiCallCostUsd(
        'claude-haiku-5-5',
        used({ uncachedInputTokens: 100_000, outputTokens: 1_000 }),
      ),
    ).toBeCloseTo(0.0105, 8);
    expect(
      aiCallCostUsd(
        'claude-haiku-5-5',
        used({
          uncachedInputTokens: 60_000,
          cacheReadTokens: 40_001,
          outputTokens: 1_000,
        }),
      ),
    ).toBeCloseTo(0.03 + 0.00200005 + 0.0025, 8);
  });

  it('knows a dated name of a listed model, and prices a model that is not listed at the dearest listed prices', () => {
    expect(aiModelPriced('claude-haiku-4-5-20251001')).toBe(true);
    expect(
      aiCallCostUsd('claude-haiku-4-5-20251001', used({ uncachedInputTokens: MILLION })),
    ).toBe(1);
    expect(aiModelPriced('claude-someday-9')).toBe(false);
    expect(
      aiCallCostUsd(
        'claude-someday-9',
        used({ uncachedInputTokens: MILLION, outputTokens: MILLION }),
      ),
    ).toBe(8 + 40);
  });

  it('lists the two models the backend calls by default', () => {
    expect(AI_PRICED_MODELS).toEqual(
      expect.arrayContaining(['claude-opus-5-5', 'claude-sonnet-5-5']),
    );
  });
});

describe('the usage of a response', () => {
  const usage = (over: Partial<Anthropic.Usage>): Anthropic.Usage =>
    ({
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      cache_creation: null,
      server_tool_use: null,
      ...over,
    }) as Anthropic.Usage;

  it('is its four kinds of token: new input, read from the cache, written to it, and output', () => {
    expect(
      aiCallUsage(
        usage({
          input_tokens: 100,
          output_tokens: 40,
          cache_read_input_tokens: 7,
          cache_creation_input_tokens: 3,
        }),
      ),
    ).toEqual(
      used({
        uncachedInputTokens: 100,
        cacheReadTokens: 7,
        cacheWrite5mTokens: 3,
        outputTokens: 40,
      }),
    );
  });

  it('splits what was written to the cache by its lifetime, and counts the web searches', () => {
    const read = aiCallUsage(
      usage({
        cache_creation_input_tokens: 900,
        cache_creation: {
          ephemeral_5m_input_tokens: 600,
          ephemeral_1h_input_tokens: 300,
        },
        server_tool_use: { web_search_requests: 2 } as Anthropic.Usage['server_tool_use'],
      }),
    );
    expect(read).toEqual(
      used({ cacheWrite5mTokens: 600, cacheWrite1hTokens: 300, webSearches: 2 }),
    );
  });

  it('reads a count that is missing, negative or not a number as none', () => {
    expect(
      aiCallUsage({ input_tokens: -5, output_tokens: Number.NaN } as Anthropic.Usage),
    ).toEqual(used({}));
  });
});
