import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { DEFAULT_PROTEIN_G, NO_FILTERS, autoPlan, dietConflicts, mulberry32, proteinPerServingG, readAutoPrefs, replaceCells, suitableRecipes, swapCell, targetCells, type AutoPlanInput } from './autoPlan';
import { DAYS, cellKey, type Cells } from './week';

// Generated-looking ids, as Firestore makes them: meals and tags are matched by id, never by label.
const M_BREAKFAST = 'Qm3vT8kLp2Wx9Rb4Zc1N';
const M_LUNCH = 'Hd7sY2nQe5Uj8Kf3Va6P';
const M_DINNER = 'Lw4cX9mBr1Gt6Ez8Ns2D';
const M_TEN = 'Pk2aJ7vNw4Ty9Lq5Rc8M'; // a family's own "ארוחת עשר", hidden from the planner
const MEALS: OptionItem[] = [
  { id: M_BREAKFAST, label: 'ארוחת בוקר', normLabel: 'ארוחת בוקר', order: 1, systemKey: 'breakfast', archived: false },
  { id: M_TEN, label: 'ארוחת עשר', normLabel: 'ארוחת עשר', order: 2, systemKey: null, archived: false, hidden: true },
  { id: M_LUNCH, label: 'ארוחת צהריים', normLabel: 'ארוחת צהריים', order: 3, systemKey: 'lunch', archived: false },
  { id: M_DINNER, label: 'ארוחת ערב', normLabel: 'ארוחת ערב', order: 4, systemKey: 'dinner', archived: false },
];

const C_MAIN = 'cRs8Lk2Mq9Vb3Xn7Hp4T'; // עיקריות
const C_SOUP = 'cYt5Wd1Fg8Jz6Ua2Ke9Q'; // מרקים
const D_VEGAN = 'dNh3Bp7Cx2Lm9Qr5Ws1E'; // טבעוני
const D_GF = 'dGf6Tk4Zy8Vn1Pa3Mc7R'; // ללא גלוטן
const I_CHICKEN = 'iCk9Hn2Ls7Wq4Bx1Ty6U';
const I_BEEF = 'iBf3Rv8Mz5Kd2Jp7Ga4S';
const I_FISH = 'iFs7Qc1Xe6Nw9Lh3Vb8Y';

let n = 0;
function recipe(title: string, over: Partial<Recipe> = {}): Recipe {
  n += 1;
  return {
    ...EMPTY_CONTENT,
    id: `rX${String(n).padStart(3, '0')}aB7kQ2mZ9pL4vT`,
    title,
    source: MANUAL_SOURCE,
    createdBy: 'uOwner8sK2',
    updatedBy: 'uOwner8sK2',
    version: 1,
    schemaVersion: 2,
    createdAt: new Date(2026, 0, n),
    updatedAt: null,
    deletedAt: null,
    deletedBy: null,
    layout: null,
    parentRecipeId: null,
    versionLabel: '',
    createdAtRaw: null,
    ...over,
  };
}

const input = (recipes: Recipe[], over: Partial<AutoPlanInput> = {}): AutoPlanInput => ({
  recipes,
  cells: {},
  targets: [cellKey('sun', M_DINNER), cellKey('mon', M_DINNER), cellKey('tue', M_DINNER)],
  filters: NO_FILTERS,
  recent: [],
  seed: 42,
  ...over,
});

const picked = (p: Record<string, string>) => Object.values(p);

describe('targetCells', () => {
  it('days × meals in day order, plus Shabbat lunch; hidden and archived meals never', () => {
    expect(targetCells(['fri', 'sun', 'sat'], [M_DINNER, M_TEN], true, MEALS)).toEqual([
      cellKey('sun', M_DINNER),
      cellKey('fri', M_DINNER),
      cellKey('sat', M_LUNCH),
      cellKey('sat', M_DINNER),
    ]);
  });
  it('no Shabbat lunch when Saturday is not chosen or it is switched off; no duplicate when lunch is chosen', () => {
    expect(targetCells(['sun'], [M_DINNER], true, MEALS)).toEqual([cellKey('sun', M_DINNER)]);
    expect(targetCells(['sat'], [M_DINNER], false, MEALS)).toEqual([cellKey('sat', M_DINNER)]);
    expect(targetCells(['sat'], [M_LUNCH, M_DINNER], true, MEALS)).toEqual([cellKey('sat', M_LUNCH), cellKey('sat', M_DINNER)]);
  });
});

