import { describe, expect, it } from 'vitest';
import { profileBasis } from '../model/profile';
import { EMPTY_CONTENT, parseRecipe, type Recipe, type RecipeContent } from '../model/recipe';
import type { OptionItem } from '../model/options';
import { EMPTY_FILTER, activeFilterCount, activeRatingsFilterCount, filterRecipes, hasActiveFilter, toggle, toggleRating, type RecipeFilter } from './filter';

const O = {
  soups: 'oS0uP4mN8bV2cX6zL1kJ',
  mains: 'oM4iN2bV8cX6zL1kJ0qW',
  iraqi: 'oIr7aQ1wE3rT5yU9iO0p',
  vegan: 'oV3gAn7Hy1Tr5Ew9Qa2S',
  vegetarian: 'oVg8Tr2Lk4Jh6Gf1Ds3A',
  shabbatEve: 'oSh1Ev4Rt7Yu0Io3Pa6S',
  passover: 'oPs5Ov8Er1Ty4Ui7Op0A',
};
const occasionItems: OptionItem[] = [
  { id: O.shabbatEve, label: 'ערב שבת', normLabel: 'ערב שבת', order: 1000, systemKey: 'shabbat-eve', archived: false },
  { id: O.passover, label: 'פֶּסַח', normLabel: 'פסח', order: 2000, systemKey: 'passover', archived: false },
];

let n = 0;
function recipe(c: Partial<RecipeContent>, extra: Record<string, unknown> = {}): Recipe {
  n += 1;
  return parseRecipe(`r${n}xxxxxxxxxxxxxxxxx`, { ...EMPTY_CONTENT, title: `מתכון ${n}`, ...c, ...extra });
}

const kubbeh = recipe({ title: 'מרק קובה סלק', courseIds: [O.soups], cuisineIds: [O.iraqi], kashrut: 'meat', occasionIds: [O.shabbatEve] });
const lentils = recipe({ title: 'מרק עדשים', courseIds: [O.soups], dietIds: [O.vegan, O.vegetarian], kashrut: 'parve' });
const chraime = recipe({ title: 'חריימה', courseIds: [O.mains], kashrut: 'parve', passover: 'kosherForPassover' });
const rice = recipe({ title: 'אורז עם שעועית', courseIds: [O.mains], kashrut: 'parve', passover: 'containsKitniyot' });
const matzaBrei = recipe({ title: 'מצה בריי', occasionIds: [O.passover], kashrut: 'dairy' });
const trashed = recipe({ title: 'מרק שנמחק', courseIds: [O.soups] }, { deletedAt: { toDate: () => new Date() } });
const all = [kubbeh, lentils, chraime, rice, matzaBrei, trashed];

const ctx = { occasions: occasionItems, kitniyotOnPassover: false };
const f = (p: Partial<RecipeFilter>): RecipeFilter => ({ ...EMPTY_FILTER, ...p });
const titles = (rs: Recipe[]) => rs.map((r) => r.title);

