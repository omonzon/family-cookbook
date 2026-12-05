import { NUTRITION_EXTRA_KEYS, withoutNutritionExtras } from '../calc/nutrition';
import { profileBasis, type RecipeProfile } from '../model/profile';
import type { RecipeContent, RecipeNutrition } from '../model/recipe';

// The ratings profile and the nutrition extras (sugar, saturated fat, sodium, cooked weight) are written in a
// write of their own: the rules' 1000-expression budget is used up by the most expensive creates (an AI
// import with ten ingredient groups and a cover), so a create carries neither, and they follow at once as a
// ratings-only update (firestore.rules → ratingsOnly, src/recipes/api.ts → saveRecipeRatings). Pure.

export { NUTRITION_EXTRA_KEYS, withoutNutritionExtras };

/** What a ratings-only write sets: the profile and/or the whole nutrition map. */
export interface RecipeRatings {
  profile?: RecipeProfile | null;
  nutrition?: RecipeNutrition | null;
}

const hasExtras = (n: RecipeNutrition | null | undefined): n is RecipeNutrition => !!n && NUTRITION_EXTRA_KEYS.some((k) => n[k] !== null && n[k] !== undefined);

/** Does saving this content as a new recipe need a ratings write right after the create? */
export function hasRatingsToFollow(c: RecipeContent): boolean {
  return !!c.profile || hasExtras(c.nutrition);
}

/**
 * Splits content for a create: `base` is what the create writes (no profile, nutrition without extras);
 * `ratings` is what the ratings-only write right after it sets, or null when nothing follows.
 */
export function splitRatings(c: RecipeContent): { base: RecipeContent; ratings: RecipeRatings | null } {
  if (!hasRatingsToFollow(c)) {
    // Extra keys holding only null or undefined: the create writes the clean eight-key map.
    const n = c.nutrition;
    const dirty = !!n && NUTRITION_EXTRA_KEYS.some((k) => k in n);
    return { base: dirty && n ? { ...c, nutrition: withoutNutritionExtras(n) } : c, ratings: null };
  }
  const { profile, ...rest } = c;
  const extras = hasExtras(c.nutrition);
  const ratings: RecipeRatings = {
    ...(profile ? { profile } : {}),
    ...(extras ? { nutrition: c.nutrition } : {}),
  };
  const base: RecipeContent = { ...rest, ...(extras && c.nutrition ? { nutrition: withoutNutritionExtras(c.nutrition) } : {}) };
  return { base, ratings };
}

/**
 * An import's save: the ratings came in the same AI answer as the recipe, so what is saved is what the AI
 * rated, whatever the review screen trimmed or fixed in between. The basis is taken from the content being
 * saved, so a fresh import is never marked "out of date" (isProfileStale). A profile that was never
 * estimated (basis null) stays as it is, and content without a profile comes back untouched. Pure.
 */
export function freshProfileBasis(c: RecipeContent): RecipeContent {
  if (!c.profile || c.profile.basis === null) return c;
  const basis = profileBasis(c);
  return c.profile.basis === basis ? c : { ...c, profile: { ...c.profile, basis } };
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Whether two profiles hold the same values (key order and array identity do not matter; list order does, as it is stored). */
export function sameProfile(a: RecipeProfile | null | undefined, b: RecipeProfile | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.difficulty === b.difficulty &&
    a.kidsCanHelp === b.kidsCanHelp &&
    a.waitMin === b.waitMin &&
    a.spice === b.spice &&
    a.freezable === b.freezable &&
    a.basis === b.basis &&
    sameList(a.allergens, b.allergens) &&
    sameList(a.equipment, b.equipment) &&
    sameList(a.manual, b.manual) &&
    (a.clarity === null || b.clarity === null
      ? a.clarity === b.clarity
      : a.clarity.score === b.clarity.score && sameList(a.clarity.fixes, b.clarity.fixes))
  );
}

/**
 * An edit of a SAVED recipe: the full save must carry the profile unchanged (a changed profile in a full write
 * may exceed the rules' budget), so it is split off. `content` is what the full save writes (the stored profile,
 * or none); `changed` is the new profile for a ratings-only write right after it, or null when nothing changed.
 */
export function keepStoredProfile(stored: RecipeProfile | null | undefined, wanted: RecipeContent): { content: RecipeContent; changed: RecipeProfile | null } {
  const { profile, ...rest } = wanted;
  const content: RecipeContent = stored ? { ...rest, profile: stored } : rest;
  const changed = profile && !sameProfile(profile, stored) ? profile : null;
  return { content, changed };
}

/** How many versions an edit of a saved recipe adds: 2 when a changed profile follows the full save, else 1. */
export function ratingsVersionsAdded(stored: RecipeProfile | null | undefined, wanted: RecipeContent): 1 | 2 {
  return keepStoredProfile(stored, wanted).changed ? 2 : 1;
}