describe('suitableRecipes', () => {
  it('max total time: prep + cook; a recipe with no time passes unless "only with known time"', () => {
    const quick = recipe('שקשוקה', { prepMin: 10, cookMin: 15 });
    const slow = recipe('חמין', { prepMin: 30, cookMin: 600 });
    const half = recipe('סלט קיסר', { prepMin: 20, cookMin: null });
    const none = recipe('עוף בתנור של סבתא');
    const ids = (f: Parameters<typeof suitableRecipes>[1]) => suitableRecipes([quick, slow, half, none], f).map((r) => r.title);
    expect(ids({ ...NO_FILTERS, maxTotalMin: 30 })).toEqual(['שקשוקה', 'סלט קיסר', 'עוף בתנור של סבתא']);
    expect(ids({ ...NO_FILTERS, maxTotalMin: 30, knownTimeOnly: true })).toEqual(['שקשוקה', 'סלט קיסר']);
    expect(ids({ ...NO_FILTERS, knownTimeOnly: true })).toEqual(['שקשוקה', 'חמין', 'סלט קיסר']);
  });
  it('tags by option id: any chosen course, every chosen diet', () => {
    const soup = recipe('מרק עדשים', { courseIds: [C_SOUP], dietIds: [D_VEGAN, D_GF] });
    const main = recipe('קציצות ברוטב', { courseIds: [C_MAIN], dietIds: [D_GF] });
    const veganMain = recipe('מג׳דרה', { courseIds: [C_MAIN], dietIds: [D_VEGAN] });
    const all = [soup, main, veganMain];
    const titles = (tags: AutoPlanInput['filters']['tags']) => suitableRecipes(all, { ...NO_FILTERS, tags }).map((r) => r.title);
    expect(titles({ course: [C_MAIN, C_SOUP] })).toEqual(['מרק עדשים', 'קציצות ברוטב', 'מג׳דרה']);
    expect(titles({ course: [C_MAIN] })).toEqual(['קציצות ברוטב', 'מג׳דרה']);
    expect(titles({ diet: [D_VEGAN, D_GF] })).toEqual(['מרק עדשים']);
    expect(titles({ course: [C_MAIN], diet: [D_VEGAN] })).toEqual(['מג׳דרה']);
  });
  it('never a recipe in the trash', () => {
    const gone = recipe('פשטידה שנמחקה', { deletedAt: new Date(2026, 10, 1) });
    expect(suitableRecipes([gone], NO_FILTERS)).toEqual([]);
  });
});

