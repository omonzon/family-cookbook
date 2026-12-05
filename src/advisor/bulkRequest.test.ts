import { describe, expect, it, vi } from 'vitest';
import { ImportError } from '../ai/aiError';
import { BULK_LIMITS, BulkRequestSchema, type BulkRecipe, type BulkRequest } from '../model/bulkSchema';
import type { ImportOptions } from '../model/importSchema';
import { EMPTY_PROFILE } from '../model/profile';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { bulkValuesOf, planBatches, requestBulk, toBulkRecipe } from './bulkRequest';

// The client half of "עדכון כל המתכונים": what leaves the device for each recipe, how recipes are packed into
// calls, and the call itself (checked before it leaves and again when it comes back).

const U = { cup: 'uCup7Kq2LmZ0aTqXy1', gram: 'uGram9kX93pWv1RdSz' };
const C = { shabbat: 'cShabbat7Kq2LmZ0aTq1' };
const UNITS = [
  { id: U.cup, label: 'כוס', normLabel: 'כוס', order: 0, systemKey: 'cup', archived: false },
  { id: U.gram, label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'gram', archived: false },
];

const make = (n: number, over: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: `rBulk${String(n).padStart(2, '0')}Qx7Zm4Nb1Vc0L`,
  title: `חמין של סבתא שושנה ${n}`,
  story: 'סבתא שושנה הכינה אותו כל שישי, הטלפון שלה 054-7654321',
  fromPerson: 'סבתא שושנה',
  servings: 8,
  ingredientGroups: [
    {
      id: `gBulk${n}Lp2Qx7Z`,
      title: 'לחמין',
      items: [
        { id: `iBulkA${n}Lp2Qx`, qty: 1, unitId: null, name: 'כתף בקר', note: 'מהקצב בשוק' },
        { id: `iBulkB${n}Lp2Qx`, qty: 2, unitId: U.cup, name: 'גריסים', note: '' },
        { id: `iBulkC${n}Lp2Qx`, qty: null, unitId: null, name: '   ', note: '' },
      ],
    },
  ],
  steps: [
    { id: `sBulkA${n}Lp2Qx`, text: 'מניחים הכל בסיר. לשאלות: noa@example.com', timerSec: null, imageId: null },
    { id: `sBulkB${n}Lp2Qx`, text: 'ל'.repeat(BULK_LIMITS.stepText + 50), timerSec: null, imageId: null },
  ],
  courseIds: [C.shabbat],
  source: MANUAL_SOURCE,
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 3,
  schemaVersion: 2,
  createdAt: null,
  updatedAt: null,
  deletedAt: null,
  deletedBy: null,
  layout: null,
  parentRecipeId: null,
  versionLabel: '',
  createdAtRaw: null,
  ...over,
});

const OPTIONS: ImportOptions = { course: [{ id: C.shabbat, label: 'שבת' }], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [{ id: U.cup, label: 'כוס' }] };

describe('toBulkRecipe', () => {
  it('sends the title, named ingredients with unit LABELS, short steps and the current values; never the story, the person, notes or item ids', () => {
    const b = toBulkRecipe(make(1), UNITS);
    expect(b.id).toBe(make(1).id);
    expect(b.ingredients).toEqual([
      { name: 'כתף בקר', qty: 1, unit: '' },
      { name: 'גריסים', qty: 2, unit: 'כוס' },
    ]);
    const all = JSON.stringify(b);
    for (const leak of ['סבתא שושנה הכינה', '054-7654321', 'מהקצב בשוק', 'noa@example.com', 'iBulkA1', 'sBulkA1', 'gBulk1', 'לחמין"']) expect(all).not.toContain(leak);
    expect(b.steps).toHaveLength(2);
    expect(b.steps[1]?.length).toBe(BULK_LIMITS.stepText);
    expect(b.current.courseIds).toEqual([C.shabbat]);
    expect(b.current.servings).toBe(8);
    expect(b.current.difficulty).toBeNull();
    expect(BulkRequestSchema.safeParse({ familyId: 'fA7kQ2mZ9xLp3Rt8Wv1N', instruction: 'סמן בשרי', options: OPTIONS, recipes: [b] }).success).toBe(true);
  });
  it('a recipe with ratings sends their current values', () => {
    const r = make(2, { profile: { ...EMPTY_PROFILE, difficulty: 2, allergens: ['gluten'], manual: ['difficulty'] } });
    expect(bulkValuesOf(r)).toMatchObject({ difficulty: 2, allergens: ['gluten'], kidsCanHelp: null });
  });
  it('cuts long recipes to the limits (ingredients, steps)', () => {
    const many = make(3, {
      ingredientGroups: [{ id: 'gMany', title: '', items: Array.from({ length: 90 }, (_, i) => ({ id: `iM${i}`, qty: 1, unitId: null, name: `מצרך ${i}`, note: '' })) }],
      steps: Array.from({ length: 40 }, (_, i) => ({ id: `sM${i}`, text: `שלב ${i}`, timerSec: null, imageId: null })),
    });
    const b = toBulkRecipe(many, UNITS);
    expect(b.ingredients).toHaveLength(BULK_LIMITS.ingredients);
    expect(b.steps).toHaveLength(BULK_LIMITS.steps);
  });
  it('a stored value out of the request range is sent as null (never refused for the whole batch)', () => {
    const b = toBulkRecipe(make(4, { servings: 0, prepMin: -3 }), UNITS);
    expect(b.current.servings).toBeNull();
    expect(b.current.prepMin).toBeNull();
  });
});

