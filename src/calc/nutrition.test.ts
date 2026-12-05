import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import type { IngredientGroup, RecipeNutrition } from '../model/recipe';
import {
  buildIngredientsFingerprint,
  classifyIngredientChange,
  estimateItemNutrition,
  estimateLocalNutrition,
  estimateLocalNutritionWithCoverage,
  nutritionPerServing,
  scaleNutrition,
  trafficLights,
  updateNutritionLinearly,
} from './nutrition';

const UNITS: OptionItem[] = [
  { id: 'uG', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false },
  { id: 'uCup', label: 'כוס', normLabel: 'כוס', order: 2, systemKey: 'cup', archived: false },
  { id: 'uTbsp', label: 'כף', normLabel: 'כף', order: 3, systemKey: 'tbsp', archived: false },
];

const sampleGroups = (flourG = 200, oilTbsp = 2): IngredientGroup[] => [
  {
    id: 'g1',
    title: '',
    items: [
      { id: 'i1', qty: flourG, unitId: 'uG', name: 'קמח לבן', note: '' },
      { id: 'i2', qty: oilTbsp, unitId: 'uTbsp', name: 'שמן זית', note: '' },
    ],
  },
];

describe('classifyIngredientChange', () => {
  it('returns none when ingredients and quantities are unchanged', () => {
    expect(classifyIngredientChange(sampleGroups(200, 2), sampleGroups(200, 2))).toBe('none');
  });

  it('returns linear when only quantities change for the exact same ingredients and units', () => {
    expect(classifyIngredientChange(sampleGroups(200, 2), sampleGroups(300, 2))).toBe('linear');
    expect(classifyIngredientChange(sampleGroups(200, 2), sampleGroups(400, 4))).toBe('linear');
  });

  it('returns substantive when an ingredient is added, removed, renamed, or unit changes', () => {
    const renamed: IngredientGroup[] = [
      {
        id: 'g1',
        title: '',
        items: [
          { id: 'i1', qty: 200, unitId: 'uG', name: 'קמח שקדים', note: '' },
          { id: 'i2', qty: 2, unitId: 'uTbsp', name: 'שמן זית', note: '' },
        ],
      },
    ];
    expect(classifyIngredientChange(sampleGroups(200, 2), renamed)).toBe('substantive');

    const added: IngredientGroup[] = [
      {
        id: 'g1',
        title: '',
        items: [
          ...(sampleGroups(200, 2)[0]?.items ?? []),
          { id: 'i3', qty: 100, unitId: 'uG', name: 'סוכר', note: '' },
        ],
      },
    ];
    expect(classifyIngredientChange(sampleGroups(200, 2), added)).toBe('substantive');
  });
});

describe('scaleNutrition & nutritionPerServing', () => {
  const base: RecipeNutrition = {
    calories: 1000,
    proteinG: 80,
    carbsG: 100,
    fatG: 30,
    fiberG: 12,
    source: 'ai',
  };

  it('scales whole-dish nutrition linearly when servings factor changes', () => {
    const scaled = scaleNutrition(base, 1.5);
    expect(scaled).toMatchObject({
      calories: 1500,
      proteinG: 120,
      carbsG: 150,
      fatG: 45,
      fiberG: 18,
    });
  });

  it('computes per-serving nutrition from whole-dish total', () => {
    const per = nutritionPerServing(base, 4);
    expect(per).toMatchObject({
      calories: 250,
      proteinG: 20,
      carbsG: 25,
      fatG: 7.5,
      fiberG: 3,
    });
  });
});

