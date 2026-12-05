import { describe, expect, it } from 'vitest';
import { DAILY_AI_LIMIT, DAILY_VIDEO_LIMIT, quotaStep, takeDailyQuota, utcDay, type DailyQuotaNamespace } from '../../worker/src/dailyQuota';

// The counting rule of the Worker's daily cap (S6). The Durable Object itself is tested in
// worker/test/dailyQuota.test.ts (workerd); here a plain in-memory namespace stands in for it.
function memoryNamespace(): DailyQuotaNamespace {
  const counts = new Map<string, number>();
  return {
    idFromName: (name) => name,
    get: (id) => ({
      async take(kind, day) {
        const key = `${String(id)}|${kind}|${day}`;
        const used = counts.get(key) ?? 0;
        const r = quotaStep(kind, used);
        if (r.allowed) counts.set(key, used + 1);
        return r;
      },
    }),
  };
}

const ALICE = 'uAlice8f2LmZ0aTqXy12';
const BOB = 'uBob9kX93pWv1RdSzz34';

describe('daily AI quota', () => {
  it('keeps 60 for AI and 10 for video', () => {
    expect(DAILY_AI_LIMIT).toBe(60);
    expect(DAILY_VIDEO_LIMIT).toBe(10);
  });

  it('the rule: allowed while under the cap, with what is left after this call', () => {
    expect(quotaStep('ai', 0)).toEqual({ allowed: true, remaining: DAILY_AI_LIMIT - 1, limit: DAILY_AI_LIMIT });
    expect(quotaStep('ai', DAILY_AI_LIMIT - 1)).toEqual({ allowed: true, remaining: 0, limit: DAILY_AI_LIMIT });
    expect(quotaStep('ai', DAILY_AI_LIMIT)).toEqual({ allowed: false, remaining: 0, limit: DAILY_AI_LIMIT });
    expect(quotaStep('video', DAILY_VIDEO_LIMIT)).toEqual({ allowed: false, remaining: 0, limit: DAILY_VIDEO_LIMIT });
  });

  it('counts each user and kind on its own, and starts again on the next UTC day', async () => {
    const ns = memoryNamespace();
    const beforeMidnight = Date.UTC(2026, 10, 18, 23, 59, 59);
    const afterMidnight = Date.UTC(2026, 10, 19, 0, 0, 0);
    expect(utcDay(beforeMidnight)).toBe('2026-11-18');
    expect(utcDay(afterMidnight)).toBe('2026-11-19');
    for (let i = 0; i < DAILY_AI_LIMIT; i += 1) expect((await takeDailyQuota(ns, ALICE, 'ai', beforeMidnight)).allowed).toBe(true);
    expect((await takeDailyQuota(ns, ALICE, 'ai', beforeMidnight)).allowed).toBe(false);
    expect((await takeDailyQuota(ns, BOB, 'ai', beforeMidnight)).remaining).toBe(DAILY_AI_LIMIT - 1);
    expect((await takeDailyQuota(ns, ALICE, 'video', beforeMidnight)).remaining).toBe(DAILY_VIDEO_LIMIT - 1);
    expect(await takeDailyQuota(ns, ALICE, 'ai', afterMidnight)).toEqual({ allowed: true, remaining: DAILY_AI_LIMIT - 1, limit: DAILY_AI_LIMIT });
  });

  it('fails closed (503 unavailable) with no store or a failing one', async () => {
    const failing: DailyQuotaNamespace = { idFromName: (n) => n, get: () => ({ take: () => Promise.reject(new Error('down')) }) };
    await expect(takeDailyQuota(undefined, ALICE, 'ai', Date.now())).rejects.toMatchObject({ status: 503, code: 'unavailable' });
    await expect(takeDailyQuota(failing, ALICE, 'ai', Date.now())).rejects.toMatchObject({ status: 503, code: 'unavailable' });
  });
});