describe('planBatches', () => {
  const items = Array.from({ length: 34 }, (_, i) => toBulkRecipe(make(i), UNITS));
  it('at most the batch size per call, in order, nothing lost', () => {
    const batches = planBatches(items, 15, 10_000_000);
    expect(batches.map((b) => b.length)).toEqual([15, 15, 4]);
    expect(batches.flat()).toEqual(items);
  });
  it('a byte budget splits earlier; one recipe over it still goes alone', () => {
    const one = new TextEncoder().encode(JSON.stringify(items[0])).length;
    const batches = planBatches(items.slice(0, 5), 15, one * 2 + 10);
    expect(batches.map((b) => b.length)).toEqual([2, 2, 1]);
    expect(planBatches(items.slice(0, 3), 15, 10).map((b) => b.length)).toEqual([1, 1, 1]);
  });
  it('no recipes, no batches', () => {
    expect(planBatches([], 15, 1000)).toEqual([]);
  });
});

describe('requestBulk', () => {
  const recipe: BulkRecipe = toBulkRecipe(make(1), UNITS);
  const req: BulkRequest = { familyId: 'fA7kQ2mZ9xLp3Rt8Wv1N', instruction: 'סמן בשרי כל מתכון שיש בו בשר', options: OPTIONS, recipes: [recipe] };
  const deps = (answer: unknown, status = 200) => {
    const f = vi.fn(async () => new Response(JSON.stringify(answer), { status, headers: { 'Content-Type': 'application/json' } }));
    return { f, deps: { workerUrl: 'https://worker.example', getToken: async () => 'tok', fetch: f as unknown as typeof fetch } };
  };

  it('posts to /ai/bulk and cleans the answer again with the shared schema', async () => {
    const { f, deps: d } = deps({
      results: [
        { recipeId: recipe.id, changes: { kashrut: 'meat', title: 'שם חדש', courseIds: ['cUnknown0000000000', C.shabbat] }, reason: 'יש בו בשר' },
        { recipeId: 'rNotSent000000000099', changes: { kashrut: 'meat' }, reason: '' },
      ],
    });
    const r = await requestBulk(d, req);
    expect(r).toEqual({ results: [{ recipeId: recipe.id, changes: { kashrut: 'meat' }, reason: 'יש בו בשר' }] });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://worker.example/ai/bulk');
    expect(JSON.parse(String(init.body))).not.toHaveProperty('recipes.0.story');
  });
  it('an invalid request never leaves the device', async () => {
    const { f, deps: d } = deps({ results: [] });
    await expect(requestBulk(d, { ...req, instruction: '' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(requestBulk(d, { ...req, recipes: [{ ...recipe, story: 'x' } as BulkRecipe] })).rejects.toBeInstanceOf(ImportError);
    expect(f).not.toHaveBeenCalled();
  });
  it('the Worker\'s errors come back as ImportError with the code and Retry-After', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'ai_busy', message: 'busy' } }), { status: 503, headers: { 'Retry-After': '12' } }));
    await expect(requestBulk({ workerUrl: 'https://w.example', getToken: async () => 't', fetch: f as unknown as typeof fetch }, req)).rejects.toMatchObject({ code: 'ai_busy', retryAfterSec: 12 });
  });
});