describe('updateNutritionLinearly & estimateLocalNutrition', () => {
  it('estimates local nutrition from known Hebrew ingredients', () => {
    const est = estimateLocalNutrition(sampleGroups(200, 2), UNITS);
    expect(est).not.toBeNull();
    // 200g flour (~728 kcal, 20g protein) + 2 tbsp olive oil (~27g -> ~239 kcal) ≈ 967 kcal
    expect(est?.calories).toBeGreaterThan(900);
    expect(est?.calories).toBeLessThan(1050);
    expect(est?.proteinG).toBeCloseTo(20, 0);
  });

  it('updates linearly by uniform factor when all quantities are doubled', () => {
    const prev = sampleGroups(200, 2);
    const next = sampleGroups(400, 4);
    const base: RecipeNutrition = {
      calories: 960,
      proteinG: 20,
      carbsG: 152,
      fatG: 29,
      ingredientsFingerprint: buildIngredientsFingerprint(prev),
      source: 'ai',
    };
    const updated = updateNutritionLinearly(prev, next, base, UNITS);
    expect(updated).not.toBeNull();
    expect(updated?.calories).toBe(1920);
    expect(updated?.proteinG).toBe(40);
  });

  it('updates linearly by single-ingredient delta when one known ingredient quantity changes', () => {
    const prev = sampleGroups(200, 2);
    const next = sampleGroups(300, 2); // +100g white flour (+364 kcal, +10g protein, +76g carbs, +1g fat)
    const base: RecipeNutrition = {
      calories: 967,
      proteinG: 20,
      carbsG: 152,
      fatG: 29,
      source: 'ai',
    };
    const updated = updateNutritionLinearly(prev, next, base, UNITS);
    expect(updated).not.toBeNull();
    expect(updated?.calories).toBe(967 + 364);
    expect(updated?.proteinG).toBe(30);
    expect(updated?.carbsG).toBe(228);
  });
});

describe('ingredient names are matched as whole Hebrew words (N2)', () => {
  const kcal = (name: string) => estimateItemNutrition(name, 100, 'uG', UNITS)?.calories ?? null;

  it('garlic: שום, ושום and the garlic forms match; שומשום is sesame, not garlic', () => {
    expect(kcal('שום')).toBe(149);
    expect(kcal('ושום')).toBe(149);
    expect(kcal('שום כתוש')).toBe(149);
    expect(kcal('שומשום')).toBe(573);
    expect(kcal('שומשום קלוי')).toBe(573);
    expect(kcal('ושומשום')).toBe(573);
  });

  it('fish: דג, ודג and דגים match; דגנים (grains) never does', () => {
    expect(kcal('דג')).toBe(208);
    expect(kcal('ודג')).toBe(208);
    expect(kcal('הדגים')).toBe(208);
    expect(kcal('דגים')).toBe(208);
    expect(kcal('דגנים')).toBeNull();
    expect(kcal('דגני בוקר')).toBeNull();
    expect(kcal('לדגנים מלאים')).toBeNull();
  });

  it('other fallback patterns are anchored too, and keep Hebrew prefixes and plurals', () => {
    expect(kcal('בצל')).toBe(40);
    expect(kcal('הבצלים')).toBe(40);
    expect(kcal('גזר')).toBe(41);
    expect(kcal('גזרים')).toBe(41);
    expect(kcal('מלפפונים')).toBe(15);
    expect(kcal('עגבניות שרי')).toBe(18);
    expect(kcal('תפוחי אדמה')).toBe(77);
    expect(kcal('תפוח')).toBe(52);
    expect(kcal('תפוז')).toBeNull();
    expect(kcal('עגבנייה')).toBe(18);
    expect(kcal('פלפלים')).toBe(31);
    expect(kcal('בצלצלים')).toBeNull();
    expect(kcal('טופוס')).toBeNull();
  });

  it('keeps the singular "עגבנית" and "לחמנית" (the dictionary has no entry for them; the old substring match did)', () => {
    expect(kcal('עגבנית')).toBe(18);
    expect(kcal('עגבנית שרי')).toBe(18);
    expect(kcal('3 עגבנית')).toBe(18);
    expect(kcal('לחמנית')).toBe(265);
    expect(kcal('הלחמנית')).toBe(265);
    expect(kcal('לחמניות')).toBe(265);
    expect(kcal('עגבנית' + 'ת')).toBeNull();
  });

  it('is not fooled by an empty or very long name', () => {
    expect(kcal('')).toBeNull();
    expect(kcal('  ')).toBeNull();
    expect(kcal('א'.repeat(2000))).toBeNull();
    expect(kcal(`${'מילה '.repeat(300)}שום`)).toBe(149);
  });
});