describe('autoPlan', () => {
  it('is deterministic for a seed, and another seed can give another week', () => {
    const book = Array.from({ length: 12 }, (_, i) => recipe(`מתכון ${i + 1} של אמא`));
    const a = autoPlan(input(book, { seed: 7 }));
    expect(autoPlan(input(book, { seed: 7 })).proposal).toEqual(a.proposal);
    const others = [1, 2, 3, 4, 5].map((seed) => JSON.stringify(autoPlan(input(book, { seed })).proposal));
    expect(others.some((o) => o !== JSON.stringify(a.proposal))).toBe(true);
    expect(mulberry32(1)()).toBe(mulberry32(1)());
  });

  it('fills only empty cells and never repeats a recipe that is already in the week', () => {
    const a = recipe('פסטה ברוטב עגבניות');
    const b = recipe('שניצל');
    const c = recipe('אורז עם אפונה');
    const cells: Cells = { [cellKey('sun', M_DINNER)]: [a.id], [cellKey('sat', M_LUNCH)]: [b.id] };
    const res = autoPlan(input([a, b, c], { cells }));
    expect(Object.keys(res.proposal)).toEqual([cellKey('mon', M_DINNER)]);
    expect(res.proposal[cellKey('mon', M_DINNER)]).toBe(c.id);
    expect(res.shortage).toBe(1); // Tuesday stays empty: only one recipe is left
    expect(res.suitable).toBe(1);
  });

  it('no recipe twice in the same week', () => {
    const book = Array.from({ length: 7 }, (_, i) => recipe(`תבשיל ${i + 1}`));
    const targets = DAYS.map((d) => cellKey(d, M_DINNER));
    const res = autoPlan(input(book, { targets }));
    expect(picked(res.proposal)).toHaveLength(7);
    expect(new Set(picked(res.proposal)).size).toBe(7);
    expect(res.shortage).toBe(0);
  });

  it('avoids the recipes of the previous two weeks while there are others, then uses them', () => {
    const fresh1 = recipe('מוסקה');
    const fresh2 = recipe('לזניה');
    const old1 = recipe('קוסקוס');
    const old2 = recipe('חריימה');
    const recent = [old1.id, old2.id];
    for (const seed of [1, 2, 3, 4]) {
      const two = autoPlan(input([old1, fresh1, old2, fresh2], { recent, seed, targets: [cellKey('sun', M_DINNER), cellKey('mon', M_DINNER)] }));
      expect(new Set(picked(two.proposal))).toEqual(new Set([fresh1.id, fresh2.id]));
    }
    const three = autoPlan(input([old1, fresh1, old2, fresh2], { recent }));
    expect(picked(three.proposal)).toHaveLength(3);
    expect(three.shortage).toBe(0);
  });

  it('keeps one recipe per version group, and a group already in the week is not used again', () => {
    const root = recipe('עוגת שמרים');
    const v1 = recipe('עוגת שמרים', { parentRecipeId: root.id, versionLabel: 'הגרסה של סבתא' });
    const v2 = recipe('עוגת שמרים', { parentRecipeId: root.id, versionLabel: 'בלי סוכר' });
    const other = recipe('פאי תפוחים');
    const res = autoPlan(input([root, v1, v2, other]));
    expect(picked(res.proposal)).toHaveLength(2);
    expect(res.suitable).toBe(2);
    expect(res.shortage).toBe(1);
    const inWeek = autoPlan(input([root, v1, v2, other], { cells: { [cellKey('thu', M_DINNER)]: [v1.id] } }));
    expect(picked(inWeek.proposal)).toEqual([other.id]);
  });

  it('a recent version counts for its whole group', () => {
    const root = recipe('מרק עוף');
    const v1 = recipe('מרק עוף', { parentRecipeId: root.id, versionLabel: 'עם קניידלעך' });
    const other = recipe('מרק כתום');
    const res = autoPlan(input([root, v1, other], { recent: [v1.id], targets: [cellKey('sun', M_DINNER)] }));
    expect(picked(res.proposal)).toEqual([other.id]);
  });

  it('spreads the main ingredients', () => {
    const book = [
      recipe('עוף בלימון', { mainIngredientIds: [I_CHICKEN] }),
      recipe('שניצל עוף', { mainIngredientIds: [I_CHICKEN] }),
      recipe('פרגיות על האש', { mainIngredientIds: [I_CHICKEN] }),
      recipe('צלי בקר', { mainIngredientIds: [I_BEEF] }),
      recipe('קציצות בקר', { mainIngredientIds: [I_BEEF] }),
      recipe('דג מרוקאי', { mainIngredientIds: [I_FISH] }),
      recipe('סלמון בתנור', { mainIngredientIds: [I_FISH] }),
    ];
    const ing = new Map(book.map((r) => [r.id, r.mainIngredientIds[0]]));
    for (const seed of [3, 11, 99]) {
      const res = autoPlan(input(book, { seed }));
      expect(new Set(picked(res.proposal).map((id) => ing.get(id)))).toEqual(new Set([I_CHICKEN, I_BEEF, I_FISH]));
    }
    // A chicken dinner already in the week counts too.
    const cells: Cells = { [cellKey('wed', M_DINNER)]: [book[0]?.id ?? ''] };
    const res = autoPlan(input(book, { cells, targets: [cellKey('sun', M_DINNER), cellKey('mon', M_DINNER)] }));
    expect(picked(res.proposal).map((id) => ing.get(id))).not.toContain(I_CHICKEN);
  });

  it('reports a shortage when there are fewer suitable recipes than cells', () => {
    const book = [recipe('ספגטי', { prepMin: 5, cookMin: 10 }), recipe('חמין', { prepMin: 30, cookMin: 600 }), recipe('אורז', { prepMin: 5, cookMin: 20 })];
    const res = autoPlan(input(book, { filters: { ...NO_FILTERS, maxTotalMin: 30 }, targets: DAYS.map((d) => cellKey(d, M_DINNER)) }));
    expect(picked(res.proposal)).toHaveLength(2);
    expect(res.suitable).toBe(2);
    expect(res.shortage).toBe(5);
  });

  it('an empty book proposes nothing', () => {
    const res = autoPlan(input([]));
    expect(res.proposal).toEqual({});
    expect(res.suitable).toBe(0);
    expect(res.shortage).toBe(3);
  });

  it('stays within the 84 meals of a week', () => {
    const many = Array.from({ length: 200 }, (_, i) => recipe(`מתכון ${i}`));
    const mealIds = Array.from({ length: 12 }, (_, i) => `mealGen${String(i).padStart(2, '0')}xY7`);
    const cells: Cells = {};
    let k = 0;
    for (const d of DAYS) for (const m of mealIds) if (k++ < 83) cells[cellKey(d, m)] = [many[k]?.id ?? ''];
    const targets = [cellKey('sat', mealIds[11] ?? ''), cellKey('sun', M_DINNER), cellKey('mon', M_DINNER)];
    const res = autoPlan(input(many, { cells, targets }));
    expect(picked(res.proposal)).toHaveLength(1);
    expect(res.noRoom).toBe(2);
    expect(res.shortage).toBe(0);
  });
});

