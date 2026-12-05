import { IMPORT_LIMITS, aiResultSchema, allowedIdsOf, bookFieldsWithin, coversWithin, type AiRecipe, type ImportOptions } from '../model/importSchema';
import { labelKey } from '../model/normalize';
import type { PageWindow } from './book';
import type { BookRecipe } from './bookMerge';
import type { WindowOutcome } from './bookRunner';
import type { StoredWindow } from './bookStore';
import { toDraft, type Lists } from './draft';
import { safetyHints, type SafetyHints } from './safety';

// Small pure helpers of the book screens (kept out of the components: a file of components exports components only).

/** "עמודים 11–16" for a range, "עמוד 7" for one page. */
export function pagesLabel(from: number, to: number): string {
  return from === to ? `עמוד ${from}` : `עמודים ${from}–${to}`;
}

/** 75 → "01:15". */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Why a run ended before the book was read: the person stopped it, or something that cannot be got round. */
export type StopReason = { kind: 'user' } | { kind: 'hard'; message: string } | null;

/** Outcomes of a later run replace those of the same window; the rest stay. In page order. */
export function mergeOutcomes(before: readonly WindowOutcome[], next: readonly WindowOutcome[]): WindowOutcome[] {
  const byStart = new Map<number, WindowOutcome>();
  for (const o of [...before, ...next]) byStart.set(o.start, o);
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

/** The windows that have no good answer yet: the failed ones and any the run did not get to. */
export function pendingWindows(planned: readonly PageWindow[], outcomes: readonly WindowOutcome[]): PageWindow[] {
  return planned.filter((w) => !outcomes.some((o) => o.status === 'ok' && o.start === w.start));
}

/** The pages the windows cover as separate ranges: windows that overlap or touch are one range, a hole separates two. In page order. */
export function coveredRanges(windows: readonly { start: number; end: number }[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && w.start <= last.to + 1) last.to = Math.max(last.to, w.end);
    else out.push({ from: w.start, to: w.end });
  }
  return out;
}

/** A kept window, checked again (Fable review L5): what a resumed scan starts from. */
export interface RestoredWindow {
  start: number;
  end: number;
  recipes: AiRecipe[];
  range: { from: number; to: number };
}

/**
 * The kept windows of an earlier scan, as trusted as a fresh answer and no more: every recipe goes through the
 * same schema (option ids the family no longer has are dropped), a cover box or pages past the window's pictures
 * are cut, and a window whose recipes were all unusable counts as missing (it is read again). A window that
 * honestly found nothing (an index page) is kept. Windows of another page count, or past the book, are left out.
 */
export function restorableWindows(stored: readonly StoredWindow[], options: ImportOptions, numPages: number): RestoredWindow[] {
  const allowed = allowedIdsOf(options);
  return stored.flatMap((w) => {
    if (w.total !== numPages || w.end > numPages || w.start < 1 || w.end < w.start) return [];
    const parsed = aiResultSchema(allowed, IMPORT_LIMITS.bookRecipes).safeParse({ recipes: w.recipes, noRecipeReason: '' });
    if (!parsed.success) return [];
    if (w.recipes.length > 0 && parsed.data.recipes.length === 0) return [];
    const pictures = w.end - w.start + 1;
    return [{ start: w.start, end: w.end, recipes: bookFieldsWithin(coversWithin(parsed.data.recipes, pictures), pictures), range: w.range }];
  });
}

// ---- IMPORT_PLAN F5: which recipes of the review are ticked ------------------------------------------------

const titleOf = (r: { title: string; titleOriginal: string }) => r.title || r.titleOriginal;

/** The titles of the recipes already in the book, as the app compares labels (niqqud, quotes, spacing and plural endings do not matter). */
export function existingTitleKeys(titles: readonly string[]): Set<string> {
  return new Set(titles.map((t) => labelKey(t)).filter((k) => k !== ''));
}

/** Is a recipe with this title already in the book? */
export function titleInBook(r: { title: string; titleOriginal: string }, existing: ReadonlySet<string>): boolean {
  const key = labelKey(titleOf(r));
  return key !== '' && existing.has(key);
}

/** One recipe of a book, for remembering what the person did with it (the first page and the title: another recipe with the same title is on another page). */
export const recipeKey = (r: BookRecipe): string => `${r.pages.from}:${labelKey(titleOf(r))}${r.dupIndex ? `#${r.dupIndex}` : ''}`;

const NONE: ReadonlySet<string> = new Set();

/**
 * Is the recipe ticked? A recipe already saved from this scan (`saved`, by `recipeKey`) never is (a second save would
 * make a copy). Otherwise what the person chose wins. Otherwise it is ticked, except an incomplete one, one the AI was
 * unsure about (both need a look first) and one whose title is already in the book.
 */
export function isChosen(r: BookRecipe, choices: Readonly<Record<string, boolean>>, existing: ReadonlySet<string>, saved: ReadonlySet<string> = NONE): boolean {
  if (saved.has(recipeKey(r))) return false;
  const chosen = choices[recipeKey(r)];
  if (chosen !== undefined) return chosen;
  return r.incomplete === null && r.uncertain.length === 0 && !titleInBook(r, existing);
}

export function chosenRecipes(recipes: readonly BookRecipe[], choices: Readonly<Record<string, boolean>>, existing: ReadonlySet<string>, saved: ReadonlySet<string> = NONE): BookRecipe[] {
  return recipes.filter((r) => isChosen(r, choices, existing, saved));
}

/** The chip of an incomplete recipe. */
export function incompleteLabel(r: BookRecipe): string | null {
  return r.incomplete === 'steps' ? 'חסרים שלבים' : r.incomplete === 'ingredients' ? 'חסרים רכיבים' : null;
}

/** The chip of a recipe the AI was unsure about (the single review marks the same fields "לבדוק"). */
export const uncertainLabel = (r: BookRecipe): string | null => (r.uncertain.length > 0 ? 'לבדוק' : null);

/** The temperatures and allergens of the recipe as it would be saved (Fahrenheit converted), for the preview. Same hints as the single review. */
export function bookSafetyHints(r: BookRecipe, lists: Lists): SafetyHints {
  return safetyHints(toDraft(r, lists).content);
}

/** The AI put the recipe in no course (a cake, a soup...): the chip the single review shows for it too. */
export const missingCategory = (r: BookRecipe): boolean => r.courseIds.length === 0;
