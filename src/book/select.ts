import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';

// Which recipes go into the printed family book (Phase 7 item 4), and in what order. Pure.

export interface BookSelection {
  /** Any of these courses (none = every course). */
  courseIds: string[];
  /** Any of these occasions (none = every occasion). */
  occasionIds: string[];
  favoritesOnly: boolean;
}

export function selectBookRecipes(recipes: readonly Recipe[], courses: readonly OptionItem[], sel: BookSelection, favorites: readonly string[]): Recipe[] {
  const order = new Map(courses.map((c) => [c.id, c.order]));
  const fav = new Set(favorites);
  const rank = (r: Recipe) => Math.min(...r.courseIds.map((id) => order.get(id) ?? Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  return recipes
    .filter((r) => !r.deletedAt)
    .filter((r) => !sel.courseIds.length || r.courseIds.some((id) => sel.courseIds.includes(id)))
    .filter((r) => !sel.occasionIds.length || r.occasionIds.some((id) => sel.occasionIds.includes(id)))
    .filter((r) => !sel.favoritesOnly || fav.has(r.id))
    .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'he'));
}

export const bookCoverCandidates = (recipes: readonly Recipe[]) => recipes.filter((r) => r.coverImageId);
