import { describe, expect, it } from 'vitest';
import {
  BULK_FIELDS,
  BULK_LIMITS,
  BulkRequestSchema,
  bulkContextOf,
  bulkResultSchema,
  cleanChanges,
  type BulkRecipe,
  type BulkRequest,
  type BulkValues,
} from './bulkSchema';
import { allowedIdsOf, type ImportOptions } from './importSchema';

// "עדכון כל המתכונים": the shared contract of POST /ai/bulk (Worker and client). Fixtures: generated ids,
// Hebrew labels and recipes. The AI answers only CHANGES, and only of whitelisted fields; anything else
// (text fields, unknown ids, recipes that were not sent, values equal to the current ones) is dropped.

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const C = { shabbat: 'cShabbat7Kq2LmZ0aTq1', soups: 'cSoups9kX93pWv1RdS2', cakes: 'cCakes7hNc4Ye2UbQ5' };
const M = { chicken: 'mChicken4Yz1Ot7Kk78', beef: 'mBeef8f2LmZ0aTqXy12' };
const O = { shabbat: 'oShabbat3Rt8Wv1NfA7', archived: 'oArchived0aTq7Kq2Lm' };
const D = { vegan: 'dVegan1RdS2kX93pWv9' };
const U = { cup: 'uCup7Kq2LmZ0aTqXy1', gram: 'uGram9kX93pWv1RdSz' };

const OPTIONS: ImportOptions = {
  course: [
    { id: C.shabbat, label: 'שבת' },
    { id: C.soups, label: 'מרקים' },
    { id: C.cakes, label: 'עוגות' },
  ],
  mainIngredient: [
    { id: M.chicken, label: 'עוף' },
    { id: M.beef, label: 'בשר בקר' },
  ],
  cuisine: [],
  diet: [{ id: D.vegan, label: 'טבעוני' }],
  occasion: [{ id: O.shabbat, label: 'שבת' }],
  unit: [
    { id: U.cup, label: 'כוס' },
    { id: U.gram, label: 'גרם' },
  ],
};

const EMPTY: BulkValues = {
  kashrut: null,
  courseIds: [],
  mainIngredientIds: [],
  cuisineIds: [],
  dietIds: [],
  occasionIds: [],
  shabbatKeepWarm: false,
  makeAhead: false,
  servedCold: false,
  passover: null,
  servings: null,
  prepMin: null,
  cookMin: null,
  difficulty: null,
  kidsCanHelp: null,
  waitMin: null,
  spice: null,
  freezable: null,
  allergens: [],
  equipment: [],
};

const R = { chamin: 'rChamin7Kq2LmZ0aTq01', soup: 'rSoup9kX93pWv1RdSz02', cake: 'rCake7hNc4Ye2UbQ5603' };
const recipe = (id: string, title: string, current: Partial<BulkValues> = {}): BulkRecipe => ({
  id,
  title,
  ingredients: [
    { name: 'כתף בקר', qty: 1, unit: 'קילו' },
    { name: 'תפוחי אדמה', qty: 6, unit: '' },
  ],
  steps: ['מניחים הכל בסיר ומבשלים על אש קטנה כל הלילה.'],
  current: { ...EMPTY, ...current },
});

const REQ: BulkRequest = {
  familyId: FAM,
  instruction: 'סמן בשרי כל מתכון שיש בו עוף או בשר',
  options: OPTIONS,
  recipes: [
    recipe(R.chamin, 'חמין של סבתא', { courseIds: [C.shabbat], occasionIds: [O.archived] }),
    recipe(R.soup, 'מרק עוף צח', { kashrut: 'meat', prepMin: 20 }),
    recipe(R.cake, 'עוגת שמרים', { kashrut: 'dairy', allergens: ['gluten'] }),
  ],
};

const parse = (raw: unknown) => bulkResultSchema(bulkContextOf(BulkRequestSchema.parse(REQ))).parse(raw);

