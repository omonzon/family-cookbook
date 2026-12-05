import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildIngredientsFingerprint } from '../calc/nutrition';
import { ImportError } from '../import/api';
import { NutritionRequestSchema, type NutritionRequest } from '../model/nutritionSchema';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type IngredientGroup, type Recipe, type RecipeNutrition } from '../model/recipe';
import { RecipeNutritionSchema } from '../model/recipeSchema';
import { buildNutritionRequest, canRecompute, nutritionErrorMessage, recomputedNutrition, requestNutrition, runRecompute, type RecomputeDeps } from './recompute';

const FAMILY = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const U_CUP = 'uC4p9kX93pWv1RdS1C';
const U_GRAM = 'uG7hJ5kL3mN1xQ2wE8';
const UNITS: OptionItem[] = [
  { id: U_CUP, label: 'כוס', normLabel: 'כוס', order: 1, systemKey: 'cup', archived: false },
  { id: U_GRAM, label: 'גרם', normLabel: 'גרם', order: 2, systemKey: 'g', archived: false },
];

const item = (id: string, name: string, qty: number | null, unitId: string | null, extra: { note?: string; optional?: boolean } = {}) => ({ id, name, qty, unitId, note: extra.note ?? '', ...(extra.optional ? { optional: true } : {}) });
const GROUPS: IngredientGroup[] = [
  {
    id: 'gDough7Qx2Lm9',
    title: 'לבצק',
    items: [item('iFlour3Kp8Zs1', 'קמח לבן', 2, U_CUP, { note: 'מנופה' }), item('iButter5Tr2Wq', 'חמאה', 100, U_GRAM), item('iSalt9Bn4Vc7', 'מלח', null, null)],
  },
  { id: 'gTop2Hy6Ju1Ik', title: 'לקישוט', items: [item('iSeed1Mn8Bv3', 'שומשום', 5, U_GRAM, { optional: true }), item('iBlank7Xc2Zl', '   ', 1, null)] },
];

function makeRecipe(over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id: 'rCake8mWq2Lp5Zx1Vb7N',
    title: 'עוגת שמרים של סבתא רוחמה',
    servings: 8,
    ingredientGroups: GROUPS,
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
  };
}

const VALUES = { calories: 2150, proteinG: 48.3, carbsG: 262, fatG: 92, fiberG: 9.5 };
const STALE: RecipeNutrition = { calories: 1000, proteinG: 30, carbsG: 120, fatG: 40, source: 'ai', stale: true, ingredientsFingerprint: 'old' };