describe('swapCell', () => {
  it('gives the next different candidate, never one in another cell or already tried, and cycles at the end', () => {
    const book = [recipe('א'), recipe('ב'), recipe('ג'), recipe('ד')];
    const inp = input(book, { targets: [cellKey('sun', M_DINNER), cellKey('mon', M_DINNER)] });
    const { proposal } = autoPlan(inp);
    const sun = cellKey('sun', M_DINNER);
    const mon = proposal[cellKey('mon', M_DINNER)];
    const first = proposal[sun] ?? '';
    const s1 = swapCell(inp, proposal, sun, []);
    expect(s1?.id).toBeDefined();
    expect([first, mon]).not.toContain(s1?.id);
    expect(s1?.restart).toBe(false);
    const s2 = swapCell(inp, { ...proposal, [sun]: s1?.id ?? '' }, sun, [first]);
    expect([first, mon, s1?.id]).not.toContain(s2?.id);
    // All four seen: it starts over with the ones tried, still never the current one or Monday's.
    const s3 = swapCell(inp, { ...proposal, [sun]: s2?.id ?? '' }, sun, [first, s1?.id ?? '']);
    expect(s3?.restart).toBe(true);
    expect([s2?.id, mon]).not.toContain(s3?.id);
  });
  it('null when there is no other recipe', () => {
    const only = recipe('קובה');
    const inp = input([only], { targets: [cellKey('sun', M_DINNER)] });
    const { proposal } = autoPlan(inp);
    expect(swapCell(inp, proposal, cellKey('sun', M_DINNER), [])).toBeNull();
  });
});

describe('readAutoPrefs', () => {
  it('reads saved prefs leniently and drops what is not shaped right', () => {
    expect(readAutoPrefs(null)).toBeNull();
    expect(readAutoPrefs('{oops')).toBeNull();
    const p = readAutoPrefs(JSON.stringify({ days: ['sun', 'xyz', 'fri'], mealIds: [M_DINNER, 5], shabbatLunch: false, maxTotalMin: 45, knownTimeOnly: true, tags: { diet: [D_VEGAN, '<b>'], evil: ['x'] } }));
    expect(p).toEqual({ days: ['sun', 'fri'], mealIds: [M_DINNER], shabbatLunch: false, filters: { maxTotalMin: 45, knownTimeOnly: true, tags: { diet: [D_VEGAN] }, proteinMinG: DEFAULT_PROTEIN_G } });
  });

  it('the protein target: 20 g when never saved, null when switched off, a sane number otherwise', () => {
    expect(readAutoPrefs(JSON.stringify({}))?.filters.proteinMinG).toBe(20);
    expect(readAutoPrefs(JSON.stringify({ proteinMinG: null }))?.filters.proteinMinG).toBeNull();
    expect(readAutoPrefs(JSON.stringify({ proteinMinG: 32.6 }))?.filters.proteinMinG).toBe(33);
    expect(readAutoPrefs(JSON.stringify({ proteinMinG: -4 }))?.filters.proteinMinG).toBe(20);
    expect(readAutoPrefs(JSON.stringify({ proteinMinG: 'הרבה' }))?.filters.proteinMinG).toBe(20);
  });
});

