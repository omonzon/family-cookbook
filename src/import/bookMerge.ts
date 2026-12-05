import type { AiRecipe } from '../model/importSchema';
import { labelKey, normalizeText } from '../model/normalize';
import { combineAiProfiles } from '../model/profile';
import { recipeKey } from './bookView';

// IMPORT_PLAN F4: the answers of the windows of a book → one list of recipes in the book's own page numbers.
// The same recipe on an overlap page (seen by two windows) is kept once, a recipe cut by a window boundary
// is joined, two recipes that merely share a title far apart are two. Pure and deterministic: nothing
// is mutated, nothing of the input is shared with the output.

export interface PageRange {
  from: number;
  to: number;
}

/** A recipe's cover box, with the book page it is on instead of the window's picture number. */
export interface BookCover {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type BookRecipe = Omit<AiRecipe, 'cover' | 'pages' | 'continuesFromPrevious' | 'continuesOnNext'> & {
  /** Book page numbers (1-based). */
  pages: PageRange;
  cover: BookCover | null;
  /** Only one of the two is there: the recipe is kept, flagged, and left unticked in the review. */
  incomplete: 'steps' | 'ingredients' | null;
  /** 1, 2, ... for the second, third ... recipe that would otherwise have the same page-and-title key (see `recipeKey`). Absent for the first. */
  dupIndex?: number;
};

export interface BookWindowInput {
  /** The book page of the window's first picture. */
  start: number;
  /** The window's last book page (lets a recipe with no pages from the model take the window's range). */
  end?: number | undefined;
  recipes: readonly AiRecipe[];
}

type Work = Omit<BookRecipe, 'incomplete'>;

interface Entry {
  r: Work;
  /** The index (in page order) of the last window that added to this recipe. */
  win: number;
  /** The last window that added to it said the recipe goes on past its last page. */
  onNext: boolean;
}

const SCALARS = ['servings', 'prepMin', 'cookMin', 'kashrut'] as const;
const ITEM_PATH = /^groups\.(\d+)\.items\.(\d+)$/;
const STEP_PATH = /^steps\.(\d+)$/;

const titleKey = (r: { title: string; titleOriginal: string }) => labelKey(r.title || r.titleOriginal);
const contentOf = (r: Work) => r.groups.reduce((n, g) => n + g.items.length, 0) + r.steps.length;

function toBook(raw: AiRecipe, w: BookWindowInput): Work {
  const { cover, pages, continuesFromPrevious: _from, continuesOnNext: _on, ...rest } = structuredClone(raw);
  void _from;
  void _on;
  const from = pages ? w.start + pages.from - 1 : w.start;
  const to = pages ? w.start + pages.to - 1 : (w.end ?? w.start);
  const capped = w.end !== undefined ? Math.min(to, w.end) : to;
  return {
    ...rest,
    pages: { from, to: Math.max(from, capped) },
    cover: cover ? { page: w.start + cover.image - 1, x: cover.x, y: cover.y, w: cover.w, h: cover.h } : null,
  };
}

/** Two recipes are in the same place when their page ranges overlap or touch (6 and 7 are neighbours). */
const touches = (a: PageRange, b: PageRange) => a.from <= b.to + 1 && b.from <= a.to + 1;
const union = (a: PageRange, b: PageRange): PageRange => ({ from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) });

/** What the other recipe knows that this one lacks: servings, times, kashrut, story, original title, tags. Fills `to` from `from`. */
function fillGaps(to: Work, from: Work): void {
  const unsure = new Set(to.uncertain);
  for (const k of SCALARS) {
    if (to[k] === null && from[k] !== null) {
      (to as Record<string, unknown>)[k] = from[k];
      if (from.uncertain.includes(k)) unsure.add(k);
    }
  }
  if (!to.title && from.title) {
    to.title = from.title;
    if (from.uncertain.includes('title')) unsure.add('title');
  }
  if (!to.titleOriginal) to.titleOriginal = from.titleOriginal;
  // Ratings of two parts of one recipe: conservative (every allergen of both halves, the harder, the spicier).
  const profile = combineAiProfiles(to.profile, from.profile);
  if (profile) to.profile = profile;
  if (!to.story) to.story = from.story;
  for (const k of ['courseIds', 'mainIngredientIds', 'cuisineIds', 'dietIds', 'occasionIds'] as const) if (to[k].length === 0) to[k] = [...from[k]];
  to.hashtags = [...new Set([...to.hashtags, ...from.hashtags])];
  to.uncertain = [...unsure];
}

/** The same recipe seen twice: the one with more in it stays, the other only fills what is missing. */
function mergeDuplicate(a: Work, b: Work): Work {
  const [base, other] = contentOf(b) > contentOf(a) ? [b, a] : [a, b];
  fillGaps(base, other);
  base.pages = union(a.pages, b.pages);
  base.cover = base.cover ?? other.cover;
  return base;
}

