import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROMPT_OVERHEAD_TOKENS, costMicroMyr, estimateMaxCostMicroMyr, type Prices } from './cost';

/** gpt-6.1-sol at Standard rates, 1 USD = 4.1 MYR. */
const MVP: Prices = {
  inputMicroUsdPerMillion: 2_000_000n,
  cachedInputMicroUsdPerMillion: 100_000n,
  cacheWriteMicroUsdPerMillion: 0n,
  outputMicroUsdPerMillion: 10_000_000n,
  myrPerUsdMicro: 4_100_000n,
};

test('the example extraction costs MYR 0.164', () => {
  // 10,000 input tokens at $2 per million = $0.02, 2,000 output tokens at $10 per million = $0.02.
  // $0.04 at 4.1 MYR to the dollar is MYR 0.164.
  assert.equal(costMicroMyr({ inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 2_000 }, MVP), 164_000n);
});

test('cached input tokens are priced at the cached rate', () => {
  // 2,000 uncached at $2 + 8,000 cached at $0.10 = $0.0048, which is MYR 0.01968.
  assert.equal(costMicroMyr({ inputTokens: 10_000, cachedInputTokens: 8_000, outputTokens: 0 }, MVP), 19_680n);
});

test('a cost is rounded up, never down', () => {
  // One input token is $0.000002, which is 0.0000082 MYR: 8.2 micro-MYR rounds up to 9.
  assert.equal(costMicroMyr({ inputTokens: 1, cachedInputTokens: 0, outputTokens: 0 }, MVP), 9n);
});

test('no usage costs nothing', () => {
  assert.equal(costMicroMyr({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, MVP), 0n);
});

test('rejects usage that makes no sense', () => {
  assert.throws(() => costMicroMyr({ inputTokens: 10, cachedInputTokens: 11, outputTokens: 0 }, MVP), RangeError);
  assert.throws(() => costMicroMyr({ inputTokens: -1, cachedInputTokens: 0, outputTokens: 0 }, MVP), RangeError);
  assert.throws(() => costMicroMyr({ inputTokens: 1.5, cachedInputTokens: 0, outputTokens: 0 }, MVP), RangeError);
  assert.throws(() => costMicroMyr({ inputTokens: NaN, cachedInputTokens: 0, outputTokens: 0 }, MVP), RangeError);
});

test('a reservation for a long note and a full-length answer', () => {
  // 50,000 bytes of prompt plus the framing margin, and 8,000 output tokens.
  const tokens = 50_000 + PROMPT_OVERHEAD_TOKENS;
  // All of it may be written to the provider's cache, at 1.25 times the input price.
  const expected = costMicroMyr({ inputTokens: tokens, cachedInputTokens: 0, cacheWriteTokens: tokens, outputTokens: 8_000 }, MVP);
  assert.equal(estimateMaxCostMicroMyr(50_000, 8_000, MVP), expected);
  assert.equal(expected, 841_525n);
});

test('a reservation is never less than the real cost of anything that could fit it', () => {
  const bytes = 30_000;
  const maxOutput = 4_000;
  const reserved = estimateMaxCostMicroMyr(bytes, maxOutput, MVP);
  // A token is at least one byte, so even a worst-case prompt cannot have more tokens than bytes.
  for (const inputTokens of [1, 5_000, 20_000, bytes]) {
    for (const outputTokens of [0, 1_000, maxOutput]) {
      for (const cachedInputTokens of [0, Math.floor(inputTokens / 2), inputTokens]) {
        assert.ok(costMicroMyr({ inputTokens, cachedInputTokens, outputTokens }, MVP) <= reserved);
      }
    }
  }
});

test('the reservation uses the higher of the cached and uncached input prices', () => {
  const odd: Prices = { ...MVP, inputMicroUsdPerMillion: 100_000n, cachedInputMicroUsdPerMillion: 2_000_000n };
  const reserved = estimateMaxCostMicroMyr(1_000, 1, odd);
  assert.ok(reserved >= costMicroMyr({ inputTokens: 1_000, cachedInputTokens: 1_000, outputTokens: 1 }, odd));
});

test('a reservation cannot be made without a prompt size and an output maximum', () => {
  for (const bad of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => estimateMaxCostMicroMyr(bad, 100, MVP), RangeError);
    assert.throws(() => estimateMaxCostMicroMyr(100, bad, MVP), RangeError);
  }
  assert.throws(() => estimateMaxCostMicroMyr(100, 0, MVP), /cannot be bounded/);
});

