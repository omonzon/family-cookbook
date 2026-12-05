import { describe, expect, it } from 'vitest';
import { NUTRITION_MAX, NutritionRequestSchema, NutritionResponseSchema, cleanNutrition, withoutExtras } from './nutritionSchema';
import { RecipeNutritionSchema } from './recipeSchema';
import { readNutrition } from './recipe';

// Nutrition extras (sugar, saturated fat, sodium, cooked weight): optional everywhere, so values stored
// before them, old Workers and old apps keep working.

const AI = { calories: 2150.4, proteinG: 48.26, carbsG: 262, fatG: 92.04, fiberG: 9.5, sugarG: 120.44, satFatG: 51.06, sodiumMg: 2380.6, weightG: 1450.2 };

describe('cleanNutrition with the extras', () => {
  it('rounds the extras like the totals (sodium and weight to whole numbers)', () => {
    expect(cleanNutrition(AI)).toEqual({ calories: 2150, proteinG: 48.3, carbsG: 262, fatG: 92, fiberG: 9.5, sugarG: 120.4, satFatG: 51.1, sodiumMg: 2381, weightG: 1450 });
  });
  it('a missing or bad extra is null, never fatal', () => {
    const { sugarG: _s, weightG: _w, ...old } = AI;
    void _s;
    void _w;
    expect(cleanNutrition({ ...old, satFatG: 'הרבה', sodiumMg: null })).toMatchObject({ sugarG: null, satFatG: null, sodiumMg: null, weightG: null });
  });
  it('ATTACK: extras are clamped into the accepted ranges', () => {
    const out = cleanNutrition({ ...AI, sugarG: 1e9, satFatG: -3, sodiumMg: 9e12, weightG: 5e7 });
    expect(out).toMatchObject({ sugarG: NUTRITION_MAX.sugarG, satFatG: 0, sodiumMg: NUTRITION_MAX.sodiumMg, weightG: NUTRITION_MAX.weightG });
  });
  it('withoutExtras gives the shape an older app expects (its schema is strict)', () => {
    const v = cleanNutrition(AI);
    expect(v && withoutExtras(v)).toEqual({ calories: 2150, proteinG: 48.3, carbsG: 262, fatG: 92, fiberG: 9.5 });
  });
});

describe('the wire schemas', () => {
  it('a request may ask for the extras; older requests without the flag still pass', () => {
    const base = { familyId: 'fA7kQ2mZ9xLp3Rt8Wv1N', servings: 6, ingredients: [{ name: 'קמח לבן', qty: 2, unit: 'כוסות' }] };
    expect(NutritionRequestSchema.safeParse(base).success).toBe(true);
    expect(NutritionRequestSchema.safeParse({ ...base, extras: true }).success).toBe(true);
    expect(NutritionRequestSchema.safeParse({ ...base, extras: 'כן' }).success).toBe(false);
  });
  it('a response with or without the extras parses', () => {
    const v = cleanNutrition(AI);
    expect(NutritionResponseSchema.safeParse({ nutrition: v }).success).toBe(true);
    expect(NutritionResponseSchema.safeParse({ nutrition: v && withoutExtras(v) }).success).toBe(true);
    expect(NutritionResponseSchema.safeParse({ nutrition: { ...v, sugarG: -1 } }).success).toBe(false);
  });
});

describe('stored nutrition (RecipeNutritionSchema / readNutrition)', () => {
  const stored = { calories: 2150, proteinG: 48.3, carbsG: 262, fatG: 92, fiberG: 9.5, ingredientsFingerprint: 'קמח לבן:uG7hJ5kL3mN1:2', source: 'ai' as const };
  it('an old map without extras still validates and reads the same', () => {
    expect(RecipeNutritionSchema.safeParse(stored).success).toBe(true);
    expect(readNutrition(stored)).toEqual(stored);
  });
  it('a map with extras validates and reads them back; nulls are allowed', () => {
    const withExtras = { ...stored, sugarG: 120.4, satFatG: 51.1, sodiumMg: 2381, weightG: 1450 };
    expect(RecipeNutritionSchema.safeParse(withExtras).success).toBe(true);
    expect(RecipeNutritionSchema.safeParse({ ...stored, sugarG: null, weightG: null }).success).toBe(true);
    expect(readNutrition(withExtras)).toEqual(withExtras);
    expect(readNutrition({ ...stored, sugarG: 'הרבה', weightG: -5 })).toEqual(stored);
  });
  it('out-of-range extras are refused before saving', () => {
    expect(RecipeNutritionSchema.safeParse({ ...stored, sodiumMg: NUTRITION_MAX.sodiumMg + 1 }).success).toBe(false);
    expect(RecipeNutritionSchema.safeParse({ ...stored, weightG: -1 }).success).toBe(false);
  });
});