// ---- feature 3 of FEATURE_PLAN_BATCH2: every dish matches the diet filters, and enough protein ----

const D_VEGETARIAN = 'dVg2Hs8Kc4Xp1Rm7Tn3W';
const D_LACTOSE = 'dLx5Qw9Bn3Ty7Fe2Mz8K';
const DIETS: OptionItem[] = [
  { id: D_VEGAN, label: 'טבעוני', normLabel: 'טבעוני', order: 1, systemKey: 'vegan', archived: false },
  { id: D_VEGETARIAN, label: 'צמחוני', normLabel: 'צמחוני', order: 2, systemKey: 'vegetarian', archived: false },
  { id: D_GF, label: 'ללא גלוטן', normLabel: 'ללא גלוטן', order: 3, systemKey: 'gluten-free', archived: false },
  { id: D_LACTOSE, label: 'ללא לקטוז', normLabel: 'ללא לקטוז', order: 4, systemKey: 'lactose-free', archived: false },
];

let ing = 0;
const items = (...names: string[]) => [
  {
    id: `gR${String(++ing).padStart(4, '0')}kP3sW8xN2qZ`,
    title: '',
    items: names.map((name) => ({ id: `iT${String(++ing).padStart(4, '0')}mL6vB1cH9yQ`, qty: 1, unitId: null, name, note: '' })),
  },
];
const withNutrition = (proteinG: number, servings: number): Partial<Recipe> => ({ servings, nutrition: { calories: 400 * servings, proteinG, carbsG: 30 * servings, fatG: 10 * servings } });

describe('dietConflicts', () => {
  it('vegan: no meat, fish, dairy, egg or honey ingredient, and not marked meat or dairy', () => {
    const vegan = new Set(['vegan']);
    expect(dietConflicts(recipe('קארי ירקות', { ingredientGroups: items('חזה עוף', 'חלב קוקוס') }), vegan)).toEqual(['טבעוני: מכיל חזה עוף']);
    expect(dietConflicts(recipe('שקשוקה', { ingredientGroups: items('עגבניות', '4 ביצים') }), vegan)).toEqual(['טבעוני: מכיל 4 ביצים']);
    expect(dietConflicts(recipe('עוגת דבש', { ingredientGroups: items('קמח', 'דבש') }), vegan)).toEqual(['טבעוני: מכיל דבש']);
    expect(dietConflicts(recipe('מרק עדשים', { kashrut: 'meat', ingredientGroups: items('עדשים כתומות', 'גזר') }), vegan)).toEqual(['טבעוני: מסומן בשרי']);
    expect(dietConflicts(recipe('מרק עדשים', { kashrut: 'parve', ingredientGroups: items('עדשים כתומות', 'גזר', 'חלב סויה') }), vegan)).toEqual([]);
  });

  it('vegetarian: no meat or fish, not marked meat; dairy and eggs are fine', () => {
    const veg = new Set(['vegetarian']);
    expect(dietConflicts(recipe('פסטה טונה', { ingredientGroups: items('פסטה', 'טונה במים') }), veg)).toEqual(['צמחוני: מכיל טונה במים']);
    expect(dietConflicts(recipe('פשטידה', { kashrut: 'dairy', ingredientGroups: items('ביצים', 'גבינה צהובה') }), veg)).toEqual([]);
    expect(dietConflicts(recipe('אורז', { kashrut: 'meat', ingredientGroups: items('אורז') }), veg)).toEqual(['צמחוני: מסומן בשרי']);
  });

  it('gluten-free and lactose-free as far as the dictionary knows; "ללא גלוטן" products and unknown names pass', () => {
    expect(dietConflicts(recipe('קציצות', { ingredientGroups: items('פירורי לחם', 'קמח ללא גלוטן') }), new Set(['gluten-free']))).toEqual(['ללא גלוטן: מכיל פירורי לחם']);
    expect(dietConflicts(recipe('לביבות', { ingredientGroups: items('קמח אורז', 'פסטה ללא גלוטן', 'קמח') }), new Set(['gluten-free']))).toEqual(['ללא גלוטן: מכיל קמח']);
    expect(dietConflicts(recipe('פנקייק', { ingredientGroups: items('חלב ללא לקטוז', 'שמנת מתוקה') }), new Set(['lactose-free']))).toEqual(['ללא לקטוז: מכיל שמנת מתוקה']);
    expect(dietConflicts(recipe('תבשיל סבתא', { ingredientGroups: items('תערובת סודית של סבתא רחל') }), new Set(['vegan', 'gluten-free']))).toEqual([]);
  });

  it('an optional ingredient does not exclude (it can be left out); a blank line is ignored', () => {
    const r = recipe('סלט', { ingredientGroups: [{ id: 'gOpt1aB2cD3eF4gH5iJ6', title: '', items: [{ id: 'iOpt1aB2cD3eF4gH5iJ6', qty: null, unitId: null, name: 'פרמזן לפיזור', note: '', optional: true }, { id: 'iOpt2aB2cD3eF4gH5iJ6', qty: null, unitId: null, name: '   ', note: '' }] }] });
    expect(dietConflicts(r, new Set(['vegan']))).toEqual([]);
  });
});

