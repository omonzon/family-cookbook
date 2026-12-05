import { quotaStep, type DailyQuotaKind, type DailyQuotaNamespace } from '../src/dailyQuota';

/**
 * An in-memory stand-in for the DAILY_QUOTA Durable Object namespace, fresh for every app under test
 * (the real class is tested in dailyQuota.test.ts). It applies the same counting rule (`quotaStep`)
 * and records which uid and kind each call counted, so tests can see what a route used.
 */
export function memoryQuota(): DailyQuotaNamespace & { taken: string[] } {
  const counts = new Map<string, number>();
  const taken: string[] = [];
  return {
    taken,
    idFromName: (name: string) => name,
    get: (id) => ({
      async take(kind: DailyQuotaKind, day: string) {
        const key = `${String(id)}|${kind}|${day}`;
        const used = counts.get(key) ?? 0;
        const r = quotaStep(kind, used);
        if (r.allowed) counts.set(key, used + 1);
        taken.push(`${kind}:${String(id)}`);
        return r;
      },
    }),
  };
}
