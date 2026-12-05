import { normalizeText } from '../model/normalize';
import { findBySystemKey, type OptionItem } from '../model/options';
import { isProfileStale, type Allergen, type Difficulty, type Spice } from '../model/profile';
import type { Kashrut, Recipe } from '../model/recipe';

// Simple client-side filtering across the taxonomy axes (PLAN.md §13א): OR within an axis,
// AND across axes. Full search arrives in Phase 4.

export type TagAxis = 'courseIds' | 'mainIngredientIds' | 'cuisineIds' | 'dietIds' | 'occasionIds';
export const TAG_AXES: readonly TagAxis[] = ['courseIds', 'mainIngredientIds', 'cuisineIds', 'dietIds', 'occasionIds'];

/** Total time: at most 30 minutes, at most an hour, or longer. Cumulative on purpose ("up to an hour" includes the quick ones). */
export const TIME_BUCKETS = ['upTo30', 'upTo60', 'longer'] as const;
export type TimeBucket = (typeof TIME_BUCKETS)[number];
export const TIME_BUCKET_LABELS: Record<TimeBucket, string> = { upTo30: 'עד 30 דק׳', upTo60: 'עד שעה', longer: 'יותר משעה' };

/** The filters on a recipe's ratings (src/model/profile.ts); a recipe without the rating asked for never passes. */
export interface RatingsFilter {
  /** Any of these difficulty levels. */
  difficulty: Difficulty[];
  /** Any of these total-time buckets (prep + cook). */
  time: TimeBucket[];
  /** Only recipes where children can help. */
  kidsCanHelp: boolean;
  /** Any of these spice levels. */
  spice: Spice[];
  /** Recipes without ALL of these allergens (every one chosen is excluded). */
  withoutAllergens: Allergen[];
}

export interface RecipeFilter extends Record<TagAxis, string[]>, RatingsFilter {
  kashrut: Kashrut[];
  text: string;
  /** UX B3: only my favourites. A chip beside the filter panel's button, so it is not in the panel's count. */
  favoritesOnly: boolean;
}

export const EMPTY_FILTER: RecipeFilter = {
  courseIds: [],
  mainIngredientIds: [],
  cuisineIds: [],
  dietIds: [],
  occasionIds: [],
  kashrut: [],
  text: '',
  favoritesOnly: false,
  difficulty: [],
  time: [],
  kidsCanHelp: false,
  spice: [],
  withoutAllergens: [],
};

export interface FilterContext {
  occasions: readonly OptionItem[];
  kitniyotOnPassover: boolean;
  /** My favourite recipe ids (families/{f}/favorites/{uid}); needed when `favoritesOnly` is on. */
  favorites?: readonly string[];
}

/** Whether a recipe belongs on the Passover table, by tag or by its Passover field. */
export function fitsPassover(r: Recipe, passoverId: string | undefined, kitniyotOk: boolean): boolean {
  if (r.passover === 'no') return false;
  if (r.passover === 'containsKitniyot') return kitniyotOk;
  return r.passover === 'kosherForPassover' || (passoverId !== undefined && r.occasionIds.includes(passoverId));
}

/** Prep + cook minutes, or null when neither is known. Waiting time is not part of it. */
export function totalMinutes(r: Pick<Recipe, 'prepMin' | 'cookMin'>): number | null {
  return r.prepMin === null && r.cookMin === null ? null : (r.prepMin ?? 0) + (r.cookMin ?? 0);
}

const inBucket = (min: number, b: TimeBucket): boolean => (b === 'upTo30' ? min <= 30 : b === 'upTo60' ? min <= 60 : min > 60);

/**
 * Is the allergen list something somebody actually decided: set by hand, or estimated by the AI for the
 * ingredients the recipe has now? An empty list nobody filled in is not "none", and an estimate made for other
 * ingredients (a stale profile) may have missed a new allergen: neither counts as safe.
 */