describe('autoPlan with diets', () => {
  it('a recipe tagged vegan that holds עוף, ביצים or is marked meat is never proposed, and is listed with the reason', () => {
    const chicken = recipe('"טבעוני" עם עוף', { dietIds: [D_VEGAN], ingredientGroups: items('שוקי עוף', 'אורז') });
    const eggs = recipe('חביתת ירק', { dietIds: [D_VEGAN], ingredientGroups: items('3 ביצים', 'פטרוזיליה') });
    const meatMarked = recipe('מג׳דרה', { dietIds: [D_VEGAN], kashrut: 'meat', ingredientGroups: items('עדשים', 'אורז') });
    const ok = recipe('מג׳דרה טבעונית', { dietIds: [D_VEGAN], kashrut: 'parve', ingredientGroups: items('עדשים', 'אורז', 'בצל') });
    const r = autoPlan(input([chicken, eggs, meatMarked, ok], { diets: DIETS, filters: { ...NO_FILTERS, tags: { diet: [D_VEGAN] } } }));
    expect(Object.values(r.proposal)).toEqual([ok.id]);
    expect(r.suitable).toBe(1);
    expect(r.shortage).toBe(2);
    expect(r.excluded).toEqual([
      { id: chicken.id, reasons: ['טבעוני: מכיל שוקי עוף'] },
      { id: eggs.id, reasons: ['טבעוני: מכיל 3 ביצים'] },
      { id: meatMarked.id, reasons: ['טבעוני: מסומן בשרי'] },
    ]);
  });

  it('versions: a meat original is left out but its vegan version is proposed (and the original is not listed)', () => {
    const original = recipe('צ׳ילי', { dietIds: [D_VEGAN], ingredientGroups: items('בשר טחון', 'שעועית אדומה') });
    const version = recipe('צ׳ילי (גרסה טבעונית)', { parentRecipeId: original.id, dietIds: [D_VEGAN], ingredientGroups: items('טופו', 'שעועית אדומה') });
    const r = autoPlan(input([original, version], { diets: DIETS, targets: [cellKey('sun', M_DINNER)], filters: { ...NO_FILTERS, tags: { diet: [D_VEGAN] } } }));
    expect(r.proposal).toEqual({ [cellKey('sun', M_DINNER)]: version.id });
    expect(r.excluded).toEqual([]);
  });

  it('without the diet option list (old callers) only the tags count', () => {
    const chicken = recipe('עוף בתנור', { dietIds: [D_VEGAN], ingredientGroups: items('עוף שלם') });
    expect(suitableRecipes([chicken], { ...NO_FILTERS, tags: { diet: [D_VEGAN] } })).toHaveLength(1);
    expect(suitableRecipes([chicken], { ...NO_FILTERS, tags: { diet: [D_VEGAN] } }, DIETS)).toHaveLength(0);
  });

  it('AI-rejected recipes (banned) are left out like the others', () => {
    const a = recipe('סלט עדשים');
    const b = recipe('מרק ירקות');
    const r = autoPlan(input([a, b], { targets: [cellKey('sun', M_DINNER)], banned: [a.id] }));
    expect(r.proposal).toEqual({ [cellKey('sun', M_DINNER)]: b.id });
  });
});

