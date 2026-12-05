import { describe, expect, it } from 'vitest';
import { toSummary } from '../advisor/summaries';
import { RecipeSummarySchema } from '../model/adviseSchema';
import type { OptionItem } from '../model/options';
import { EMPTY_PROFILE } from '../model/profile';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { summarizeDayNutrition } from '../planner/dayNutrition';
import { cellKey } from '../planner/week';

// A recipe with the ratings extras (sugar, saturated fat, sodium, cooked weight, a profile) must keep working
// in the places that only read the basic nutrition: the advisor's summary (a strict schema that goes to the
// Worker) and the planner's day total. The extras and the profile never leave the device through them.

const MEALS: OptionItem[] = [{ id: 'm-dinner', label: 'ארוחת ערב', normLabel: 'ארוחת ערב', order: 1, systemKey: 'dinner', archived: false }];
const rated: Recipe = {
  ...EMPTY_CONTENT,
  id: 'rKugel0000000000001x',
  title: 'קוגל תפוחי אדמה של סבתא',
  servings: 8,
  ingredientGroups: [{ id: 'gKg1Lp2Qx7Z', title: '', items: [{ id: 'iKg1Lp2Qx7Z', qty: 6, unitId: null, name: 'תפוחי אדמה', note: '' }] }],
  steps: [{ id: 'sKg1Lp2Qx7Z', text: 'אופים שעה.', timerSec: null, imageId: null }],
  nutrition: { calories: 3600, proteinG: 90, carbsG: 300, fatG: 400, sugarG: 200, satFatG: 20, sodiumMg: 4000, weightG: 2000, source: 'ai' },
  profile: { ...EMPTY_PROFILE, difficulty: 1, allergens: ['eggs'], basis: 'k3x9q2m7a1' },
  source: MANUAL_SOURCE,
  createdBy: 'u1',
  updatedBy: 'u1',
  version: 2,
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

describe('recipes with ratings in the advisor and the planner', () => {
  it('the advisor summary passes its strict schema and carries only the four basic numbers', () => {
    const s = toSummary(rated, () => null);
    expect(RecipeSummarySchema.safeParse(s).success).toBe(true);
    expect(s.nutritionPerServing).toEqual({ calories: 450, proteinG: 11.3, carbsG: 37.5, fatG: 50 });
    expect(JSON.stringify(s)).not.toContain('sugarG');
    expect(JSON.stringify(s)).not.toContain('allergens');
  });

  it('the planner day total is unchanged by the extras', () => {
    const sum = summarizeDayNutrition('sun', { [cellKey('sun', 'm-dinner')]: [rated.id] }, MEALS, new Map([[rated.id, rated]]), []);
    expect(sum).toMatchObject({ calories: 450, recipeCount: 1 });
  });
});
