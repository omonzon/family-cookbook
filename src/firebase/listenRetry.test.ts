import { describe, expect, it } from 'vitest';
import { RETRY_BASE_MS, RETRY_MAX_MS, isTransientListenError, nextRetryDelay } from './listenRetry';

describe('nextRetryDelay: exponential backoff with a cap and a little jitter', () => {
  const mid = () => 0.5; // jitter factor 1.0

  it('doubles from 2.5 s up to the 60 s cap', () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 7, 20].map((n) => nextRetryDelay(n, mid));
    expect(delays).toEqual([2500, 5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000]);
    expect(RETRY_BASE_MS).toBe(2500);
    expect(RETRY_MAX_MS).toBe(60_000);
  });

  it('jitters by at most 10% either way and never exceeds the cap', () => {
    expect(nextRetryDelay(0, () => 0)).toBe(2250);
    expect(nextRetryDelay(0, () => 0.999999)).toBeLessThanOrEqual(2750);
    expect(nextRetryDelay(0, () => 0.999999)).toBeGreaterThan(2700);
    expect(nextRetryDelay(5, () => 0.999999)).toBe(60_000);
    expect(nextRetryDelay(500, () => 0.999999)).toBe(60_000);
  });

  it('a nonsense attempt count falls back to the first delay', () => {
    expect(nextRetryDelay(-3, mid)).toBe(2500);
    expect(nextRetryDelay(Number.NaN, mid)).toBe(2500);
  });
});

describe('isTransientListenError', () => {
  const err = (code: string) => ({ code, name: 'FirebaseError', message: 'x' });

  it('retries what can heal on its own', () => {
    for (const code of ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal', 'aborted', 'cancelled', 'unknown']) {
      expect(isTransientListenError(err(code))).toBe(true);
    }
    // The SDK may prefix the code.
    expect(isTransientListenError(err('firestore/unavailable'))).toBe(true);
  });

  it('does not retry what retrying cannot fix', () => {
    for (const code of ['permission-denied', 'unauthenticated', 'invalid-argument', 'not-found', 'failed-precondition', 'unimplemented', 'out-of-range']) {
      expect(isTransientListenError(err(code))).toBe(false);
    }
    expect(isTransientListenError(err('firestore/permission-denied'))).toBe(false);
  });

  it('a plain network failure (no Firestore code) is transient', () => {
    expect(isTransientListenError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientListenError(undefined)).toBe(true);
    expect(isTransientListenError({ message: 'שגיאת רשת' })).toBe(true);
  });
});