describe('protein for lunch and dinner', () => {
  it('per serving from the whole-dish nutrition; unknown without nutrition or servings', () => {
    expect(proteinPerServingG(recipe('עוף', withNutrition(96, 4)))).toBe(24);
    expect(proteinPerServingG(recipe('עוף', { nutrition: { calories: 900, proteinG: 80, carbsG: 0, fatG: 30 } }))).toBeNull();
    expect(proteinPerServingG(recipe('עוף'))).toBeNull();
  });

  it('dinner cells get the recipes that reach the target first, then unknown, then low; breakfast does not care', () => {
    const low = recipe('סלט ירוק', withNutrition(12, 4)); // 3 g a serving
    const unknown = recipe('מרק של סבתא');
    const high = recipe('חזה עוף בגריל', withNutrition(120, 4)); // 30 g
    const mid = recipe('תבשיל חומוס', withNutrition(88, 4)); // 22 g
    const targets = [cellKey('sun', M_BREAKFAST), cellKey('sun', M_DINNER), cellKey('mon', M_DINNER), cellKey('tue', M_DINNER)];
    for (const seed of [1, 2, 3, 42]) {
      const r = autoPlan(input([low, unknown, high, mid], { meals: MEALS, targets, seed, filters: { ...NO_FILTERS, proteinMinG: 20 } }));
      expect(new Set([r.proposal[cellKey('sun', M_DINNER)], r.proposal[cellKey('mon', M_DINNER)]])).toEqual(new Set([high.id, mid.id]));
      expect(r.proposal[cellKey('tue', M_DINNER)]).toBe(unknown.id);
      expect(r.proposal[cellKey('sun', M_BREAKFAST)]).toBe(low.id);
      // The proposal keeps the week's order (day, then meal), whatever order the cells were filled in.
      expect(Object.keys(r.proposal)).toEqual(targets);
    }
  });

  it('with no target (null) the protein does not steer the choice', () => {
    const low = recipe('סלט ירוק', withNutrition(12, 4));
    const high = recipe('חזה עוף בגריל', withNutrition(120, 4));
    const picks = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => autoPlan(input([low, high], { meals: MEALS, targets: [cellKey('sun', M_DINNER)], seed })).proposal[cellKey('sun', M_DINNER)]));
    expect(picks).toEqual(new Set([low.id, high.id]));
  });
});

describe('replaceCells', () => {
  it('replaces the given cells from the remaining recipes, leaving a cell empty when nothing is left', () => {
    const a = recipe('אורז ירוק');
    const b = recipe('מרק כתום');
    const c = recipe('פשטידת תרד');
    const inp = input([a, b, c], { targets: [cellKey('sun', M_DINNER), cellKey('mon', M_DINNER)] });
    const first = { [cellKey('sun', M_DINNER)]: a.id, [cellKey('mon', M_DINNER)]: b.id };
    const next = replaceCells({ ...inp, banned: [a.id] }, first, [cellKey('sun', M_DINNER)]);
    expect(next).toEqual({ [cellKey('sun', M_DINNER)]: c.id, [cellKey('mon', M_DINNER)]: b.id });
    const none = replaceCells({ ...inp, banned: [a.id, b.id, c.id] }, first, [cellKey('sun', M_DINNER), cellKey('mon', M_DINNER)]);
    expect(none).toEqual({});
  });
});
