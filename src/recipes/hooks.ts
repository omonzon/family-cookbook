import { useLiveQuery, type Live } from '../families/hooks';
import { parseRecipe, type Recipe } from '../model/recipe';
import { readCachedRecipes, writeCachedRecipes } from '../pwa/localSnapshot';
import { recipesRef } from './api';

/**
 * Every recipe of the family, trash included, in one live listener (PLAN.md §6: load once, then
 * only changes). Initialized synchronously from local snapshot cache (0ms) so viewed recipes are
 * immediately available and remain usable offline or during Firestore quota limits.
 */
export function useRecipes(familyId: string | null): Live<Recipe[]> {
  return useLiveQuery(
    familyId,
    () => recipesRef(familyId ?? '-'),
    (id, d) => parseRecipe(id, d),
    false,
    {
      initial: (k) => readCachedRecipes(k),
      onData: (k, data) => writeCachedRecipes(k, data),
    },
  );
}

export function byNewest(a: Recipe, b: Recipe): number {
  return (b.updatedAt?.getTime() ?? Number.MAX_SAFE_INTEGER) - (a.updatedAt?.getTime() ?? Number.MAX_SAFE_INTEGER);
}