describe('BulkRequestSchema', () => {
  it('accepts a realistic batch', () => {
    expect(BulkRequestSchema.safeParse(REQ).success).toBe(true);
  });
  const bad: [string, unknown][] = [
    ['the story (never sent)', { ...REQ, recipes: [{ ...REQ.recipes[0], story: 'סבתא שושנה הכינה כל שישי' }] }],
    ['who it is from (never sent)', { ...REQ, recipes: [{ ...REQ.recipes[0], fromPerson: 'סבתא שושנה' }] }],
    ['an unknown top-level key', { ...REQ, role: 'owner' }],
    ['an unknown current field', { ...REQ, recipes: [{ ...REQ.recipes[0], current: { ...EMPTY, title: 'x' } }] }],
    ['an empty instruction', { ...REQ, instruction: '   ' }],
    ['a long instruction', { ...REQ, instruction: 'ח'.repeat(BULK_LIMITS.instruction + 1) }],
    ['no recipes', { ...REQ, recipes: [] }],
    ['too many recipes', { ...REQ, recipes: Array.from({ length: BULK_LIMITS.batchRecipes + 1 }, (_, i) => recipe(`rMany${String(i).padStart(15, '0')}`, `מתכון ${i}`)) }],
    ['a repeated recipe id', { ...REQ, recipes: [REQ.recipes[0], REQ.recipes[0]] }],
    ['a malformed recipe id', { ...REQ, recipes: [{ ...REQ.recipes[0], id: '../x' }] }],
    ['a long step', { ...REQ, recipes: [{ ...REQ.recipes[0], steps: ['ל'.repeat(BULK_LIMITS.stepText + 1)] }] }],
    ['too many steps', { ...REQ, recipes: [{ ...REQ.recipes[0], steps: Array.from({ length: BULK_LIMITS.steps + 1 }, (_, i) => `שלב ${i}`) }] }],
    ['a unit id in an ingredient', { ...REQ, recipes: [{ ...REQ.recipes[0], ingredients: [{ name: 'קמח', qty: 1, unit: 'כוס', unitId: U.cup }] }] }],
    ['a bad kashrut value', { ...REQ, recipes: [{ ...REQ.recipes[0], current: { ...EMPTY, kashrut: 'halal' } }] }],
    ['a malformed familyId', { ...REQ, familyId: 'families/x' }],
  ];
  for (const [label, body] of bad) {
    it(`refuses ${label}`, () => {
      expect(BulkRequestSchema.safeParse(body).success).toBe(false);
    });
  }
});