describe('buildNutritionRequest: what leaves the device', () => {
  it('sends names, quantities and unit LABELS (never ids or notes), skipping optional and unnamed rows', () => {
    const req = buildNutritionRequest(FAMILY, makeRecipe(), UNITS);
    expect(req).toEqual({
      familyId: FAMILY,
      servings: 8,
      ingredients: [
        { name: 'קמח לבן', qty: 2, unit: 'כוס' },
        { name: 'חמאה', qty: 100, unit: 'גרם' },
        { name: 'מלח', qty: null, unit: '' },
      ],
      // This app understands sugar, saturated fat, sodium and cooked weight.
      extras: true,
    });
    const wire = JSON.stringify(req);
    expect(wire).not.toContain(U_CUP);
    expect(wire).not.toContain('מנופה');
    expect(wire).not.toContain('שומשום');
    expect(NutritionRequestSchema.safeParse(req).success).toBe(true);
  });
  it('servings is null when the recipe has none', () => {
    expect(buildNutritionRequest(FAMILY, makeRecipe({ servings: null }), UNITS)?.servings).toBeNull();
  });
  it('an unknown unit id becomes an empty label, not the id', () => {
    const groups = [{ id: 'g1Aa2Bb3Cc4D', title: '', items: [item('i1Aa2Bb3Cc4D', 'סוכר', 3, 'uGone0000000000000')] }];
    expect(buildNutritionRequest(FAMILY, makeRecipe({ ingredientGroups: groups }), UNITS)?.ingredients).toEqual([{ name: 'סוכר', qty: 3, unit: '' }]);
  });
  it('removes emails and phone numbers before sending', () => {
    const groups = [{ id: 'g1Aa2Bb3Cc4D', title: '', items: [item('i1Aa2Bb3Cc4D', 'שמן זית מדוד (054-7654321, noa@example.com)', 2, null)] }];
    const wire = JSON.stringify(buildNutritionRequest(FAMILY, makeRecipe({ ingredientGroups: groups }), UNITS));
    expect(wire).not.toContain('054-7654321');
    expect(wire).not.toContain('noa@example.com');
    expect(wire).toContain('שמן זית מדוד');
  });
  it('long input is cut to what the Worker accepts: names 120, unit labels 30, 100 rows', () => {
    const long = Array.from({ length: 130 }, (_, i) => item(`iLong${String(i).padStart(7, '0')}`, i === 0 ? 'א'.repeat(300) : `מצרך ${i}`, 1, 'uLong0000000000000'));
    const units = [...UNITS, { id: 'uLong0000000000000', label: 'י'.repeat(80), normLabel: 'י', order: 3, systemKey: null, archived: false }];
    const req = buildNutritionRequest(FAMILY, makeRecipe({ ingredientGroups: [{ id: 'gLong0000000', title: '', items: long }] }), units);
    expect(req?.ingredients).toHaveLength(100);
    expect(req?.ingredients[0]?.name).toHaveLength(120);
    expect(req?.ingredients[0]?.unit).toHaveLength(30);
    expect(NutritionRequestSchema.safeParse(req).success).toBe(true);
  });
  it('is null when there is nothing to compute: no groups, empty groups, or only blank and optional rows', () => {
    expect(buildNutritionRequest(FAMILY, makeRecipe({ ingredientGroups: [] }), UNITS)).toBeNull();
    expect(buildNutritionRequest(FAMILY, makeRecipe({ ingredientGroups: [{ id: 'gEmpty000000', title: '', items: [] }] }), UNITS)).toBeNull();
    const only = [{ id: 'gOnly0000000', title: '', items: [item('iOpt00000001', 'פטרוזיליה', 1, null, { optional: true }), item('iBlank000002', '', 1, null)] }];
    expect(buildNutritionRequest(FAMILY, makeRecipe({ ingredientGroups: only }), UNITS)).toBeNull();
  });
});

describe('recomputedNutrition: what is saved', () => {
  it('is an AI estimate with the current ingredients fingerprint, and no stale flag', () => {
    const recipe = makeRecipe({ nutrition: STALE });
    const n = recomputedNutrition(recipe, VALUES);
    expect(n).toEqual({ ...VALUES, ingredientsFingerprint: buildIngredientsFingerprint(recipe.ingredientGroups), source: 'ai' });
    expect('stale' in n).toBe(false);
    expect(n.ingredientsFingerprint).not.toBe('old');
    expect(RecipeNutritionSchema.strict().safeParse(n).success).toBe(true);
  });
  it('leaves fiber out when the AI gave none (the Rules take a missing key or null)', () => {
    const n = recomputedNutrition(makeRecipe(), { ...VALUES, fiberG: null });
    expect('fiberG' in n).toBe(false);
    expect(RecipeNutritionSchema.strict().safeParse(n).success).toBe(true);
  });
  it('saves the extras the AI gave and leaves out the ones it could not estimate', () => {
    const n = recomputedNutrition(makeRecipe(), { ...VALUES, sugarG: 140.5, satFatG: 52, sodiumMg: 1900, weightG: null });
    expect(n).toMatchObject({ sugarG: 140.5, satFatG: 52, sodiumMg: 1900 });
    expect('weightG' in n).toBe(false);
    expect(RecipeNutritionSchema.strict().safeParse(n).success).toBe(true);
  });
});

describe('canRecompute: who sees the control', () => {
  const ok = { canEdit: true, inTrash: false, workerConfigured: true };
  it('editors and owners (canEdit) on a live recipe in a connected environment', () => {
    expect(canRecompute(ok)).toBe(true);
  });
  it('never a viewer, a recipe in the trash, or an environment without the Worker', () => {
    expect(canRecompute({ ...ok, canEdit: false })).toBe(false);
    expect(canRecompute({ ...ok, inTrash: true })).toBe(false);
    expect(canRecompute({ ...ok, workerConfigured: false })).toBe(false);
  });
});

function deps(over: Partial<RecomputeDeps> & { latest?: () => Recipe } = {}) {
  const saved: { recipe: Recipe; nutrition: RecipeNutrition }[] = [];
  const requests: unknown[] = [];
  const d: RecomputeDeps = {
    call: vi.fn(async (req) => {
      requests.push(req);
      return VALUES;
    }),
    save: vi.fn(async (recipe, nutrition) => {
      saved.push({ recipe, nutrition });
    }),
    latest: () => makeRecipe({ nutrition: STALE }),
    ...over,
  };
  return { d, saved, requests };
}

