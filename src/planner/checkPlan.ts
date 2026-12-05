// "בדיקה עם AI" on the automatic week plan (FEATURE_PLAN_BATCH2 item 3): one call with the proposed
// dishes and the chosen filters. Recipe content only: title, kashrut, servings, ingredient names and
// quantities. No story, person, steps or photos; emails and phone numbers are stripped here and again
// on the Worker.

import { advise } from '../advisor/api';
import { idToken, photoConfig } from '../images/config';
import { ADVISE_LIMITS, type AdviseRequest, type AdviseResult, type PlanDish } from '../model/adviseSchema';
import type { OptionItem } from '../model/options';
import { stripPersonalData } from '../model/privacy';
import { LIMITS, type Recipe } from '../model/recipe';
import { proteinPerServingG } from './autoPlan';

export type CheckSend = (req: AdviseRequest) => Promise<AdviseResult>;

/** Through the Worker (or the person's own Gemini key); null when this build has no Worker. */
export const workerCheck: CheckSend | null = (() => {
  const cfg = photoConfig;
  return cfg ? (req: AdviseRequest) => advise({ workerUrl: cfg.workerUrl, getToken: idToken }, req) : null;
})();

const clean = (s: string, max: number) => stripPersonalData(s).replace(/\s+/g, ' ').trim().slice(0, max);

export function toPlanDish(r: Recipe, units: readonly OptionItem[]): PlanDish {
  const unitLabel = (id: string | null) => (id ? (units.find((u) => u.id === id)?.label ?? '') : '');
  return {
    id: r.id,
    title: clean(r.title, LIMITS.title),
    kashrut: r.kashrut,
    servings: r.servings !== null && r.servings >= 1 ? Math.min(Math.round(r.servings), LIMITS.servings) : null,
    ingredients: r.ingredientGroups
      .flatMap((g) => g.items)
      .map((i) => ({ qty: i.qty, unit: clean(unitLabel(i.unitId), ADVISE_LIMITS.unitLabel), name: clean(i.name, LIMITS.ingredientName) }))
      .filter((i) => i.name !== '')
      .slice(0, ADVISE_LIMITS.planIngredients),
    proteinPerServingG: proteinPerServingG(r),
  };
}

/** One request for the whole proposal: each recipe once, in the proposal's order. */
export function buildCheckRequest(familyId: string, recipes: readonly Recipe[], dietLabels: readonly string[], proteinTargetG: number | null, units: readonly OptionItem[]): AdviseRequest {
  const seen = new Set<string>();
  const dishes = recipes.filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, ADVISE_LIMITS.planDishes).map((r) => toPlanDish(r, units));
  return {
    familyId,
    mode: 'check-plan',
    diets: dietLabels.map((l) => clean(l, ADVISE_LIMITS.tagLabel)).filter(Boolean).slice(0, ADVISE_LIMITS.planDiets),
    proteinTargetG,
    dishes,
  };
}
