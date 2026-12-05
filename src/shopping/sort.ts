import type { ShoppingItem } from './merge';

// Ways to read the open shopping list besides by aisle (FEATURE_PLAN_RECIME.md, row 3): by recipe,
// A–Z in Hebrew order, and most recently added; plus the strip of recipes the list is for. Pure.
// The choice is a per-device convenience (localStorage), so a viewer may change it too.

export type ShoppingSort = 'aisle' | 'recipe' | 'az' | 'recent';
export const SHOPPING_SORTS: readonly { id: ShoppingSort; label: string }[] = [
  { id: 'aisle', label: 'לפי מחלקה' },
  { id: 'recipe', label: 'לפי מתכון' },
  { id: 'az', label: 'א–ת' },
  { id: 'recent', label: 'נוספו לאחרונה' },
];
export const SHOPPING_SORT_KEY = 'cookbook.shoppingSort';
export const DELETED_RECIPE_TITLE = 'מתכון שנמחק';
export const MANUAL_GROUP_TITLE = 'נוסף ידנית';

const he = (a: string, b: string) => a.localeCompare(b, 'he');

export function readShoppingSort(): ShoppingSort {
  try {
    const v = window.localStorage.getItem(SHOPPING_SORT_KEY);
    return SHOPPING_SORTS.some((s) => s.id === v) ? (v as ShoppingSort) : 'aisle';
  } catch {
    return 'aisle';
  }
}

export function writeShoppingSort(sort: ShoppingSort): void {
  try {
    window.localStorage.setItem(SHOPPING_SORT_KEY, sort);
  } catch {
    // Private mode or blocked storage: the choice just isn't remembered.
  }
}

export interface RecipeGroupItem<T> {
  item: T;
  /** Titles of the other (still existing) recipes this item also came from. */
  alsoIn: string[];
}

export interface RecipeGroup<T> {
  /** null for items added by hand and for recipes deleted for good. */
  recipeId: string | null;
  title: string;
  items: RecipeGroupItem<T>[];
}

/**
 * Groups items under the first recipe they came from that still exists (titles in Hebrew order),
 * then the items of recipes deleted for good, then the items added by hand. An item is shown once.
 */
export function groupByRecipe<T extends Pick<ShoppingItem, 'name' | 'fromRecipeIds'>>(items: readonly T[], titleOf: (recipeId: string) => string | null): RecipeGroup<T>[] {
  const named = new Map<string, RecipeGroup<T>>();
  const deleted: RecipeGroupItem<T>[] = [];
  const manual: RecipeGroupItem<T>[] = [];
  for (const it of items) {
    const known = it.fromRecipeIds.filter((id) => titleOf(id) !== null);
    const owner = known[0];
    if (owner === undefined) {
      (it.fromRecipeIds.length > 0 ? deleted : manual).push({ item: it, alsoIn: [] });
      continue;
    }
    const alsoIn = known.slice(1).map((id) => titleOf(id) as string);
    const g = named.get(owner) ?? { recipeId: owner, title: titleOf(owner) as string, items: [] };
    g.items.push({ item: it, alsoIn });
    named.set(owner, g);
  }
  const byName = (a: RecipeGroupItem<T>, b: RecipeGroupItem<T>) => he(a.item.name, b.item.name);
  const groups = [...named.values()].sort((a, b) => he(a.title, b.title)).map((g) => ({ ...g, items: g.items.sort(byName) }));
  if (deleted.length) groups.push({ recipeId: null, title: DELETED_RECIPE_TITLE, items: deleted.sort(byName) });
  if (manual.length) groups.push({ recipeId: null, title: MANUAL_GROUP_TITLE, items: manual.sort(byName) });
  return groups;
}

export function sortAlphabetical<T extends Pick<ShoppingItem, 'name'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => he(a.name, b.name));
}

/** Newest first; an item whose server time hasn't arrived yet was just added, so it leads. */
export function sortRecent<T extends Pick<ShoppingItem, 'name' | 'addedAtMs'>>(items: readonly T[]): T[] {
  const t = (x: T) => x.addedAtMs ?? Number.POSITIVE_INFINITY;
  return [...items].sort((a, b) => t(b) - t(a) || he(a.name, b.name));
}

/** The recipes the list is for, once each, in list order; recipes deleted for good are left out. */
export function recipeStrip(items: readonly Pick<ShoppingItem, 'fromRecipeIds'>[], titleOf: (recipeId: string) => string | null): { id: string; title: string }[] {
  const out: { id: string; title: string }[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    for (const id of it.fromRecipeIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const title = titleOf(id);
      if (title !== null) out.push({ id, title });
    }
  }
  return out;
}