describe('runRecompute', () => {
  it('asks once, then saves an AI estimate on the latest copy: fingerprint set, stale gone', async () => {
    const recipe = makeRecipe({ nutrition: STALE });
    const { d, saved, requests } = deps({ latest: () => recipe });
    expect(await runRecompute(d, FAMILY, recipe, UNITS)).toBe('saved');
    expect(requests).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.recipe).toBe(recipe);
    expect(saved[0]?.nutrition).toEqual({ ...VALUES, ingredientsFingerprint: buildIngredientsFingerprint(recipe.ingredientGroups), source: 'ai' });
    expect(saved[0]?.nutrition.stale).toBeUndefined();
  });
  it('saves on the NEWEST version when only something else changed meanwhile (a title edit): the Rules want version + 1', async () => {
    const started = makeRecipe({ nutrition: STALE, version: 3 });
    const newer = makeRecipe({ nutrition: STALE, version: 4, title: 'עוגת שמרים (מתוקנת)' });
    const { d, saved } = deps({ latest: () => newer });
    expect(await runRecompute(d, FAMILY, started, UNITS)).toBe('saved');
    expect(saved[0]?.recipe.version).toBe(4);
  });
  it('does not save values worked out for other ingredients: the ingredients changed while asking', async () => {
    const started = makeRecipe({ nutrition: STALE });
    const edited = makeRecipe({ nutrition: STALE, version: 4, ingredientGroups: [{ id: 'gNew00000001', title: '', items: [item('iNew00000001', 'קמח מלא', 3, U_CUP)] }] });
    const { d, saved } = deps({ latest: () => edited });
    expect(await runRecompute(d, FAMILY, started, UNITS)).toBe('changed');
    expect(saved).toHaveLength(0);
  });
  it('does not save into a recipe that was moved to the trash meanwhile', async () => {
    const started = makeRecipe({ nutrition: STALE });
    const { d, saved } = deps({ latest: () => makeRecipe({ nutrition: STALE, deletedAt: new Date(), deletedBy: 'uAlice8f2LmZ0aTq' }) });
    expect(await runRecompute(d, FAMILY, started, UNITS)).toBe('changed');
    expect(saved).toHaveLength(0);
  });
  it('does not save into another recipe if the page moved on while asking', async () => {
    const started = makeRecipe({ nutrition: STALE });
    const { d, saved } = deps({ latest: () => makeRecipe({ id: 'rOther7Qx2Lm9Rt8Wv1N', nutrition: STALE }) });
    expect(await runRecompute(d, FAMILY, started, UNITS)).toBe('changed');
    expect(saved).toHaveLength(0);
  });
  it('nothing to compute: no request, no save', async () => {
    const { d, saved, requests } = deps();
    expect(await runRecompute(d, FAMILY, makeRecipe({ ingredientGroups: [] }), UNITS)).toBe('nothing');
    expect(requests).toHaveLength(0);
    expect(saved).toHaveLength(0);
  });
  it('a failed request saves nothing and the old values stay as they were', async () => {
    const recipe = makeRecipe({ nutrition: STALE });
    const { d, saved } = deps({ call: async () => Promise.reject(new ImportError('daily_limit_exceeded', 429, 'x')), latest: () => recipe });
    await expect(runRecompute(d, FAMILY, recipe, UNITS)).rejects.toMatchObject({ code: 'daily_limit_exceeded' });
    expect(saved).toHaveLength(0);
  });
  it('a failed save is reported to the caller', async () => {
    const recipe = makeRecipe({ nutrition: STALE });
    const { d } = deps({ save: async () => Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })), latest: () => recipe });
    await expect(runRecompute(d, FAMILY, recipe, UNITS)).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('requestNutrition: the Worker call', () => {
  afterEach(() => localStorage.clear());
  const reqBody = (): NutritionRequest => {
    const req = buildNutritionRequest(FAMILY, makeRecipe(), UNITS);
    if (!req) throw new Error('fixture has ingredients');
    return req;
  };
  const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

  it('POSTs the request as JSON to /ai/nutrition with the person\'s token and returns the checked values', async () => {
    const fetchFn = vi.fn(async () => answer({ nutrition: VALUES }));
    const values = await requestNutrition({ workerUrl: 'https://worker.test', getToken: async () => 'tok-123', fetch: fetchFn as unknown as typeof fetch }, reqBody());
    expect(values).toEqual(VALUES);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://worker.test/ai/nutrition');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-123');
    expect(JSON.parse(init.body as string)).toEqual(reqBody());
  });
  it('sends the personal Gemini key header when the person has set one', async () => {
    localStorage.setItem('cookbook:aiKeyConfig', JSON.stringify({ geminiKey: 'AIzaSyD-personal-key-0123456789abcdef', keyTier: 'free' }));
    const fetchFn = vi.fn(async () => answer({ nutrition: VALUES }));
    await requestNutrition({ workerUrl: 'https://worker.test', getToken: async () => 't', fetch: fetchFn as unknown as typeof fetch }, reqBody());
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Custom-Gemini-Key']).toBe('AIzaSyD-personal-key-0123456789abcdef');
  });
  it('an answer that is not the agreed shape or is out of range is ai_bad_output, never shown', async () => {
    for (const body of [{}, { nutrition: { ...VALUES, calories: -5 } }, { nutrition: { ...VALUES, calories: 200_001 } }, { nutrition: { ...VALUES, proteinG: '48' } }, { nutrition: { ...VALUES, extra: 1 } }, null]) {
      const fetchFn = vi.fn(async () => answer(body));
      await expect(requestNutrition({ workerUrl: 'https://worker.test', getToken: async () => 't', fetch: fetchFn as unknown as typeof fetch }, reqBody())).rejects.toMatchObject({ code: 'ai_bad_output' });
    }
  });
  it('the Worker\'s error codes arrive as they are (daily limit, forbidden, offline)', async () => {
    const err = (code: string, status: number) => answer({ error: { code, message: 'x' } }, status);
    const call = (res: () => Promise<Response>) => requestNutrition({ workerUrl: 'https://worker.test', getToken: async () => 't', fetch: res as unknown as typeof fetch }, reqBody());
    await expect(call(async () => err('daily_limit_exceeded', 429))).rejects.toMatchObject({ code: 'daily_limit_exceeded', status: 429 });
    await expect(call(async () => err('forbidden', 403))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(call(async () => Promise.reject(new TypeError('Failed to fetch')))).rejects.toMatchObject({ code: 'network' });
  });
});

describe('nutritionErrorMessage', () => {
  const e = (code: string, extra: { retryAfterSec?: number; requestId?: string } = {}) => new ImportError(code, 500, 'x', extra.retryAfterSec, extra.requestId ? { requestId: extra.requestId } : undefined);
  it('the daily limit says what to do: wait for tomorrow or set a personal key', () => {
    const m = nutritionErrorMessage(e('daily_limit_exceeded'));
    expect(m).toContain('מכסת ה-AI היומית');
    expect(m).toContain('מפתח Gemini אישי');
  });
  it('has a message for each thing that can go wrong, none of them the generic one except for unknown codes', () => {
    const generic = nutritionErrorMessage(e('something-new'));
    for (const code of ['ai_quota', 'rate_limited', 'ai_key_rejected', 'ai_model_unavailable', 'upstream_timeout', 'ai_unavailable', 'ai_bad_output', 'ai_blocked', 'forbidden', 'unauthenticated', 'email_unverified', 'network', 'bad_request', 'upstream', 'payload_too_large']) {
      const m = nutritionErrorMessage(e(code));
      expect(m, code).toMatch(/[֐-׿]/);
      expect(m, code).not.toBe(generic);
    }
  });
  it('waits are named in seconds when the Worker gave one', () => {
    expect(nutritionErrorMessage(e('rate_limited', { retryAfterSec: 60 }))).toContain('60 שניות');
  });
  it('a request id is added so a report can be traced to the Worker log', () => {
    expect(nutritionErrorMessage(e('upstream', { requestId: 'k3j9x0aq' }))).toContain('מזהה לבירור: k3j9x0aq');
  });
  it('a failed save uses the app\'s data error wording', () => {
    expect(nutritionErrorMessage(Object.assign(new Error('denied'), { code: 'permission-denied' }))).toBe('אין לכם הרשאה לפעולה הזאת.');
    expect(nutritionErrorMessage(new Error('boom'))).toBe('משהו השתבש. נסו שוב בעוד רגע.');
  });
});