describe('filterRecipes', () => {
  it('hides the trash and returns everything else with no filter', () => {
    expect(titles(filterRecipes(all, EMPTY_FILTER, ctx))).toEqual(titles([kubbeh, lentils, chraime, rice, matzaBrei]));
  });
  it('ORs values within one axis and ANDs across axes', () => {
    expect(titles(filterRecipes(all, f({ courseIds: [O.soups, O.mains] }), ctx))).toHaveLength(4);
    expect(titles(filterRecipes(all, f({ courseIds: [O.soups], kashrut: ['parve'] }), ctx))).toEqual(['מרק עדשים']);
    expect(titles(filterRecipes(all, f({ courseIds: [O.soups], cuisineIds: [O.iraqi], kashrut: ['meat'], occasionIds: [O.shabbatEve] }), ctx))).toEqual([
      'מרק קובה סלק',
    ]);
  });
  it('filters by diet ("vegan only")', () => {
    expect(titles(filterRecipes(all, f({ dietIds: [O.vegan] }), ctx))).toEqual(['מרק עדשים']);
  });
  it('Passover: tagged or marked kosher; kitniyot only when the family allows them', () => {
    const p = f({ occasionIds: [O.passover] });
    expect(titles(filterRecipes(all, p, ctx))).toEqual(['חריימה', 'מצה בריי']);
    expect(titles(filterRecipes(all, p, { ...ctx, kitniyotOnPassover: true }))).toEqual(['חריימה', 'אורז עם שעועית', 'מצה בריי']);
  });
  it('a recipe tagged Passover but marked "not for Passover" or kitniyot (not allowed) is left out', () => {
    const odd = recipe({ title: 'סתירה', occasionIds: [O.passover], passover: 'containsKitniyot' });
    expect(titles(filterRecipes([odd], f({ occasionIds: [O.passover] }), ctx))).toEqual([]);
  });
  it('matches the title text ignoring niqqud and final letters', () => {
    expect(titles(filterRecipes(all, f({ text: 'מָרָק' }), ctx))).toEqual(['מרק קובה סלק', 'מרק עדשים']);
    expect(titles(filterRecipes(all, f({ text: '   ' }), ctx))).toHaveLength(5);
    expect(filterRecipes(all, f({ text: 'א'.repeat(300) }), ctx)).toEqual([]);
  });
  it('works when the occasion list has no Passover item', () => {
    expect(titles(filterRecipes(all, f({ occasionIds: [O.passover] }), { occasions: [], kitniyotOnPassover: false }))).toEqual(['מצה בריי']);
  });
});

describe('filter helpers', () => {
  it('toggles values and counts active filters', () => {
    const a = toggle(EMPTY_FILTER, 'courseIds', O.soups);
    expect(a.courseIds).toEqual([O.soups]);
    expect(toggle(a, 'courseIds', O.soups).courseIds).toEqual([]);
    expect(activeFilterCount(f({ courseIds: [O.soups], kashrut: ['meat', 'dairy'], text: 'x' }))).toBe(3);
  });
});

describe('favourites (UX B3)', () => {
  const fav = (...rs: Recipe[]) => ({ ...ctx, favorites: rs.map((r) => r.id) });
  const on = f({ favoritesOnly: true });

  it('off by default: the favourites list changes nothing', () => {
    expect(titles(filterRecipes(all, EMPTY_FILTER, fav(kubbeh)))).toEqual(titles([kubbeh, lentils, chraime, rice, matzaBrei]));
  });
  it('on: only recipes whose id is in my favourites, in the list order', () => {
    expect(titles(filterRecipes(all, on, fav(rice, kubbeh)))).toEqual(titles([kubbeh, rice]));
  });
  it('on with no favourites (or none loaded yet) shows nothing', () => {
    expect(filterRecipes(all, on, fav())).toEqual([]);
    expect(filterRecipes(all, on, ctx)).toEqual([]);
  });
  it('a favourite that is in the trash, or no longer exists, never appears', () => {
    expect(titles(filterRecipes(all, on, { ...ctx, favorites: [trashed.id, 'rGoneForever0000000x', lentils.id] }))).toEqual(['מרק עדשים']);
  });
  it('combines with a text query and the other axes (AND)', () => {
    const favorites = fav(kubbeh, lentils, chraime);
    expect(titles(filterRecipes(all, f({ favoritesOnly: true, text: 'מרק' }), favorites))).toEqual(['מרק קובה סלק', 'מרק עדשים']);
    expect(titles(filterRecipes(all, f({ favoritesOnly: true, text: 'עדשים' }), favorites))).toEqual(['מרק עדשים']);
    expect(filterRecipes(all, f({ favoritesOnly: true, text: 'מצה' }), favorites)).toEqual([]); // matches the text but is not a favourite
    expect(titles(filterRecipes(all, f({ favoritesOnly: true, kashrut: ['parve'] }), favorites))).toEqual(['מרק עדשים', 'חריימה']);
    expect(titles(filterRecipes(all, f({ favoritesOnly: true, courseIds: [O.mains] }), favorites))).toEqual(['חריימה']);
  });
  it('is not counted in the filter panel badge (the chip sits outside the panel), but toggles back off', () => {
    expect(activeFilterCount(f({ favoritesOnly: true }))).toBe(0);
    expect(hasActiveFilter(f({ favoritesOnly: true }))).toBe(true);
    expect(hasActiveFilter(EMPTY_FILTER)).toBe(false);
    expect(hasActiveFilter(f({ courseIds: [O.soups] }))).toBe(true);
  });
});