describe('estimateLocalNutritionWithCoverage (N2)', () => {
  const g = (...names: string[]): IngredientGroup[] => [
    { id: 'gCov1Aa2Bb3Cc', title: '', items: names.map((name, i) => ({ id: `iCov${i}Aa2Bb3Cc`, qty: 100, unitId: 'uG', name, note: '' })) },
  ];
  it('counts recognised ingredients out of all of them', () => {
    const cov = estimateLocalNutritionWithCoverage(g('קמח לבן', 'סוכר', 'סומאק טחון', 'דגנים'), UNITS);
    expect(cov?.matched).toBe(2);
    expect(cov?.total).toBe(4);
    expect(cov?.nutrition.source).toBe('local');
  });
  it('does not count optional or unnamed rows, and is null when nothing matches', () => {
    const base = g('קמח לבן', 'ציפוי סוכר', '');
    const groups = base.map((grp) => ({ ...grp, items: grp.items.map((it, i) => (i === 1 ? { ...it, optional: true } : it)) }));
    expect(estimateLocalNutritionWithCoverage(groups, UNITS)).toMatchObject({ matched: 1, total: 1 });
    expect(estimateLocalNutritionWithCoverage(g('סומאק'), UNITS)).toBeNull();
    expect(estimateLocalNutritionWithCoverage([], UNITS)).toBeNull();
  });
});