/** The second part of a recipe cut by a window boundary, appended to the first (`a`): groups by title, lines without repeats. */
function joinInto(a: Work, b: Work): void {
  const moved = new Map<string, string | null>(); // b's path → its path in the joined recipe (null: a repeat, dropped)
  // Only what the overlap page can show twice is a repeat: the same line (group, name, amount, unit) of the part
  // we already have. The existing lines are taken before anything is added, so two equal lines of the incoming
  // part are both kept, and the same name in another group ("בצק" and "מילוי" both have sugar) is another line.
  const lineKey = (groupTitle: string, i: { name: string; qty: number | null; unitId: string | null; unitText: string }) =>
    [labelKey(groupTitle), labelKey(i.name), i.qty ?? '', i.unitId ?? labelKey(i.unitText)].join('|');
  const existingLines = new Set(a.groups.flatMap((g) => g.items.map((i) => lineKey(g.title, i))));
  b.groups.forEach((bg, gi) => {
    let at = a.groups.findIndex((g) => labelKey(g.title) === labelKey(bg.title));
    if (at === -1) {
      a.groups.push({ title: bg.title, items: [] });
      at = a.groups.length - 1;
    }
    const target = a.groups[at];
    if (!target) return;
    bg.items.forEach((item, ii) => {
      if (existingLines.has(lineKey(bg.title, item))) {
        moved.set(`groups.${gi}.items.${ii}`, null);
        return;
      }
      target.items.push(item);
      moved.set(`groups.${gi}.items.${ii}`, `groups.${at}.items.${target.items.length - 1}`);
    });
  });
  // Steps: only a leading run of the incoming part that is the end of the steps we have (the overlap page showed
  // it twice) is dropped. A step that merely says the same as an earlier one ("מערבבים היטב.") is a real step.
  const have = a.steps.map((s) => normalizeText(s.text));
  const incoming = b.steps.map((s) => normalizeText(s.text));
  let repeated = 0;
  for (let k = Math.min(have.length, incoming.length); k > 0; k--) {
    if (have.slice(have.length - k).every((t, n) => t === incoming[n])) {
      repeated = k;
      break;
    }
  }
  b.steps.forEach((step, si) => {
    if (si < repeated) {
      moved.set(`steps.${si}`, null);
      return;
    }
    a.steps.push(step);
    moved.set(`steps.${si}`, `steps.${a.steps.length - 1}`);
  });
  const own = new Set(a.uncertain);
  fillGaps(a, b);
  for (const p of b.uncertain) {
    if (ITEM_PATH.test(p) || STEP_PATH.test(p)) {
      const to = moved.get(p);
      if (to) own.add(to);
    }
  }
  a.uncertain = [...new Set([...a.uncertain, ...own])];
  a.pages = union(a.pages, b.pages);
  a.cover = a.cover ?? b.cover;
}

export function mergeBook(windows: readonly BookWindowInput[]): BookRecipe[] {
  const ordered = [...windows].sort((x, y) => x.start - y.start);
  const found: Entry[] = [];
  ordered.forEach((w, wi) => {
    const before = ordered[wi - 1];
    // Windows are neighbours when the one before ends on or after this one's first page (the shared page).
    const neighbours = before !== undefined && (before.end === undefined || before.end >= w.start);
    for (const raw of w.recipes) {
      const incoming = toBook(raw, w);
      const goesOn = raw.continuesOnNext === true;
      if (raw.continuesFromPrevious === true && neighbours) {
        const target = found.find((e) => e.win === wi - 1 && e.onNext && (titleKey(e.r) === titleKey(incoming) || incoming.pages.from === e.r.pages.to));
        if (target) {
          joinInto(target.r, incoming);
          target.win = wi;
          target.onNext = goesOn;
          continue;
        }
      }
      const key = titleKey(incoming);
      const same = key === '' ? undefined : found.find((e) => titleKey(e.r) === key && touches(e.r.pages, incoming.pages));
      if (same) {
        same.r = mergeDuplicate(same.r, incoming);
        same.win = wi;
        same.onNext = same.onNext || goesOn;
      } else {
        found.push({ r: incoming, win: wi, onNext: goesOn });
      }
    }
  });
  const sorted = found
    .map((e) => e.r)
    .filter((r) => contentOf(r) > 0)
    .map((r): BookRecipe => {
      const items = r.groups.reduce((n, g) => n + g.items.length, 0);
      return { ...r, incomplete: items === 0 ? 'ingredients' : r.steps.length === 0 ? 'steps' : null };
    })
    .sort((x, y) => x.pages.from - y.pages.from);
  // Two recipes with the same first page and title (untitled ones, say) must not share a key: the later ones get an index.
  const seen = new Map<string, number>();
  return sorted.map((r) => {
    const base = recipeKey(r);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? r : { ...r, dupIndex: n };
  });
}
