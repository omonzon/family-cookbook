import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Ingredient, type Recipe } from '../model/recipe';
import { seedItems, type OptionItem } from '../model/options';
import { aisleIdFor, aisleKeyFor, collectLines, combine, groupByAisle, ingredientKey, isPlainWater, linesFromRecipes, mergeIntoList, type ShoppingItem } from './merge';

// Shopping list merging (Phase 6). Option items get generated ids, as in Firestore: the code
// finds units and aisles by systemKey only.
const gen = (list: 'unit' | 'aisle') => seedItems(list).map((s, i): OptionItem => ({ id: `${list[0]}X${i}k${(i * 7919).toString(36)}Qz`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
const UNITS = gen('unit');
const AISLES = gen('aisle');
const u = (key: string) => UNITS.find((x) => x.systemKey === key)?.id ?? 'missing';
const a = (key: string) => AISLES.find((x) => x.systemKey === key)?.id ?? 'missing';

const ing = (name: string, qty: number | null, unit: string | null, note = ''): Ingredient => ({ id: `i${name.length}${qty}`, qty, unitId: unit ? u(unit) : null, name, note });
function recipe(id: string, servings: number | null, items: Ingredient[]): Recipe {
  return {
    ...EMPTY_CONTENT,
    id,
    title: id,
    servings,
    ingredientGroups: [{ id: 'g1', title: '', items }],
    source: MANUAL_SOURCE,
    createdBy: 'uA',
    updatedBy: 'uA',
    version: 1,
    schemaVersion: 2,
    createdAt: null,
    updatedAt: null,
    deletedAt: null,
    deletedBy: null,
    layout: null,
    parentRecipeId: null,
    versionLabel: '',
    createdAtRaw: null,
  };
}

const challah = recipe('rChallah0000000000', 2, [ing('קמח לבן', 2, 'cup'), ing('סוכר', 2, 'tbsp'), ing('ביצים', 2, 'piece'), ing('מלח', null, 'to-taste')]);
const cake = recipe('rCake0000000000000', 10, [ing('קמח', 500, 'g'), ing('סוכר', 1, 'cup'), ing('ביצה', 3, 'piece'), ing('שמן', 0.5, 'cup'), ing('תבלין סודי של דודה', 1, 'tsp')]);

describe('which ingredient, which aisle (by dictionary and systemKey, never by label)', () => {
  it('same dictionary entry → same key; unknown names by normalised name', () => {
    expect(ingredientKey('קמח לבן')).toBe(ingredientKey('קֶמַח'));
    expect(ingredientKey('ביצים')).toBe(ingredientKey('ביצה'));
    expect(ingredientKey('קמח מלא')).not.toBe(ingredientKey('קמח'));
    expect(ingredientKey('תבלין סודי של דודה')).toMatch(/^name:/);
  });
  it('aisles by dictionary entry, then by animal class; unknown → null', () => {
    expect(aisleKeyFor('עגבניות שרי')).toBe('produce');
    expect(aisleKeyFor('חזה עוף')).toBe('meat');
    expect(aisleKeyFor('גבינה בולגרית')).toBe('dairy');
    expect(aisleKeyFor('ביצים')).toBe('dairy');
    expect(aisleKeyFor('קמח')).toBe('baking');
    expect(aisleKeyFor('גלידה')).toBe('frozen');
    expect(aisleKeyFor('תבלין סודי של דודה')).toBeNull();
    expect(aisleIdFor('אורז', AISLES)).toBe(a('dry'));
    // A renamed aisle still works (systemKey), an archived one is not used.
    const renamed = AISLES.map((x) => (x.systemKey === 'dry' ? { ...x, label: 'מזווה' } : x));
    expect(aisleIdFor('אורז', renamed)).toBe(a('dry'));
    expect(aisleIdFor('אורז', AISLES.map((x) => (x.systemKey === 'dry' ? { ...x, archived: true } : x)))).toBeNull();
  });
});

describe('combining amounts', () => {
  it('same unit adds up; to-taste adds nothing', () => {
    expect(combine({ name: 'סוכר', qty: 2, unitId: u('tbsp') }, { qty: 1, unitId: u('tbsp') }, UNITS)).toEqual({ qty: 3, unitId: u('tbsp') });
    expect(combine({ name: 'מלח', qty: null, unitId: u('to-taste') }, { qty: 1, unitId: u('tsp') }, UNITS)).toEqual({ qty: 1, unitId: u('tsp') });
    expect(combine({ name: 'מלח', qty: null, unitId: null }, { qty: null, unitId: null }, UNITS)).toEqual({ qty: null, unitId: null });
  });
  it('volume with volume (Israeli cup 240 ml), in the most readable measure', () => {
    expect(combine({ name: 'סוכר', qty: 1, unitId: u('cup') }, { qty: 4, unitId: u('tbsp') }, UNITS)).toEqual({ qty: 1.25, unitId: u('cup') });
    expect(combine({ name: 'חלב', qty: 1, unitId: u('l') }, { qty: 500, unitId: u('ml') }, UNITS)).toEqual({ qty: 1.5, unitId: u('l') });
  });
  it('mass with mass, kg from 1000 g', () => {
    expect(combine({ name: 'קמח', qty: 800, unitId: u('g') }, { qty: 0.5, unitId: u('kg') }, UNITS)).toEqual({ qty: 1.3, unitId: u('kg') });
  });
  it('cups with grams through the dictionary density; pieces never mix with grams', () => {
    const c = combine({ name: 'קמח', qty: 500, unitId: u('g') }, { qty: 2, unitId: u('cup') }, UNITS);
    expect(c?.unitId).toBe(u('g'));
    expect(c?.qty).toBeGreaterThan(700);
    expect(c?.qty).toBeLessThan(800);
    expect(combine({ name: 'ביצים', qty: 2, unitId: u('piece') }, { qty: 100, unitId: u('g') }, UNITS)).toBeNull();
    expect(combine({ name: 'תבלין סודי', qty: 1, unitId: u('cup') }, { qty: 100, unitId: u('g') }, UNITS)).toBeNull();
  });
});

describe('recipes → one merged, scaled list', () => {
  it('two recipes: flour (cups + grams), sugar (tbsp + cup) and eggs merge; servings scale', () => {
    const lines = linesFromRecipes([{ recipe: challah, servings: 4 }, { recipe: cake, servings: 10 }], UNITS, AISLES);
    const by = (name: string) => lines.find((l) => ingredientKey(l.name) === ingredientKey(name));
    // Challah doubled (2 → 4 servings): 4 cups flour (≈ 560 g) + 500 g = about 1.06 kg.
    expect(by('קמח')?.unitId).toBe(u('kg'));
    expect(by('קמח')?.qty).toBeGreaterThan(1);
    expect(by('קמח')?.fromRecipeIds).toEqual([challah.id, cake.id]);
    expect(by('קמח')?.aisleId).toBe(a('baking'));
    // 4 tbsp + 1 cup = 1¼ cups.
    expect(by('סוכר')).toMatchObject({ qty: 1.25, unitId: u('cup') });
    // 4 eggs + 3 eggs.
    expect(by('ביצים')).toMatchObject({ qty: 7, unitId: u('piece'), aisleId: a('dairy') });
    expect(by('תבלין סודי של דודה')).toMatchObject({ qty: 1, aisleId: null });
    expect(lines).toHaveLength(6);
  });
  it('a recipe without servings keeps its amounts; long names are cut to 120', () => {
    const r = recipe('rNoServ00000000000', null, [ing('א'.repeat(150), 3, 'piece')]);
    const [line] = linesFromRecipes([{ recipe: r, servings: 6 }], UNITS, AISLES);
    expect(line?.qty).toBe(3);
    expect(line?.name).toHaveLength(120);
  });
});

describe('adding to a list that already has items', () => {
  const item = (o: Partial<ShoppingItem>): ShoppingItem => ({ id: 'iFlour', name: 'קמח', qty: 1, unitId: u('kg'), aisleId: a('baking'), checked: false, fromRecipeIds: ['rOld00000000000000'], addedBy: 'uA', ...o });
  it('grows an unchecked item of the same ingredient; checked ones ("already have") are left alone', () => {
    const lines = linesFromRecipes([{ recipe: cake, servings: 10 }], UNITS, AISLES);
    const plan = mergeIntoList([item({}), item({ id: 'iEggs', name: 'ביצים', qty: 6, unitId: u('piece'), checked: true })], lines, UNITS);
    expect(plan.updates).toEqual([{ id: 'iFlour', qty: 1.5, unitId: u('kg'), fromRecipeIds: ['rOld00000000000000', cake.id] }]);
    expect(plan.creates.map((c) => c.name)).toEqual(['סוכר', 'ביצה', 'שמן', 'תבלין סודי של דודה']);
  });
});

describe('display order', () => {
  it('by the family aisle order, unknown aisle last, names A–Z inside', () => {
    const items = [
      { name: 'עגבניות', aisleId: a('produce') },
      { name: 'משהו', aisleId: null },
      { name: 'אורז', aisleId: a('dry') },
      { name: 'בצל', aisleId: a('produce') },
      { name: 'ישן', aisleId: 'aDeleted0000000000' },
    ];
    const groups = groupByAisle(items, AISLES);
    expect(groups.map((g) => g.aisleId)).toEqual([a('produce'), a('dry'), null]);
    expect(groups[0]?.items.map((i) => i.name)).toEqual(['בצל', 'עגבניות']);
    expect(groups[2]?.items.map((i) => i.name)).toEqual(['ישן', 'משהו']);
  });
});

describe('water is not shopping', () => {
  const soup = recipe('rSoup000000000000', 4, [
    ing('מים', 2, 'l'),
    ing('מים רותחים', 1, 'cup'),
    ing('מי ברז', null, null),
    ing('מים קרים', 3, 'tbsp'),
    ing('מים חמים לפי הצורך', null, null),
    ing('מי ורדים', 1, 'tbsp'),
    ing('מי סודה', 1, 'cup'),
    ing('מי קוקוס', 1, 'cup'),
    ing('עגבניות', 3, 'piece'),
    ing('פרחי כרוב במים', 1, 'piece'),
  ]);
  it('plain water, boiling water and tap water are left out and counted', () => {
    const { lines, waterSkipped } = collectLines([{ recipe: soup, servings: 4 }], UNITS, AISLES);
    expect(waterSkipped).toBe(5);
    expect(lines.map((l) => l.name)).toEqual(['מי ורדים', 'מי סודה', 'מי קוקוס', 'עגבניות', 'פרחי כרוב במים']);
  });
  it('rose water, soda water and coconut water are products: they stay', () => {
    expect(isPlainWater('מי ורדים')).toBe(false);
    expect(isPlainWater('מי סודה')).toBe(false);
    expect(isPlainWater('מי קוקוס')).toBe(false);
    expect(isPlainWater('קוביות קרח')).toBe(false);
    expect(isPlainWater('תירס במים')).toBe(false);
    expect(isPlainWater('מים')).toBe(true);
    expect(isPlainWater('  מים רותחים ')).toBe(true);
    expect(isPlainWater('מים (פושרים)')).toBe(true);
    expect(isPlainWater('')).toBe(false);
  });
  it('linesFromRecipes returns the same lines, and a recipe of only water adds nothing', () => {
    expect(linesFromRecipes([{ recipe: soup, servings: 4 }], UNITS, AISLES)).toHaveLength(5);
    const onlyWater = recipe('rWater00000000000', 2, [ing('מים', 1, 'l'), ing('מים רותחים', null, null)]);
    expect(collectLines([{ recipe: onlyWater, servings: 2 }], UNITS, AISLES)).toEqual({ lines: [], waterSkipped: 2 });
  });
});

describe('lemon juice becomes lemons', () => {
  const salad = recipe('rSalad0000000000', 2, [ing('מיץ מלימון אחד', null, null), ing('לימון', 1, 'piece'), ing('מיץ לימון טרי', 2, 'tbsp'), ing('מיץ לימון בבקבוק', 3, 'tbsp'), ing('גרידה מלימון אחד', null, null)]);
  it('juice, zest and the fruit itself add up as pieces of one "לימון" line; bottled juice stays as written', () => {
    const lines = linesFromRecipes([{ recipe: salad, servings: 2 }], UNITS, AISLES);
    const lemon = lines.find((l) => l.name === 'לימון');
    expect(lemon).toMatchObject({ qty: 4, unitId: u('piece'), aisleId: a('produce'), fromRecipeIds: [salad.id] });
    expect(lines.find((l) => l.name === 'מיץ לימון בבקבוק')).toMatchObject({ qty: 3, unitId: u('tbsp') });
    expect(lines).toHaveLength(2);
  });
  it('doubling the servings doubles the written count, the piece and the spoons', () => {
    const lemon = linesFromRecipes([{ recipe: salad, servings: 4 }], UNITS, AISLES).find((l) => l.name === 'לימון');
    // 2 + 2 (piece) + 2 (4 tbsp = 60 ml) + 2 (zest of two) = 8
    expect(lemon?.qty).toBe(8);
  });
  it('a list without a piece unit still gets the count', () => {
    const noPiece = UNITS.filter((x) => x.systemKey !== 'piece');
    const lines = linesFromRecipes([{ recipe: recipe('rJuice0000000000', 1, [ing('מיץ מ-2 לימונים', null, null)]), servings: null }], noPiece, AISLES);
    expect(lines[0]).toMatchObject({ name: 'לימון', qty: 2, unitId: null });
  });
  it('lime and orange juice; "1/4 כוס מיץ תפוזים" is one orange', () => {
    const lines = linesFromRecipes([{ recipe: recipe('rDrink0000000000', 1, [ing('מיץ ליים', 2, 'tbsp'), ing('מיץ תפוזים', 0.25, 'cup')]), servings: null }], UNITS, AISLES);
    expect(lines.map((l) => [l.name, l.qty])).toEqual([['ליים', 2], ['תפוז', 1]]);
  });
  it('grows the lemons already on the list', () => {
    const existing: ShoppingItem = { id: 'iLemons', name: 'לימונים', qty: 2, unitId: u('piece'), aisleId: a('produce'), checked: false, fromRecipeIds: ['rOld00000000000000'], addedBy: 'uA' };
    const plan = mergeIntoList([existing], linesFromRecipes([{ recipe: recipe('rJuice0000000000', 1, [ing('מיץ מלימון אחד', null, null)]), servings: null }], UNITS, AISLES), UNITS);
    expect(plan.updates).toEqual([{ id: 'iLemons', qty: 3, unitId: u('piece'), fromRecipeIds: ['rOld00000000000000', 'rJuice0000000000'] }]);
    expect(plan.creates).toEqual([]);
  });
});
