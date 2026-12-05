import { ImportError, call, type ImportDeps } from '../import/api';
import { BULK_LIMITS, BulkRequestSchema, bulkContextOf, bulkResultSchema, type BulkRecipe, type BulkRequest, type BulkResponse, type BulkValues } from '../model/bulkSchema';
import { NUTRITION_LIMITS } from '../model/nutritionSchema';
import type { OptionItem } from '../model/options';
import { PROFILE_LIMITS } from '../model/profile';
import { LIMITS, type Recipe } from '../model/recipe';
import { stripPersonalData } from '../model/privacy';

// "עדכון כל המתכונים", the request side: what leaves the device for each recipe (title, named ingredients with
// quantities and unit LABELS, short step texts and the current values of the editable fields; never the story,
// who it is from, notes, group titles or item ids), how recipes are packed into calls, and the call itself.
// Worker only: there is no personal-key direct path for this (the owner check is the Worker's); a personal key
// still applies, as the X-Custom-Gemini-Key header that call() adds.

const clip = (s: string, max: number) => stripPersonalData(s.trim()).trim().slice(0, max).trim();
const intIn = (n: number | null | undefined, min: number, max: number) => (typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null);

/** The current value of every editable field (a stored value out of range is sent as null). */
export function bulkValuesOf(r: Recipe): BulkValues {
  const p = r.profile ?? null;
  return {
    kashrut: r.kashrut,
    courseIds: r.courseIds.slice(0, LIMITS.tagIds),
    mainIngredientIds: r.mainIngredientIds.slice(0, LIMITS.tagIds),
    cuisineIds: r.cuisineIds.slice(0, LIMITS.tagIds),
    dietIds: r.dietIds.slice(0, LIMITS.tagIds),
    occasionIds: r.occasionIds.slice(0, LIMITS.tagIds),
    shabbatKeepWarm: r.shabbatKeepWarm,
    makeAhead: r.makeAhead,
    servedCold: r.servedCold,
    passover: r.passover,
    servings: intIn(r.servings, 1, LIMITS.servings),
    prepMin: intIn(r.prepMin, 0, LIMITS.minutes),
    cookMin: intIn(r.cookMin, 0, LIMITS.minutes),
    difficulty: p?.difficulty ?? null,
    kidsCanHelp: p?.kidsCanHelp ?? null,
    waitMin: intIn(p?.waitMin, 0, PROFILE_LIMITS.waitMin),
    spice: p?.spice ?? null,
    freezable: p?.freezable ?? null,
    allergens: p ? [...p.allergens] : [],
    equipment: p ? [...p.equipment] : [],
  };
}

/** One recipe as the AI sees it. */
export function toBulkRecipe(r: Recipe, units: readonly OptionItem[]): BulkRecipe {
  const ingredients: BulkRecipe['ingredients'] = [];
  for (const g of r.ingredientGroups) {
    for (const it of g.items) {
      const name = clip(it.name, NUTRITION_LIMITS.name);
      if (!name) continue;
      const label = it.unitId ? (units.find((u) => u.id === it.unitId)?.label ?? '') : '';
      const qty = typeof it.qty === 'number' && it.qty >= 0 && it.qty <= LIMITS.qty ? it.qty : null;
      ingredients.push({ name, qty, unit: clip(label, NUTRITION_LIMITS.unit) });
    }
  }
  const steps = r.steps
    .map((s) => clip(s.text, BULK_LIMITS.stepText))
    .filter(Boolean)
    .slice(0, BULK_LIMITS.steps);
  return {
    id: r.id,
    title: clip(r.title, LIMITS.title),
    ingredients: ingredients.slice(0, BULK_LIMITS.ingredients),
    steps,
    current: bulkValuesOf(r),
  };
}

const bytesOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** Recipes packed into calls: at most `maxRecipes` and about `maxBytes` of JSON each, in order (one big recipe goes alone). */
export function planBatches(items: readonly BulkRecipe[], maxRecipes: number = BULK_LIMITS.batchRecipes, maxBytes: number = BULK_LIMITS.batchBytes): BulkRecipe[][] {
  const out: BulkRecipe[][] = [];
  let batch: BulkRecipe[] = [];
  let size = 0;
  for (const item of items) {
    const n = bytesOf(item);
    if (batch.length > 0 && (batch.length >= maxRecipes || size + n > maxBytes)) {
      out.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(item);
    size += n;
  }
  if (batch.length) out.push(batch);
  return out;
}

/** One call to the Worker. The request is checked before it leaves; the answer is cleaned again with the shared schema. */
export async function requestBulk(deps: ImportDeps, req: BulkRequest): Promise<BulkResponse> {
  const parsed = BulkRequestSchema.safeParse(req);
  if (!parsed.success) throw new ImportError('bad_request', 400, 'invalid request');
  const body = await call(deps, '/ai/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
  const res = bulkResultSchema(bulkContextOf(parsed.data)).safeParse(body);
  if (!res.success) throw new ImportError('ai_bad_output', 502, 'bad response');
  return res.data;
}
