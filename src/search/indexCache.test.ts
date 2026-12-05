import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import { createIndexCache, indexSignature } from './indexCache';
import { buildIndex } from './index';

// UX D4: the search index is rebuilt only when the recipes' ids / versions / update times, or the
// option labels it indexes, actually change, not on every listener callback (which hands over new
// objects with the same content).

const lists = (cuisine = 'איטלקי') =>
  ({
    course: [{ id: 'cSoup00000000000001', label: 'מרק', order: 0, archived: false, systemKey: null }],
    mainIngredient: [],
    cuisine: [{ id: 'cuI7a1ian00000000001', label: cuisine, order: 0, archived: false, systemKey: null }],
    diet: [],
    occasion: [],
  }) as never;

/** What Firestore hands over: a Timestamp-like with toDate(). */
const stamp = (d: Date) => ({ toDate: () => d });
const make = (n: number, over: Record<string, unknown> = {}): Recipe =>
  parseRecipe(`r${String(n).padStart(4, '0')}Gen${'x'.repeat(10)}`, {
    ...EMPTY_CONTENT,
    title: `עוגת תפוחים מספר ${n}`,
    version: 3,
    updatedAt: stamp(new Date(Date.UTC(2026, 10, 1, 10, n % 60))),
    ...over,
  });
const snapshot = (count: number, over: (n: number) => Record<string, unknown> = () => ({})) => Array.from({ length: count }, (_, n) => make(n, over(n)));

describe('createIndexCache', () => {
  it('builds once across three snapshots with the same content (new objects each time)', () => {
    const build = vi.fn(buildIndex);
    const cache = createIndexCache(build);
    const first = cache.get(snapshot(40), lists());
    const second = cache.get(snapshot(40), lists());
    const third = cache.get(snapshot(40), lists());
    expect(build).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(first?.search('תפוחים')).toHaveLength(40);
  });

  it('rebuilds when a recipe is added, removed or saved again (version or update time)', () => {
    const build = vi.fn(buildIndex);
    const cache = createIndexCache(build);
    cache.get(snapshot(10), lists());
    cache.get(snapshot(11), lists()); // added
    cache.get(snapshot(10), lists()); // removed
    cache.get(snapshot(10, (n) => (n === 4 ? { version: 4 } : {})), lists()); // saved
    cache.get(snapshot(10, (n) => (n === 4 ? { version: 4, updatedAt: stamp(new Date(Date.UTC(2026, 10, 2))) } : {})), lists()); // time moved
    expect(build).toHaveBeenCalledTimes(5);
  });

  it('rebuilds when an option label the index uses changes, and only then', () => {
    const build = vi.fn(buildIndex);
    const cache = createIndexCache(build);
    cache.get(snapshot(5), lists('איטלקי'));
    cache.get(snapshot(5), lists('איטלקי'));
    expect(build).toHaveBeenCalledTimes(1);
    cache.get(snapshot(5), lists('צרפתי'));
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('is not fooled by reordering the same recipes (a signature is order-free)', () => {
    const a = snapshot(6);
    expect(indexSignature(a, lists())).toBe(indexSignature([...a].reverse(), lists()));
  });

  it('returns null for no options yet', () => {
    const cache = createIndexCache(vi.fn(buildIndex));
    expect(cache.get(snapshot(3), null)).toBeNull();
  });
});