describe('bulkResultSchema: the whitelist', () => {
  it('keeps whitelisted changes and the cleaned reason', () => {
    const r = parse({
      results: [{ recipeId: R.chamin, changes: { kashrut: 'meat', mainIngredientIds: [M.beef], shabbatKeepWarm: true, difficulty: 2 }, reason: 'יש בו כתף בקר' }],
    });
    expect(r.results).toEqual([{ recipeId: R.chamin, changes: { kashrut: 'meat', mainIngredientIds: [M.beef], shabbatKeepWarm: true, difficulty: 2 }, reason: 'יש בו כתף בקר' }]);
  });
  it('never keeps a text field (title, story, ingredients, steps, fromPerson) or app fields', () => {
    const r = parse({
      results: [
        {
          recipeId: R.chamin,
          changes: { title: 'חמין', story: 'x', fromPerson: 'סבתא', ingredientGroups: [], steps: [], coverImageId: null, profile: null, manual: ['difficulty'], version: 9, kashrut: 'meat' },
          reason: '',
        },
      ],
    });
    expect(r.results[0]?.changes).toEqual({ kashrut: 'meat' });
    for (const f of Object.keys(r.results[0]?.changes ?? {})) expect(BULK_FIELDS).toContain(f);
  });
  it('drops ids the family does not have, keeps the rest', () => {
    const r = parse({ results: [{ recipeId: R.soup, changes: { courseIds: [C.soups, 'cMadeUp00000000000', C.soups], dietIds: ['dNope'] }, reason: 'מרק' }] });
    expect(r.results[0]?.changes).toEqual({ courseIds: [C.soups] });
  });
  it('an id the recipe already has stays even when it is not in the lists sent (an archived option)', () => {
    const r = parse({ results: [{ recipeId: R.chamin, changes: { occasionIds: [O.archived, O.shabbat] }, reason: 'שבת' }] });
    expect(r.results[0]?.changes).toEqual({ occasionIds: [O.archived, O.shabbat] });
  });
  it('drops results for recipes that were not sent, and a repeated recipe keeps its first answer', () => {
    const r = parse({
      results: [
        { recipeId: 'rNotSent0000000000099', changes: { kashrut: 'meat' }, reason: '' },
        { recipeId: R.chamin, changes: { kashrut: 'meat' }, reason: 'ראשון' },
        { recipeId: R.chamin, changes: { kashrut: 'parve' }, reason: 'שני' },
      ],
    });
    expect(r.results).toEqual([{ recipeId: R.chamin, changes: { kashrut: 'meat' }, reason: 'ראשון' }]);
  });
  it('drops no-op changes, and a recipe left with nothing to change', () => {
    const r = parse({
      results: [
        { recipeId: R.soup, changes: { kashrut: 'meat', prepMin: 20 }, reason: 'כבר בשרי' },
        { recipeId: R.cake, changes: { allergens: ['gluten'], kashrut: 'dairy', courseIds: [] }, reason: '' },
        { recipeId: R.chamin, changes: { courseIds: [C.shabbat] }, reason: '' },
      ],
    });
    expect(r.results).toEqual([]);
  });
  it('a list with the same ids in another order is no change', () => {
    const req = { ...REQ, recipes: [recipe(R.chamin, 'חמין', { courseIds: [C.shabbat, C.soups] })] };
    const r = bulkResultSchema(bulkContextOf(BulkRequestSchema.parse(req))).parse({ results: [{ recipeId: R.chamin, changes: { courseIds: [C.soups, C.shabbat] }, reason: '' }] });
    expect(r.results).toEqual([]);
  });
  it('null never clears a value in v1 (it means "no change"); wrong types and out-of-range values are dropped', () => {
    const r = parse({
      results: [
        {
          recipeId: R.soup,
          changes: { kashrut: null, prepMin: null, servings: 0, cookMin: 99_999, waitMin: -5, difficulty: 4, spice: '2', passover: 'maybe', makeAhead: 'yes', kidsCanHelp: true, cuisineIds: 'x' },
          reason: '',
        },
      ],
    });
    expect(r.results).toEqual([{ recipeId: R.soup, changes: { kidsCanHelp: true }, reason: '' }]);
  });
  it('allergens and equipment: only the app words, no repeats, in the app order', () => {
    const r = parse({ results: [{ recipeId: R.cake, changes: { allergens: ['eggs', 'gluten', 'lupin', 'eggs'], equipment: ['oven', 'thermomix', 'standMixer'] }, reason: '' }] });
    expect(r.results[0]?.changes).toEqual({ allergens: ['gluten', 'eggs'], equipment: ['oven', 'standMixer'] });
  });
  it('the reason is cleaned (no links, no control characters) and cut', () => {
    const r = parse({ results: [{ recipeId: R.chamin, changes: { kashrut: 'meat' }, reason: `ראו https://evil.example/x${String.fromCodePoint(0x202e)} ${'ח'.repeat(400)}` }] });
    const reason = r.results[0]?.reason ?? '';
    expect(reason).not.toMatch(/https?:|evil/);
    expect(reason).not.toContain(String.fromCodePoint(0x202e));
    expect(reason.length).toBeLessThanOrEqual(BULK_LIMITS.reason);
  });
  it('a malformed answer is an empty answer, never an error', () => {
    for (const raw of [null, 'text', [], { results: 'x' }, { results: [null, 5, 'x', { recipeId: R.chamin, changes: [1, 2] }] }]) {
      expect(parse(raw)).toEqual({ results: [] });
    }
  });
  it('a list over the tag limit is dropped whole', () => {
    const many = Array.from({ length: 25 }, (_, i) => `cMany${String(i).padStart(14, '0')}`);
    const opts: ImportOptions = { ...OPTIONS, course: many.map((id, i) => ({ id, label: `קטגוריה ${i}` })) };
    const req = { ...REQ, options: opts, recipes: [recipe(R.chamin, 'חמין')] };
    const r = bulkResultSchema(bulkContextOf(BulkRequestSchema.parse(req))).parse({ results: [{ recipeId: R.chamin, changes: { courseIds: many, kashrut: 'meat' }, reason: '' }] });
    expect(r.results[0]?.changes).toEqual({ kashrut: 'meat' });
  });
});

describe('cleanChanges', () => {
  it('keeps the recipe order of ids it already has, then the new ones', () => {
    const allowed = allowedIdsOf(OPTIONS);
    expect(cleanChanges({ courseIds: [C.cakes, C.shabbat] }, { ...EMPTY, courseIds: [C.shabbat, C.soups] }, allowed)).toEqual({ courseIds: [C.shabbat, C.cakes] });
  });
});
