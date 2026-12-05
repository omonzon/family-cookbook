/**
 * Like `Promise.all(items.map(fn))` but never more than `limit` calls at once (a phone decoding ten
 * photos at the same time runs out of memory). Items start in order, results come back in the
 * order of `items` whatever order they finish in, and the first error rejects without starting
 * anything new.
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  const workers = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let next = 0;
  let failed = false;
  async function worker(): Promise<void> {
    while (!failed) {
      const i = next++;
      if (i >= items.length) return;
      try {
        results[i] = await fn(items[i] as T, i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
