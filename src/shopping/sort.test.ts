import { afterEach, describe, expect, it } from 'vitest';
import type { ShoppingItem } from './merge';
import { SHOPPING_SORT_KEY, groupByRecipe, readShoppingSort, recipeStrip, sortAlphabetical, sortRecent, writeShoppingSort } from './sort';

// ReciMe-style ways to read the list (FEATURE_PLAN_RECIME.md, row 3): by recipe, A–Z (Hebrew order)
// and most recently added, plus the strip of recipes the list is for. Ids are generated, as stored.

const R_SHAKSHUKA = 'rQ7mZ2kLp9xWv3Nb8TsA';
const R_CHALLAH = 'rB4hN8cY2eUb6Ls0Qj5D';
const R_PURGED = 'rX0purgedRecipe00001';

const item = (id: string, name: string, fromRecipeIds: string[], addedAtMs: number | null = 1_000): ShoppingItem => ({
  id,
  name,
  qty: null,
  unitId: null,
  aisleId: null,
  checked: false,
  fromRecipeIds,
  addedBy: 'uDana60qJr8LsPz6',
  addedAtMs,
});

const titles: Record<string, string> = { [R_SHAKSHUKA]: 'שקשוקה של שבת', [R_CHALLAH]: 'חלה מתוקה של סבתא' };
const titleOf = (id: string) => titles[id] ?? null;

describe('groupByRecipe', () => {
  it('groups by the first recipe, recipes in Hebrew order, manual items last; an item of several recipes says where else', () => {
    const items = [
      item('i1', 'עגבניות', [R_SHAKSHUKA]),
      item('i2', 'ביצים', [R_SHAKSHUKA, R_CHALLAH]),
      item('i3', 'קמח לבן', [R_CHALLAH]),
      item('i4', 'נייר אפייה', []),
    ];
    const groups = groupByRecipe(items, titleOf);
    expect(groups.map((g) => g.title)).toEqual(['חלה מתוקה של סבתא', 'שקשוקה של שבת', 'נוסף ידנית']);
    expect(groups[1]?.items.map((x) => x.item.name)).toEqual(['ביצים', 'עגבניות']);
    expect(groups[1]?.items.find((x) => x.item.id === 'i2')?.alsoIn).toEqual(['חלה מתוקה של סבתא']);
    expect(groups[0]?.items.map((x) => x.item.name)).toEqual(['קמח לבן']);
    expect(groups[2]?.recipeId).toBeNull();
  });

  it('a recipe deleted for good is named "מתכון שנמחק", and only the first known recipe owns the item', () => {
    const groups = groupByRecipe([item('i1', 'שמן זית', [R_PURGED]), item('i2', 'מלח', [R_PURGED, R_SHAKSHUKA])], titleOf);
    expect(groups.map((g) => g.title)).toEqual(['שקשוקה של שבת', 'מתכון שנמחק']);
    expect(groups[0]?.items[0]?.alsoIn).toEqual([]);
  });

  it('an empty list has no groups', () => {
    expect(groupByRecipe([], titleOf)).toEqual([]);
  });
});

describe('sortAlphabetical and sortRecent', () => {
  it('A–Z in Hebrew order, numbers and Latin kept stable', () => {
    const out = sortAlphabetical([item('a', 'תפוחי אדמה', []), item('b', 'אורז', []), item('c', 'בצל', []), item('d', 'אורז', [])]);
    expect(out.map((x) => x.name)).toEqual(['אורז', 'אורז', 'בצל', 'תפוחי אדמה']);
  });
  it('most recent first; an item still waiting for the server time is the newest', () => {
    const out = sortRecent([item('a', 'חלב', [], 1_000), item('b', 'גבינה לבנה', [], null), item('c', 'לחם', [], 5_000)]);
    expect(out.map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('recipeStrip', () => {
  it('the recipes the list is for, once each, in list order, without recipes deleted for good', () => {
    const strip = recipeStrip([item('i1', 'עגבניות', [R_SHAKSHUKA]), item('i2', 'ביצים', [R_SHAKSHUKA, R_CHALLAH]), item('i3', 'שמן', [R_PURGED])], titleOf);
    expect(strip).toEqual([
      { id: R_SHAKSHUKA, title: 'שקשוקה של שבת' },
      { id: R_CHALLAH, title: 'חלה מתוקה של סבתא' },
    ]);
  });
});

describe('the chosen sort is remembered on the device', () => {
  afterEach(() => window.localStorage.clear());
  it('defaults to aisle, keeps a valid choice, ignores junk', () => {
    expect(readShoppingSort()).toBe('aisle');
    writeShoppingSort('recipe');
    expect(readShoppingSort()).toBe('recipe');
    window.localStorage.setItem(SHOPPING_SORT_KEY, 'everything');
    expect(readShoppingSort()).toBe('aisle');
  });
});
