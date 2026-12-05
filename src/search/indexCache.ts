import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { buildIndex, toSearchDoc, type RecipeIndex } from './index';

// UX D4: the search index is rebuilt only when what it indexes changed. The recipes listener hands
// over a new array of new objects on every callback (a photo upload elsewhere, a metadata-only
// change, a second tab), and rebuilding for each of them is wasted work. A recipe's content changes
// only with a save, which always moves its `version` (the rules enforce it) and its update time, so
// "ids + version + update time" says whether any indexed text changed; the option labels the index
// uses (the tag words) are the other input.

const LABELLED = ['course', 'mainIngredient', 'cuisine', 'diet', 'occasion'] as const;

/** A string that is the same for the same recipes (in any order) and the same tag labels. */
export function indexSignature(recipes: readonly Recipe[], options: OptionLists): string {
  const rs = recipes
    .map((r) => `${r.id}:${r.version}:${r.updatedAt?.getTime() ?? 0}`)
    .sort()
    .join(',');
  const os = LABELLED.map((list) => options[list].map((i) => `${i.id}=${i.label}`).join('|')).join('/');
  return `${rs}#${os}`;
}

export interface IndexCache {
  /** The index for these recipes (already without trashed ones) and options; null until the options are there. */
  get(recipes: readonly Recipe[], options: OptionLists | null): RecipeIndex | null;
}

export function createIndexCache(build: typeof buildIndex = buildIndex): IndexCache {
  let key: string | null = null;
  let index: RecipeIndex | null = null;
  return {
    get(recipes, options) {
      if (!options) return null;
      const next = indexSignature(recipes, options);
      if (index === null || next !== key) {
        const labels = new Map<string, string>();
        for (const list of LABELLED) for (const item of options[list]) labels.set(item.id, item.label);
        index = build(recipes.map((r) => toSearchDoc(r, (id) => labels.get(id) ?? null)));
        key = next;
      }
      return index;
    },
  };
}
