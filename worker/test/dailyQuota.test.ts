import { env } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { DAILY_LIMITS, takeDailyQuota, utcDay, type DailyQuotaNamespace } from '../src/dailyQuota';
import type { DailyQuotaCounter } from '../src/dailyQuotaObject';
import { HttpError } from '../src/errors';

// S6: the daily AI cap lives in a SQLite-backed Durable Object, one per user, so every isolate and
// every location sees the same count (the old in-memory Map started from 0 in each isolate).
// These tests run against the real class in workerd (miniflare), through the wrangler.jsonc binding.
const ns = (env as unknown as { DAILY_QUOTA: DurableObjectNamespace<DailyQuotaCounter> }).DAILY_QUOTA;
const quota = ns as unknown as DailyQuotaNamespace;
// A day far in the future: the object sets a real alarm for just after the day ends, and an alarm
// already in the past fires at once and empties the counts (these tests failed on 21.11.2026 when
// they were pinned to 20.11.2026).
const Y = 2099;
const DAY = Date.UTC(Y, 10, 20, 9, 30, 0);
const uid = (tag: string) => `uQ${tag}${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

describe('DailyQuotaCounter (Durable Object)', () => {
  it('counts per user and per kind, and stops at the cap', async () => {
    const alice = uid('alice');
    const bob = uid('bob');
    for (let i = 1; i <= DAILY_LIMITS.ai; i += 1) {
      const r = await takeDailyQuota(quota, alice, 'ai', DAY);
      expect(r).toEqual({ allowed: true, remaining: DAILY_LIMITS.ai - i, limit: DAILY_LIMITS.ai });
    }
    expect(await takeDailyQuota(quota, alice, 'ai', DAY)).toEqual({ allowed: false, remaining: 0, limit: DAILY_LIMITS.ai });
    // Another person, and another kind for the same person, are counted on their own.
    expect(await takeDailyQuota(quota, bob, 'ai', DAY)).toEqual({ allowed: true, remaining: DAILY_LIMITS.ai - 1, limit: DAILY_LIMITS.ai });
    expect(await takeDailyQuota(quota, alice, 'video', DAY)).toEqual({ allowed: true, remaining: DAILY_LIMITS.video - 1, limit: DAILY_LIMITS.video });
  });

  it('keeps the count when the object is evicted (it is stored, not held in memory)', async () => {
    const carol = uid('carol');
    await takeDailyQuota(quota, carol, 'ai', DAY);
    await takeDailyQuota(quota, carol, 'ai', DAY);
    await evictDurableObject(ns.get(ns.idFromName(carol)));
    expect((await takeDailyQuota(quota, carol, 'ai', DAY)).remaining).toBe(DAILY_LIMITS.ai - 3);
  });

  it('starts again at the next UTC day and drops the old day rows', async () => {
    const dana = uid('dana');
    const before = Date.UTC(Y, 10, 20, 23, 59, 59);
    const after = Date.UTC(Y, 10, 21, 0, 0, 1);
    for (let i = 0; i < DAILY_LIMITS.video; i += 1) await takeDailyQuota(quota, dana, 'video', before);
    expect((await takeDailyQuota(quota, dana, 'video', before)).allowed).toBe(false);
    expect(await takeDailyQuota(quota, dana, 'video', after)).toEqual({ allowed: true, remaining: DAILY_LIMITS.video - 1, limit: DAILY_LIMITS.video });
    const days = await runInDurableObject(ns.get(ns.idFromName(dana)), (_o, state) =>
      state.storage.sql.exec<{ day: string }>('SELECT DISTINCT day FROM counts').toArray().map((r) => r.day),
    );
    expect(days).toEqual([utcDay(after)]);
  });

  it('deletes everything it stored after the day ends (an alarm at the next UTC midnight), and counts again afterwards', async () => {
    const fay = uid('fay');
    const stub = ns.get(ns.idFromName(fay));
    await takeDailyQuota(quota, fay, 'ai', DAY);
    const alarm = await runInDurableObject(stub, (_o, state) => state.storage.getAlarm());
    expect(alarm).toBe(Date.UTC(Y, 10, 21, 0, 0, 0) + 60_000);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const left = await runInDurableObject(stub, (_o, state) => state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'counts'").toArray().length);
    expect(left).toBe(0); // nothing of the day is kept, not even the empty table
    expect((await takeDailyQuota(quota, fay, 'ai', Date.UTC(Y, 10, 21, 8, 0, 0))).remaining).toBe(DAILY_LIMITS.ai - 1);
  });

  it('refuses an unknown kind or a malformed day (nothing is stored)', async () => {
    const tables = await runInDurableObject(ns.get(ns.idFromName(uid('eve'))), async (o: DailyQuotaCounter, state) => {
      const take = o.take.bind(o) as (kind: string, day: string) => Promise<unknown>;
      await expect(take('everything', '2026-11-20')).rejects.toThrow('Unknown quota kind');
      await expect(take('ai', "2026-11-20' OR 1=1")).rejects.toThrow('Malformed day');
      return state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'counts'").toArray().length;
    });
    expect(tables).toBe(0);
  });
});

describe('takeDailyQuota fails closed', () => {
  it('no binding → 503 unavailable', async () => {
    const err = await takeDailyQuota(undefined, 'uAlice8f2LmZ0aTqXy12', 'ai', DAY).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 503, code: 'unavailable' });
  });
  it('the store throws or answers nonsense → 503 unavailable', async () => {
    const throwing: DailyQuotaNamespace = { idFromName: (n) => n, get: () => ({ take: async () => Promise.reject(new Error('storage reset')) }) };
    const nonsense: DailyQuotaNamespace = { idFromName: (n) => n, get: () => ({ take: async () => ({ allowed: 'yes' }) as never }) };
    for (const store of [throwing, nonsense]) {
      await expect(takeDailyQuota(store, 'uAlice8f2LmZ0aTqXy12', 'ai', DAY)).rejects.toMatchObject({ status: 503, code: 'unavailable' });
    }
  });
});