const allergensKnown = (r: Recipe, p: NonNullable<Recipe['profile']>): boolean => p.manual.includes('allergens') || (p.basis !== null && !isProfileStale(r));

/**
 * The ratings filters, one recipe. Unknown is never a pass: with no profile (or the field unknown) a recipe is
 * left out of "without allergen X" (unknown is not safe), of difficulty, kids and spice; a recipe with no
 * prep or cook time is left out of the time buckets. Pure.
 */
export function matchesRatings(r: Recipe, f: RatingsFilter): boolean {
  const p = r.profile ?? null;
  if (f.difficulty.length && !(p && p.difficulty !== null && f.difficulty.includes(p.difficulty))) return false;
  if (f.spice.length && !(p && p.spice !== null && f.spice.includes(p.spice))) return false;
  if (f.kidsCanHelp && p?.kidsCanHelp !== true) return false;
  if (f.withoutAllergens.length && !(p && allergensKnown(r, p) && f.withoutAllergens.every((a) => !p.allergens.includes(a)))) return false;
  if (f.time.length) {
    const min = totalMinutes(r);
    if (min === null || !f.time.some((b) => inBucket(min, b))) return false;
  }
  return true;
}

export function filterRecipes(recipes: readonly Recipe[], f: RecipeFilter, ctx: FilterContext): Recipe[] {
  const text = normalizeText(f.text);
  const passoverId = findBySystemKey(ctx.occasions, 'passover')?.id;
  const favorites = f.favoritesOnly ? new Set(ctx.favorites ?? []) : null;
  return recipes.filter((r) => {
    if (r.deletedAt) return false;
    if (favorites && !favorites.has(r.id)) return false;
    if (text && !normalizeText(r.title).includes(text)) return false;
    if (f.kashrut.length && !(r.kashrut && f.kashrut.includes(r.kashrut))) return false;
    if (!matchesRatings(r, f)) return false;
    for (const axis of TAG_AXES) {
      const wanted = f[axis];
      if (!wanted.length) continue;
      if (axis === 'occasionIds') {
        const other = wanted.filter((id) => id !== passoverId);
        const hit =
          (passoverId !== undefined && wanted.includes(passoverId) && fitsPassover(r, passoverId, ctx.kitniyotOnPassover)) ||
          other.some((id) => r.occasionIds.includes(id));
        if (!hit) return false;
        continue;
      }
      if (!wanted.some((id) => r[axis].includes(id))) return false;
    }
    return true;
  });
}

export function toggle<K extends TagAxis | 'kashrut'>(f: RecipeFilter, axis: K, value: RecipeFilter[K][number]): RecipeFilter {
  const list = f[axis] as string[];
  const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return { ...f, [axis]: next };
}

/** Adds or removes one value of a ratings filter (difficulty, time, spice, allergens). */
export function toggleRating<K extends 'difficulty' | 'time' | 'spice' | 'withoutAllergens'>(f: RecipeFilter, key: K, value: RecipeFilter[K][number]): RecipeFilter {
  const list = f[key] as readonly unknown[];
  const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return { ...f, [key]: next };
}

/** How many ratings filters are on (each group counts once); the panel's note about recipes without ratings shows for any. */
export function activeRatingsFilterCount(f: RatingsFilter): number {
  return (f.difficulty.length ? 1 : 0) + (f.time.length ? 1 : 0) + (f.kidsCanHelp ? 1 : 0) + (f.spice.length ? 1 : 0) + (f.withoutAllergens.length ? 1 : 0);
}

export function activeFilterCount(f: RecipeFilter): number {
  return TAG_AXES.reduce((n, a) => n + (f[a].length ? 1 : 0), 0) + (f.kashrut.length ? 1 : 0) + (f.text.trim() ? 1 : 0) + activeRatingsFilterCount(f);
}

/** Anything narrowing the list: the panel's filters or the favourites chip (the holiday card steps aside for both). */
export function hasActiveFilter(f: RecipeFilter): boolean {
  return activeFilterCount(f) > 0 || f.favoritesOnly;
}
