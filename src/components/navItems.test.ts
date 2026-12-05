import { describe, expect, it } from 'vitest';
import { parseRoute } from '../router';
import { navItems } from './navItems';

// UX B1: the bottom navigation's entries come from the parsed route (never from string matching
// on the hash), and the routes that own the whole screen return null.
const route = (hash: string) => parseRoute(hash);
const ID = 'rAbCdEfGh0123456789x'; // a generated recipe id, never a readable literal

function current(items: ReturnType<typeof navItems>): string[] {
  return (items ?? []).filter((i) => i.current).map((i) => i.key);
}

describe('navItems', () => {
  it('lists the five entries in order from the start side, the new-recipe button in the middle', () => {
    const items = navItems(route('#/'), true);
    expect(items?.map((i) => [i.key, i.label, i.hash])).toEqual([
      ['book', 'ספר', '#/'],
      ['shopping', 'קניות', '#/shopping'],
      ['new', 'מתכון חדש', '#/recipe/new'],
      ['planner', 'תכנון', '#/planner'],
      ['advisor', 'יועץ', '#/advisor'],
    ]);
  });

  it('viewers get no new-recipe button', () => {
    expect(navItems(route('#/'), false)?.map((i) => i.key)).toEqual(['book', 'shopping', 'planner', 'advisor']);
  });

  it('leaves the advisor out when it is not available (no Worker configured)', () => {
    expect(navItems(route('#/'), true, false)?.map((i) => i.key)).toEqual(['book', 'shopping', 'new', 'planner']);
  });

  it('marks the current entry from the parsed route', () => {
    expect(current(navItems(route('#/'), true))).toEqual(['book']);
    expect(current(navItems(route('#/shopping'), true))).toEqual(['shopping']);
    expect(current(navItems(route('#/planner'), true))).toEqual(['planner']);
    expect(current(navItems(route('#/advisor'), true))).toEqual(['advisor']);
  });

  it("keeps the entry current on the section's own sub-routes (a list, a week, adding a recipe)", () => {
    expect(current(navItems(route(`#/shopping/${ID}`), true))).toEqual(['shopping']);
    expect(current(navItems(route(`#/shopping/add/${ID}`), true))).toEqual(['shopping']);
    expect(current(navItems(route('#/planner/2026-W46'), true))).toEqual(['planner']);
  });

  it('marks nothing on pages that belong to no entry, yet still shows the bar', () => {
    for (const hash of [`#/recipe/${ID}`, '#/trash', '#/categories', '#/family', '#/book', '#/shabbat', '#/account', '#/usage']) {
      const items = navItems(route(hash), true);
      expect(items, hash).not.toBeNull();
      expect(current(items), hash).toEqual([]);
    }
  });

  it('is not fooled by hashes that merely look like a section', () => {
    // The route parser decides: an unknown path is notFound, so there is no bar and no "current".
    expect(navItems(route('#/shopping-list'), true)).toBeNull();
    expect(navItems(route('#/advisors'), true)).toBeNull();
    expect(navItems(route('#/planner/2026-W99'), true)).toBeNull();
  });

  it('is hidden where a page owns the screen: cook mode, both editors, the import, an invite', () => {
    for (const hash of [`#/recipe/${ID}/cook`, '#/recipe/new', `#/recipe/${ID}/edit`, `#/recipe/${ID}/layout`, '#/import', `#/invite/${ID}/${ID}`]) {
      expect(navItems(route(hash), true), hash).toBeNull();
    }
  });

  it('is hidden on the public pages outside the signed-in shell', () => {
    for (const hash of ['#/demo', `#/demo/recipe/${ID}`, '#/calculators', '#/help', '#/privacy', '#/terms', '#/ai', '#/accessibility']) {
      expect(navItems(route(hash), true), hash).toBeNull();
    }
  });
});