test('a reservation is never zero, even when prices are zero', () => {
  const free: Prices = { ...MVP, inputMicroUsdPerMillion: 0n, cachedInputMicroUsdPerMillion: 0n, outputMicroUsdPerMillion: 0n };
  assert.equal(estimateMaxCostMicroMyr(10, 10, free), 1n);
});

const ANTHROPIC: Prices = {
  inputMicroUsdPerMillion: 3_000_000n,
  cachedInputMicroUsdPerMillion: 300_000n,
  cacheWriteMicroUsdPerMillion: 3_750_000n,
  outputMicroUsdPerMillion: 15_000_000n,
  myrPerUsdMicro: 4_100_000n,
};

test('cache writes priced at the cache-write price', () => {
  // 1,000,000 input: 200,000 cache writes at $3.75 = $0.75, 800,000 uncached at $3 = $2.40; $3.15 at 4.1 = MYR 12.915.
  const usage = { inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 200_000, outputTokens: 0 };
  assert.equal(costMicroMyr(usage, ANTHROPIC), 12_915_000n);
  // Omitted cache writes are the same as zero.
  assert.equal(
    costMicroMyr({ inputTokens: 10, cachedInputTokens: 0, outputTokens: 1 }, ANTHROPIC),
    costMicroMyr({ inputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 1 }, ANTHROPIC),
  );
});

test('a cache-write price of 0 counts as 1.25 times the input price, never as free (D197)', () => {
  // 8,000 written at $2.50 + 2,000 uncached at $2 = $0.024, which is MYR 0.0984.
  assert.equal(costMicroMyr({ inputTokens: 10_000, cachedInputTokens: 0, cacheWriteTokens: 8_000, outputTokens: 0 }, MVP), 98_400n);
  const all = { inputTokens: 1_000, cachedInputTokens: 0, cacheWriteTokens: 1_000, outputTokens: 1 };
  assert.ok(estimateMaxCostMicroMyr(1_000, 1, MVP) >= costMicroMyr(all, MVP), 'the estimate covers a prompt written to the cache whole');
  // A price that does not divide evenly is rounded up.
  const odd: Prices = { ...MVP, inputMicroUsdPerMillion: 1n, myrPerUsdMicro: 1_000_000n, outputMicroUsdPerMillion: 0n };
  assert.equal(costMicroMyr({ inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 1_000_000, outputTokens: 0 }, odd), 2n);
});

test('cached plus cache-write above input throws', () => {
  assert.throws(() => costMicroMyr({ inputTokens: 10, cachedInputTokens: 6, cacheWriteTokens: 5, outputTokens: 0 }, ANTHROPIC), RangeError);
  assert.throws(() => costMicroMyr({ inputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 11, outputTokens: 0 }, ANTHROPIC), RangeError);
  assert.throws(() => costMicroMyr({ inputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: -1, outputTokens: 0 }, ANTHROPIC), RangeError);
});

test('estimate uses the highest of three input prices', () => {
  const high: Prices = { ...ANTHROPIC, inputMicroUsdPerMillion: 100_000n, cachedInputMicroUsdPerMillion: 200_000n, cacheWriteMicroUsdPerMillion: 5_000_000n };
  const reserved = estimateMaxCostMicroMyr(1_000, 1, high);
  assert.ok(reserved >= costMicroMyr({ inputTokens: 1_000, cachedInputTokens: 0, cacheWriteTokens: 1_000, outputTokens: 1 }, high));
  // Exactly (1,100 tokens x $5 + 1 x $15) per million at 4.1, rounded up.
  assert.equal(reserved, 22_612n);
});