describe('ratings filters (difficulty, total time, kids, spice, without an allergen)', () => {
  const profile = (over: Record<string, unknown>) => ({
    difficulty: null,
    kidsCanHelp: null,
    waitMin: null,
    spice: null,
    freezable: null,
    allergens: [],
    equipment: [],
    clarity: null,
    manual: [],
    basis: 'k3x9q2m7a1',
    ...over,
  });
  /** A recipe with ratings the AI made for exactly this content (basis = the content's), unless `basis` says otherwise. */
  const rated = (c: Partial<RecipeContent>, over: Record<string, unknown>): Recipe => {
    const bare = recipe(c);
    return parseRecipe(bare.id, { ...EMPTY_CONTENT, ...c, title: bare.title, profile: profile({ basis: 'basis' in over ? over.basis : profileBasis(bare), ...over }) });
  };
  const cake = rated({ title: 'עוגת שוקולד מהירה', prepMin: 10, cookMin: 20 }, { difficulty: 1, kidsCanHelp: true, spice: 0, allergens: ['gluten', 'eggs', 'dairy'] });
  const cholent = rated({ title: 'חמין שבת', prepMin: 30, cookMin: 600 }, { difficulty: 2, kidsCanHelp: false, spice: 1, allergens: ['gluten'] });
  const schug = rated({ title: 'סחוג חריף', prepMin: 15, cookMin: null }, { difficulty: 3, kidsCanHelp: false, spice: 3, allergens: [] });
  const quick = rated({ title: 'סלט ירקות', prepMin: 15, cookMin: 15 }, { difficulty: 1, kidsCanHelp: true, spice: 0, allergens: [] });
  // Rated by hand but the allergens were never filled in (basis null, "allergens" not in manual): unknown, not "none".
  const handMade = rated({ title: 'פשטידה ידנית', prepMin: 20, cookMin: 40 }, { difficulty: 2, basis: null, manual: ['difficulty'] });
  // Allergens set by hand, the list is empty on purpose: a known "none".
  const handNone = rated({ title: 'מים וסוכר', prepMin: 5, cookMin: null }, { basis: null, manual: ['allergens'], allergens: [] });
  const unrated = recipe({ title: 'מתכון ישן בלי מדדים', prepMin: 10, cookMin: 10 });
  const noTimes = rated({ title: 'בלי זמנים' }, { difficulty: 1, allergens: [] });
  const book = [cake, cholent, schug, quick, handMade, handNone, unrated, noTimes];
  const run = (p: Partial<RecipeFilter>) => titles(filterRecipes(book, f(p), ctx));

  it('difficulty: any of the chosen levels; recipes without a profile or a level are left out', () => {
    expect(run({ difficulty: [1] })).toEqual(titles([cake, quick, noTimes]));
    expect(run({ difficulty: [2, 3] })).toEqual(titles([cholent, schug, handMade]));
    expect(run({ difficulty: [1, 2, 3] })).not.toContain('מתכון ישן בלי מדדים');
  });

  it('kids can help: only a yes (a no, unknown and no profile are left out)', () => {
    expect(run({ kidsCanHelp: true })).toEqual(titles([cake, quick]));
  });

  it('spice: any of the chosen levels, unknown left out', () => {
    expect(run({ spice: [0] })).toEqual(titles([cake, quick]));
    expect(run({ spice: [2, 3] })).toEqual(['סחוג חריף']);
  });

  it('total time is prep + cook: up to 30, up to an hour, longer; unknown times are left out', () => {
    expect(run({ time: ['upTo30'] })).toEqual(titles([cake, schug, quick, handNone, unrated]));
    expect(run({ time: ['upTo60'] })).toEqual(titles([cake, schug, quick, handMade, handNone, unrated]));
    expect(run({ time: ['longer'] })).toEqual(['חמין שבת']);
    // The boundary itself: exactly 30 is "up to 30", exactly 60 is "up to an hour".
    expect(run({ time: ['upTo30'] })).toContain('סלט ירקות');
    const sixty = recipe({ title: 'שעה בדיוק', prepMin: 20, cookMin: 40 });
    expect(titles(filterRecipes([sixty], f({ time: ['upTo60'] }), ctx))).toEqual(['שעה בדיוק']);
    expect(titles(filterRecipes([sixty], f({ time: ['longer'] }), ctx))).toEqual([]);
    expect(run({ time: ['upTo30', 'upTo60', 'longer'] })).not.toContain('בלי זמנים');
  });

  it('waiting time is not part of the total (cook 600 stays long, a profile waitMin changes nothing)', () => {
    const rises = rated({ title: 'לחם', prepMin: 10, cookMin: 20 }, { waitMin: 600, allergens: ['gluten'] });
    expect(titles(filterRecipes([rises], f({ time: ['upTo30'] }), ctx))).toEqual(['לחם']);
  });

  it('without an allergen: unknown is NOT safe, so recipes without a profile (or with an unfilled list) are left out', () => {
    expect(run({ withoutAllergens: ['gluten'] })).toEqual(titles([schug, quick, handNone, noTimes]));
    expect(run({ withoutAllergens: ['gluten'] })).not.toContain('מתכון ישן בלי מדדים');
    expect(run({ withoutAllergens: ['gluten'] })).not.toContain('פשטידה ידנית');
  });

  it('an AI estimate made for other ingredients (stale) is not safe either, unless the allergens were set by hand', () => {
    const staleAi = rated({ title: 'עוגה שהשתנתה' , servings: 6 }, { allergens: [], basis: 'old0basis1' });
    const staleButByHand = rated({ title: 'עוגה שבדקתי' , servings: 6 }, { allergens: [], basis: 'old0basis1', manual: ['allergens'] });
    expect(titles(filterRecipes([staleAi, staleButByHand], f({ withoutAllergens: ['gluten'] }), ctx))).toEqual(['עוגה שבדקתי']);
  });

  it('without several allergens: none of them may be present', () => {
    expect(run({ withoutAllergens: ['gluten', 'eggs'] })).toEqual(titles([schug, quick, handNone, noTimes]));
    expect(run({ withoutAllergens: ['dairy', 'peanuts'] })).toEqual(titles([cholent, schug, quick, handNone, noTimes]));
  });

  it('combines with each other and with the tag axes (AND)', () => {
    expect(run({ difficulty: [1], time: ['upTo30'], kidsCanHelp: true, withoutAllergens: ['peanuts'] })).toEqual(titles([cake, quick]));
    expect(run({ difficulty: [1], withoutAllergens: ['gluten'] })).toEqual(titles([quick, noTimes]));
  });

  it('counts each ratings group once in the panel badge and clears with the rest', () => {
    expect(activeFilterCount(f({ difficulty: [1, 2], time: ['upTo30'], kidsCanHelp: true, spice: [0], withoutAllergens: ['gluten', 'eggs'] }))).toBe(5);
    expect(hasActiveFilter(f({ kidsCanHelp: true }))).toBe(true);
    expect(toggleRating(EMPTY_FILTER, 'difficulty', 2).difficulty).toEqual([2]);
    expect(toggleRating(f({ difficulty: [2] }), 'difficulty', 2).difficulty).toEqual([]);
    expect(toggleRating(EMPTY_FILTER, 'withoutAllergens', 'sesame').withoutAllergens).toEqual(['sesame']);
    expect(activeRatingsFilterCount(EMPTY_FILTER)).toBe(0);
  });

  it('with no ratings filter on, recipes without a profile are not touched', () => {
    expect(run({})).toContain('מתכון ישן בלי מדדים');
  });
});
