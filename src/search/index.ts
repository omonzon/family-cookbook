import MiniSearch, { type Query } from 'minisearch';
import { normalizeText } from '../model/normalize';
import type { Recipe } from '../model/recipe';
import { searchTerms } from './tokenize';

// Client-side recipe search (PLAN.md §4 item 4). The caller combines the hit list with the axis
// filters from ../recipes/filter and excludes trashed recipes before building the index.

export interface SearchDoc {
  id: string;
  title: string;
  ingredients: string;
  story: string;
  fromPerson: string;
  tags: string;
}

export interface SearchHit {
  id: string;
  score: number;
  /** The matched index terms (normalised). */
  terms: string[];
}

export interface RecipeIndex {
  /** Empty or blank query gives []: the caller shows everything. */
  search(query: string): SearchHit[];
  size: number;
}

const AXES = ['courseIds', 'mainIngredientIds', 'cuisineIds', 'dietIds', 'occasionIds'] as const;
const MAX_QUERY_WORDS = 12;

/** Flattens a recipe for indexing. Tag labels come only from `labelFor` (option IDs are never compared to literals). */
export function toSearchDoc(r: Recipe, labelFor: (id: string) => string | null): SearchDoc {
  const tags: string[] = [];
  for (const axis of AXES) {
    for (const id of r[axis]) {
      const label = labelFor(id);
      if (label) tags.push(label);
    }
  }
  const ingredients = r.ingredientGroups.flatMap((g) => [g.title, ...g.items.map((i) => i.name)]).filter((s) => s !== '');
  return {
    id: r.id,
    title: r.title,
    ingredients: ingredients.join(' '),
    story: r.story,
    fromPerson: r.fromPerson,
    tags: tags.join(' '),
  };
}

export function buildIndex(docs: SearchDoc[]): RecipeIndex {
  const mini = new MiniSearch<SearchDoc>({
    fields: ['title', 'tags', 'ingredients', 'fromPerson', 'story'],
    // normalizeText strips niqqud first, so pointed Hebrew is not split at the vowel marks.
    tokenize: (text) => normalizeText(text).split(' ').filter(Boolean),
    processTerm: (term) => searchTerms(term),
    searchOptions: {
      boost: { title: 3, tags: 2, ingredients: 2, fromPerson: 1.5, story: 1 },
    },
  });
  mini.addAll(docs);

  return {
    size: docs.length,
    search(query) {
      const words = normalizeText(query).split(' ').filter(Boolean).slice(0, MAX_QUERY_WORDS);
      if (words.length === 0) return [];
      // MiniSearch would AND the variants of one word together, so build the tree ourselves:
      // OR across the variants of a word, AND across words. The leaves are used as they are.
      const tree: Query = {
        combineWith: 'AND',
        queries: words.map((w) => ({ combineWith: 'OR', queries: searchTerms(w) })),
      };
      const results = mini.search(tree, {
        tokenize: (t) => [t],
        processTerm: (t) => t,
        prefix: (term) => term.length >= 2,
        fuzzy: (term) => (term.length >= 5 ? 0.2 : false),
      });
      return results.map((r) => ({ id: String(r.id), score: r.score, terms: Object.keys(r.match) }));
    },
  };
}
