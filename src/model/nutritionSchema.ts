import { ID_RE, LIMITS } from './recipe';
import { z } from './z';

// "חשב מחדש" (POST /ai/nutrition), shared by the Worker and the client. The request is the
// recipe's ingredients as text (names, quantities, unit labels, never unit ids or notes) and the
// number of servings; the answer is the values of the WHOLE dish, in the ranges the recipe schema
// and the Firestore Rules accept (RecipeNutritionSchema in recipeSchema.ts, validNutrition in
// firestore.rules). AI output is data: it is clamped into those ranges, never trusted as shaped.
//
// The extras (sugar, saturated fat, sodium, cooked weight; front-of-pack traffic lights) are optional
// everywhere: values stored before them read as before, and the Worker returns them only to a request
// with `extras: true` (an older app's response schema is strict and would refuse unknown keys).

export const NUTRITION_LIMITS = {
  /** Ingredient rows per call: the recipe limit, across all groups. */
  ingredients: LIMITS.ingredients,
  name: LIMITS.ingredientName,
  unit: 30,
} as const;

/**
 * The same upper bounds as RecipeNutritionSchema and `validNutrition` in firestore.rules: a whole dish of
 * up to 1000 servings. Sodium: 2 g a serving × 1000; weight: 1 kg a serving × 1000.
 */
export const NUTRITION_MAX = {
  calories: 200_000,
  proteinG: 20_000,
  carbsG: 20_000,
  fatG: 20_000,
  fiberG: 10_000,
  sugarG: 20_000,
  satFatG: 20_000,
  sodiumMg: 2_000_000,
  weightG: 1_000_000,
} as const;

const str = (max: number) => z.string().max(max);

export const NutritionIngredientSchema = z.strictObject({
  name: str(NUTRITION_LIMITS.name),
  qty: z.number().min(0).max(LIMITS.qty).nullable(),
  /** The unit's label ("כוס", "גרם"), '' for none: a unit id means nothing outside the family's book. */
  unit: str(NUTRITION_LIMITS.unit),
});
export type NutritionIngredient = z.infer<typeof NutritionIngredientSchema>;

export const NutritionRequestSchema = z.strictObject({
  familyId: z.string().regex(ID_RE),
  servings: z.number().int().min(1).max(LIMITS.servings).nullable(),
  ingredients: z.array(NutritionIngredientSchema).min(1).max(NUTRITION_LIMITS.ingredients),
  /** This app understands the extras (sugarG, satFatG, sodiumMg, weightG): the Worker includes them. */
  extras: z.literal(true).optional(),
});
export type NutritionRequest = z.infer<typeof NutritionRequestSchema>;

export interface NutritionValues {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number | null;
  /** The extras: present (number or null) when the request asked for them. */
  sugarG?: number | null;
  satFatG?: number | null;
  sodiumMg?: number | null;
  weightG?: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** A finite number from the AI, clamped into 0..max and rounded; anything else is null (bad output). */
function clamped(v: unknown, max: number, decimals: 0 | 1): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.min(max, Math.max(0, v));
  return decimals === 0 ? Math.round(n) : round1(n);
}

/**
 * The AI's answer as safe whole-dish values: the four totals must be numbers (else null, which the
 * Worker answers with 502 ai_bad_output); a number out of range is clamped, not trusted. Fiber and the
 * extras are optional: absent or not a number becomes null.
 */
export function cleanNutrition(raw: unknown): NutritionValues | null {
  const o = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const calories = clamped(o.calories, NUTRITION_MAX.calories, 0);
  const proteinG = clamped(o.proteinG, NUTRITION_MAX.proteinG, 1);
  const carbsG = clamped(o.carbsG, NUTRITION_MAX.carbsG, 1);
  const fatG = clamped(o.fatG, NUTRITION_MAX.fatG, 1);
  if (calories === null || proteinG === null || carbsG === null || fatG === null) return null;
  return {
    calories,
    proteinG,
    carbsG,
    fatG,
    fiberG: clamped(o.fiberG, NUTRITION_MAX.fiberG, 1),
    sugarG: clamped(o.sugarG, NUTRITION_MAX.sugarG, 1),
    satFatG: clamped(o.satFatG, NUTRITION_MAX.satFatG, 1),
    sodiumMg: clamped(o.sodiumMg, NUTRITION_MAX.sodiumMg, 0),
    weightG: clamped(o.weightG, NUTRITION_MAX.weightG, 0),
  };
}

/** The values without the extras: the answer to a request that did not ask for them (an older app). */
export function withoutExtras(v: NutritionValues): NutritionValues {
  return { calories: v.calories, proteinG: v.proteinG, carbsG: v.carbsG, fatG: v.fatG, fiberG: v.fiberG };
}

const extra = (max: number) => z.number().min(0).max(max).nullable().optional();

export const NutritionResponseSchema = z.strictObject({
  nutrition: z.strictObject({
    calories: z.number().min(0).max(NUTRITION_MAX.calories),
    proteinG: z.number().min(0).max(NUTRITION_MAX.proteinG),
    carbsG: z.number().min(0).max(NUTRITION_MAX.carbsG),
    fatG: z.number().min(0).max(NUTRITION_MAX.fatG),
    fiberG: z.number().min(0).max(NUTRITION_MAX.fiberG).nullable(),
    sugarG: extra(NUTRITION_MAX.sugarG),
    satFatG: extra(NUTRITION_MAX.satFatG),
    sodiumMg: extra(NUTRITION_MAX.sodiumMg),
    weightG: extra(NUTRITION_MAX.weightG),
  }),
});
export type NutritionResponse = z.infer<typeof NutritionResponseSchema>;
