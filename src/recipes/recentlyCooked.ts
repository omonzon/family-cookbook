import { isIsoDate } from '../community/model';
import type { Recipe } from '../model/recipe';

/** One "הכנתי את זה" entry, reduced to what the home row needs. */
export interface CookedEntry {
  recipeId: string;
  /** The day it was made, YYYY-MM-DD. */
  date: string;
  createdAt: Date | null;
}

/**
 * "בישלנו לאחרונה" (UX B3): the recipes with the most recent "הכנתי את זה" date, newest first, once
 * each, up to `max`. Ties on the date go to the entry written last (an entry whose server time has
 * not come back yet counts as the newest, as in `latestFirst`), then to the recipe id so the order
 * never depends on the input order. Trashed recipes, recipes that no longer exist and entries
 * without a valid date are ignored.
 */
export function recentlyCooked(recipes: readonly Recipe[], entries: readonly CookedEntry[], max = 8): Recipe[] {
  const live = new Map(recipes.filter((r) => !r.deletedAt).map((r) => [r.id, r]));
  const time = (e: CookedEntry) => e.createdAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const best = new Map<string, CookedEntry>();
  for (const e of entries) {
    if (!live.has(e.recipeId) || !isIsoDate(e.date)) continue;
    const cur = best.get(e.recipeId);
    if (!cur || e.date > cur.date || (e.date === cur.date && time(e) > time(cur))) best.set(e.recipeId, e);
  }
  return [...best.values()]
    .sort((a, b) => (a.date === b.date ? time(b) - time(a) || (a.recipeId < b.recipeId ? -1 : 1) : a.date < b.date ? 1 : -1))
    .slice(0, max)
    .flatMap((e) => live.get(e.recipeId) ?? []);
}
