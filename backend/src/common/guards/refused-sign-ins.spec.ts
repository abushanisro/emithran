import {
  DEFAULT_REFUSED_SIGN_IN_LIMIT,
  RefusedSignIns,
  refusedSignInLimit,
} from './refused-sign-ins';

function counter(limit = 3) {
  let now = 1_000_000;
  const refused = new RefusedSignIns(limit, () => now);
  return {
    refused,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('RefusedSignIns', () => {
  it('looks at a login until it has been refused the allowed number of times in a minute, then tells it how long to wait', () => {
    const { refused, advance } = counter(3);
    for (let i = 0; i < 3; i++) {
      expect(refused.retryAfterSeconds('token-a')).toBe(0);
      refused.record('token-a');
    }
    expect(refused.retryAfterSeconds('token-a')).toBe(60);
    advance(45_500);
    expect(refused.retryAfterSeconds('token-a')).toBe(15);
  });

  it('looks at it again when the minute is over, and counts afresh', () => {
    const { refused, advance } = counter(2);
    refused.record('token-a');
    refused.record('token-a');
    expect(refused.retryAfterSeconds('token-a')).toBeGreaterThan(0);
    advance(60_000);
    expect(refused.retryAfterSeconds('token-a')).toBe(0);
    refused.record('token-a');
    expect(refused.retryAfterSeconds('token-a')).toBe(0);
  });

  it('counts each login by itself: one person refused does not hold back another', () => {
    const { refused } = counter(1);
    refused.record('token-a');
    expect(refused.retryAfterSeconds('token-a')).toBeGreaterThan(0);
    expect(refused.retryAfterSeconds('token-b')).toBe(0);
  });

  it('keeps a digest, never the token', () => {
    const { refused } = counter(1);
    refused.record('a-secret-token-value');
    expect(
      JSON.stringify([
        ...(refused as unknown as { windows: Map<string, unknown> }).windows.keys(),
      ]),
    ).not.toContain('a-secret-token-value');
  });

  it('does not grow without bound under a flood of different tokens', () => {
    const { refused } = counter(1);
    for (let i = 0; i < 25_000; i++) refused.record(`token-${i}`);
    expect(
      (refused as unknown as { windows: Map<string, unknown> }).windows.size,
    ).toBeLessThanOrEqual(10_000);
  });

  it('keeps a login that is held back when a flood of other tokens fills the table', () => {
    const { refused } = counter(3);
    for (let i = 0; i < 3; i++) refused.record('held-token');
    expect(refused.retryAfterSeconds('held-token')).toBeGreaterThan(0);
    for (let i = 0; i < 25_000; i++) refused.record(`flood-${i}`);
    expect(refused.retryAfterSeconds('held-token')).toBeGreaterThan(0);
    expect(
      (refused as unknown as { windows: Map<string, unknown> }).windows.size,
    ).toBeLessThanOrEqual(10_000);
  });

  it('takes its limit from AUTH_REFUSED_LIMIT_PER_MINUTE, and keeps the default for anything that is not a whole number above zero', () => {
    expect(refusedSignInLimit({})).toBe(DEFAULT_REFUSED_SIGN_IN_LIMIT);
    expect(refusedSignInLimit({ AUTH_REFUSED_LIMIT_PER_MINUTE: '5' })).toBe(5);
    for (const bad of ['0', '-3', 'many', '2.5', ''])
      expect(refusedSignInLimit({ AUTH_REFUSED_LIMIT_PER_MINUTE: bad })).toBe(
        DEFAULT_REFUSED_SIGN_IN_LIMIT,
      );
  });
});