describe('nutritionPerServing without servings (N2)', () => {
  const dish: RecipeNutrition = { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai' };
  it('is null when servings is missing, zero or not a number, instead of passing the whole dish off as one serving', () => {
    expect(nutritionPerServing(dish, null)).toBeNull();
    expect(nutritionPerServing(dish, undefined)).toBeNull();
    expect(nutritionPerServing(dish, 0)).toBeNull();
    expect(nutritionPerServing(dish, -2)).toBeNull();
    expect(nutritionPerServing(dish, Number.NaN)).toBeNull();
    expect(nutritionPerServing(dish, 1)).toMatchObject({ calories: 1000 });
    expect(nutritionPerServing(null, 4)).toBeNull();
  });
});

// Nutrition extras and front-of-pack traffic lights (UK FSA thresholds for foods, per 100 g).
describe('nutrition extras through scaling and edits', () => {
  const withExtras: RecipeNutrition = {
    calories: 2400,
    proteinG: 60,
    carbsG: 300,
    fatG: 100,
    fiberG: 12,
    sugarG: 140,
    satFatG: 40,
    sodiumMg: 2000,
    weightG: 1600,
    ingredientsFingerprint: buildIngredientsFingerprint(sampleGroups(200, 2)),
    source: 'ai',
  };
  it('scaling the whole dish scales the extras too, and per serving divides them', () => {
    expect(scaleNutrition(withExtras, 0.5)).toMatchObject({ sugarG: 70, satFatG: 20, sodiumMg: 1000, weightG: 800 });
    expect(nutritionPerServing(withExtras, 8)).toMatchObject({ sugarG: 17.5, satFatG: 5, sodiumMg: 250, weightG: 200 });
  });
  it('an old value without extras scales without inventing them', () => {
    const { sugarG: _a, satFatG: _b, sodiumMg: _c, weightG: _d, ...old } = withExtras;
    void [_a, _b, _c, _d];
    const half = scaleNutrition(old, 0.5);
    for (const k of ['sugarG', 'satFatG', 'sodiumMg', 'weightG']) expect(k in half).toBe(false);
  });
  it('a uniform quantity change scales the extras; a single-ingredient change drops them (the local table has none)', () => {
    const prev = sampleGroups(200, 2);
    expect(updateNutritionLinearly(prev, sampleGroups(400, 4), withExtras, UNITS)).toMatchObject({ sugarG: 280, weightG: 3200 });
    const one = updateNutritionLinearly(prev, sampleGroups(300, 2), withExtras, UNITS);
    expect(one).not.toBeNull();
    for (const k of ['sugarG', 'satFatG', 'sodiumMg', 'weightG']) expect(one && k in one).toBe(false);
  });
});

describe('trafficLights', () => {
  // A cheesecake: 1600 g cooked, 8 servings.
  const cake: RecipeNutrition = { calories: 4800, proteinG: 120, carbsG: 420, fatG: 296, sugarG: 360, satFatG: 176, sodiumMg: 3200, weightG: 1600 };
  it('per 100 g: green / amber / red by the FSA thresholds, salt from sodium × 2.5', () => {
    const t = trafficLights(cake, 8);
    // fat 18.5 g/100 g (> 17.5 red), sat fat 11 (> 5 red), sugars 22.5 (≤ 22.5 amber), salt 0.5 g (amber)
    expect(t.lights).toEqual({ fat: 'red', satFat: 'red', sugar: 'amber', salt: 'amber' });
    expect(t.per100g).toEqual({ fat: 18.5, satFat: 11, sugar: 22.5, salt: 0.5 });
    expect(t.perServing).toEqual({ fat: 37, satFat: 22, sugar: 45, salt: 1 });
  });
  it('the boundaries: ≤ low is green, > high is red', () => {
    const at = (fatG: number, satFatG: number, sugarG: number, sodiumMg: number) =>
      trafficLights({ calories: 100, proteinG: 0, carbsG: 0, fatG, satFatG, sugarG, sodiumMg, weightG: 100 }).lights;
    expect(at(3, 1.5, 5, 120)).toEqual({ fat: 'green', satFat: 'green', sugar: 'green', salt: 'green' });
    expect(at(3.1, 1.6, 5.1, 121)).toEqual({ fat: 'amber', satFat: 'amber', sugar: 'amber', salt: 'amber' });
    expect(at(17.5, 5, 22.5, 600)).toEqual({ fat: 'amber', satFat: 'amber', sugar: 'amber', salt: 'amber' });
    expect(at(17.6, 5.1, 22.6, 601)).toEqual({ fat: 'red', satFat: 'red', sugar: 'red', salt: 'red' });
  });
  it('no cooked weight: no lights and no per-100 g values, but per-serving amounts when servings are known', () => {
    const { weightG: _w, ...noWeight } = cake;
    void _w;
    const t = trafficLights(noWeight, 8);
    expect(t.lights).toEqual({ fat: null, satFat: null, sugar: null, salt: null });
    expect(t.per100g).toEqual({ fat: null, satFat: null, sugar: null, salt: null });
    expect(t.perServing).toEqual({ fat: 37, satFat: 22, sugar: 45, salt: 1 });
    expect(trafficLights({ ...cake, weightG: 0 }).lights.fat).toBeNull();
  });
  it('a missing nutrient is null for that light only; unknown servings give no per-serving amounts', () => {
    const t = trafficLights({ ...cake, sugarG: null, sodiumMg: undefined });
    expect(t.lights).toEqual({ fat: 'red', satFat: 'red', sugar: null, salt: null });
    expect(t.perServing).toEqual({ fat: null, satFat: null, sugar: null, salt: null });
  });
  it('no nutrition at all: everything null', () => {
    const t = trafficLights(null, 4);
    expect(t.lights).toEqual({ fat: null, satFat: null, sugar: null, salt: null });
    expect(t.perServing).toEqual({ fat: null, satFat: null, sugar: null, salt: null });
  });
});
