import { ImportError, call, type ImportDeps } from '../import/api';
import { NUTRITION_LIMITS } from '../model/nutritionSchema';
import type { OptionItem } from '../model/options';
import { mergeAiProfile, profileBasis, type AiProfile, type RecipeProfile } from '../model/profile';
import { PROFILE_REQUEST_LIMITS, ProfileRequestSchema, ProfileResponseSchema, type ProfileRequest } from '../model/profileSchema';
import { LIMITS, type Recipe, type RecipeContent } from '../model/recipe';
import { stripPersonalData } from '../model/privacy';

// Ratings of a saved recipe (POST /ai/profile): the foundation for the "rate this recipe" control and for
// back-filling recipes saved before ratings existed. An import does not need this: its extraction already
// estimates the profile (src/import/draft.ts). Same pattern as "חשב מחדש" (./recompute.ts): the request
// that leaves the device, the call, and the run that saves on the newest copy, each testable on its own.
// Errors are the Worker's codes as ImportError; ./recompute.ts → nutritionErrorMessage words them in Hebrew.

const clip = (s: string, max: number) => stripPersonalData(s.trim()).trim().slice(0, max).trim();

type Ratable = Pick<RecipeContent, 'title' | 'servings' | 'prepMin' | 'cookMin' | 'ingredientGroups' | 'steps'>;

/**
 * The request: title, servings and times, every named ingredient as name, quantity and unit LABEL (optional
 * ones too: they may carry an allergen) and every step's text. No ids, notes, group titles, story or person.
 * Null when there is nothing to rate (no named ingredient and no step).
 */
export function buildProfileRequest(familyId: string, recipe: Ratable, units: readonly OptionItem[]): ProfileRequest | null {
  const ingredients: ProfileRequest['ingredients'] = [];
  for (const g of recipe.ingredientGroups) {
    for (const it of g.items) {
      const name = clip(it.name, NUTRITION_LIMITS.name);
      if (!name) continue;
      const label = it.unitId ? (units.find((u) => u.id === it.unitId)?.label ?? '') : '';
      ingredients.push({ name, qty: it.qty, unit: clip(label, NUTRITION_LIMITS.unit) });
    }
  }
  const steps = recipe.steps
    .map((s) => clip(s.text, PROFILE_REQUEST_LIMITS.stepText))
    .filter(Boolean)
    .slice(0, PROFILE_REQUEST_LIMITS.steps);
  if (ingredients.length === 0 && steps.length === 0) return null;
  const int = (n: number | null, min: number, max: number) => (n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null);
  return {
    familyId,
    title: clip(recipe.title, PROFILE_REQUEST_LIMITS.title),
    servings: int(recipe.servings, 1, LIMITS.servings),
    prepMin: int(recipe.prepMin, 0, LIMITS.minutes),
    cookMin: int(recipe.cookMin, 0, LIMITS.minutes),
    ingredients: ingredients.slice(0, PROFILE_REQUEST_LIMITS.ingredients),
    steps,
  };
}

/** One call to the Worker. The answer is checked with the shared schema; anything else is `ai_bad_output`. */
export async function requestProfile(deps: ImportDeps, req: ProfileRequest): Promise<AiProfile> {
  const parsed = ProfileRequestSchema.safeParse(req);
  if (!parsed.success) throw new ImportError('bad_request', 400, 'invalid request');
  const body = await call(deps, '/ai/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
  const res = ProfileResponseSchema.safeParse(body);
  if (!res.success) throw new ImportError('ai_bad_output', 502, 'bad response');
  return res.data.profile;
}

export interface ProfileRecomputeDeps {
  call: (req: ProfileRequest) => Promise<AiProfile>;
  /** The freshest copy of the recipe (the AI takes seconds; someone may have saved meanwhile). */
  latest: () => Recipe;
  /** Saves the recipe with this profile (a normal editor save, version + 1). */
  save: (recipe: Recipe, profile: RecipeProfile) => Promise<void>;
}

/**
 * Ask, then save on the newest copy: the AI's values over every field nobody set by hand (mergeAiProfile),
 * with the basis of what was asked. 'changed': the ingredients, steps or servings (or the trash state)
 * changed while the AI worked, so nothing was saved. 'nothing': nothing to rate, nothing was asked.
 */
export async function runProfileRecompute(deps: ProfileRecomputeDeps, familyId: string, recipe: Recipe, units: readonly OptionItem[]): Promise<'saved' | 'changed' | 'nothing'> {
  const req = buildProfileRequest(familyId, recipe, units);
  if (!req) return 'nothing';
  const asked = profileBasis(recipe);
  const ai = await deps.call(req);
  const now = deps.latest();
  if (now.id !== recipe.id || now.deletedAt !== null || profileBasis(now) !== asked) return 'changed';
  await deps.save(now, mergeAiProfile(now.profile, ai, asked));
  return 'saved';
}
