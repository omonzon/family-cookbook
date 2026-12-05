import { describe, expect, it } from 'vitest';
import type { BookRecipe } from './bookMerge';
import type { WindowOutcome } from './bookRunner';
import type { ImportOptions } from '../model/importSchema';
import type { StoredWindow } from './bookStore';
import { chosenRecipes, clock, existingTitleKeys, incompleteLabel, isChosen, mergeOutcomes, missingCategory, pagesLabel, pendingWindows, recipeKey, restorableWindows, titleInBook, uncertainLabel, bookSafetyHints, coveredRanges } from './bookView';

const book = (title: string, over: Partial<BookRecipe> = {}): BookRecipe =>
  ({ title, titleOriginal: '', pages: { from: 12, to: 13 }, cover: null, incomplete: null, uncertain: [], courseIds: ['c7Hq2LmZ0aTqXy12bN'], ...over }) as BookRecipe;

const ok = (start: number, end: number): WindowOutcome => ({ status: 'ok', start, end, recipes: [] });
const bad = (start: number, end: number): WindowOutcome => ({ status: 'failed', start, end, code: 'upstream' });

describe('pagesLabel', () => {
  it.each([
    [7, 7, 'עמוד 7'],
    [11, 16, 'עמודים 11–16'],
  ])('%i-%i → %s', (from, to, label) => expect(pagesLabel(from, to)).toBe(label));
});

describe('clock', () => {
  it.each([
    [0, '00:00'],
    [75, '01:15'],
    [3599, '59:59'],
    [-4, '00:00'],
    [61.9, '01:01'],
  ])('%s s → %s', (s, text) => expect(clock(s)).toBe(text));
});

// Final review (note): a resumed scan with holes says which pages it has, not one span from the first page to the last.
describe('coveredRanges', () => {
  const w = (start: number, end: number) => ({ start, end });
  it('windows that overlap or touch are one range; a hole separates two', () => {
    expect(coveredRanges([w(1, 6), w(6, 11), w(11, 16)])).toEqual([{ from: 1, to: 16 }]);
    expect(coveredRanges([w(1, 6), w(7, 12)])).toEqual([{ from: 1, to: 12 }]);
    expect(coveredRanges([w(1, 6), w(6, 11), w(21, 26)])).toEqual([
      { from: 1, to: 11 },
      { from: 21, to: 26 },
    ]);
  });
  it('is in page order whatever the order given, and empty for nothing', () => {
    expect(coveredRanges([w(21, 26), w(1, 6)])).toEqual([
      { from: 1, to: 6 },
      { from: 21, to: 26 },
    ]);
    expect(coveredRanges([])).toEqual([]);
  });
  it('does not change its input', () => {
    const input = [w(21, 26), w(1, 6)];
    coveredRanges(input);
    expect(input).toEqual([w(21, 26), w(1, 6)]);
  });
});

describe('mergeOutcomes: a later run replaces the same window', () => {
  it('a retried window takes the place of its failure; the others stay, in page order', () => {
    const merged = mergeOutcomes([ok(1, 6), bad(11, 16), ok(6, 11)], [ok(11, 16)]);
    expect(merged.map((o) => [o.start, o.status])).toEqual([
      [1, 'ok'],
      [6, 'ok'],
      [11, 'ok'],
    ]);
  });
  it('never mutates its input', () => {
    const before = [ok(1, 6)];
    const copy = JSON.stringify(before);
    mergeOutcomes(before, [bad(6, 11)]);
    expect(JSON.stringify(before)).toBe(copy);
  });
});

describe('pendingWindows: failed windows and the ones never reached', () => {
  const planned = [
    { start: 1, end: 6 },
    { start: 6, end: 11 },
    { start: 11, end: 16 },
  ];
  it('lists what has no good answer', () => {
    expect(pendingWindows(planned, [ok(1, 6), bad(6, 11)])).toEqual([
      { start: 6, end: 11 },
      { start: 11, end: 16 },
    ]);
  });
  it('is empty when every window worked', () => {
    expect(pendingWindows(planned, [ok(1, 6), ok(6, 11), ok(11, 16)])).toEqual([]);
  });
});

// Fable review L5: kept windows are checked again like any answer when a scan is resumed.
describe('restorableWindows', () => {
  const OPTIONS: ImportOptions = { course: [{ id: 'c7Hq2LmZ0aTqXy12bN', label: 'עוגות' }], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [] };
  const rec = (title: string, over: Record<string, unknown> = {}) => ({
    title,
    titleOriginal: title,
    story: '',
    servings: null,
    prepMin: null,
    cookMin: null,
    kashrut: null,
    groups: [{ title: '', items: [{ qty: 2, unitId: null, unitText: 'כוסות', name: 'קמח', note: '', original: '' }] }],
    steps: [{ text: 'מערבבים ואופים.', original: '' }],
    courseIds: ['c7Hq2LmZ0aTqXy12bN'],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: [],
    uncertain: [],
    sourceLanguage: 'he',
    cover: null,
    ...over,
  });
  const stored = (start: number, recipes: unknown[], over: Partial<StoredWindow> = {}): StoredWindow => ({ fingerprint: 'fp', start, end: start + 5, total: 150, range: { from: 1, to: 150 }, savedAt: 1, recipes: recipes as never, ...over });
  const restore = (windows: StoredWindow[]) => restorableWindows(windows, OPTIONS, 150);

  it('keeps a good window as it is', () => {
    const [w] = restore([stored(6, [rec('עוגת שוקולד', { pages: { from: 1, to: 2 }, cover: { image: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3 } })])]);
    expect(w).toMatchObject({ start: 6, end: 11, range: { from: 1, to: 150 } });
    expect(w?.recipes[0]).toMatchObject({ title: 'עוגת שוקולד', pages: { from: 1, to: 2 }, cover: { image: 2 } });
  });

  it('a cover or pages that point past the window\'s pictures are cut like a fresh answer\'s (a stored answer is data too)', () => {
    const [w] = restore([stored(6, [rec('א', { pages: { from: 5, to: 9 }, cover: { image: 9, x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }), rec('ב', { pages: { from: 8, to: 9 }, continuesOnNext: true })])]);
    expect(w?.recipes[0]?.pages).toEqual({ from: 5, to: 6 });
    expect(w?.recipes[0]?.cover).toBeNull();
    expect(w?.recipes[1]?.pages).toBeUndefined();
    expect(w?.recipes[1]?.continuesOnNext).toBe(true);
  });

  it('an option id the family no longer has is dropped; the recipe stays', () => {
    const [w] = restore([stored(1, [rec('עוגה', { courseIds: ['c7Hq2LmZ0aTqXy12bN', 'cGone0000000000000'] })])]);
    expect(w?.recipes[0]?.courseIds).toEqual(['c7Hq2LmZ0aTqXy12bN']);
  });

  it('a window whose recipes were all unusable is missing (it is read again), but one that found nothing is a result', () => {
    const windows = restore([stored(1, [rec('ריק', { groups: [], steps: [] })]), stored(6, []), stored(11, [rec('עוגה')])]);
    expect(windows.map((w) => w.start)).toEqual([6, 11]);
  });

  it('windows of another book length or past the book are left out', () => {
    expect(restore([stored(1, [rec('א')], { total: 24 }), stored(148, [rec('ב')], { end: 153 })])).toEqual([]);
  });

  it('never changes what it is given', () => {
    const input = [stored(6, [rec('א', { pages: { from: 5, to: 9 } })])];
    const copy = JSON.stringify(input);
    restore(input);
    expect(JSON.stringify(input)).toBe(copy);
  });
});

// IMPORT_PLAN F5: which recipes of the review are ticked.
describe('the review\'s choices', () => {
  const inTheBook = existingTitleKeys(['עוגת שוקולד של סבתא', 'פשטידת  תרד!']);

  it('a title is "already in the book" by the way the app compares labels (spaces, punctuation, niqqud)', () => {
    expect(titleInBook(book('עוגת שוקולד של סבתא'), inTheBook)).toBe(true);
    expect(titleInBook(book('פשטידת תרד'), inTheBook)).toBe(true);
    expect(titleInBook(book('עוגַת שוקולד של סבתא'), inTheBook)).toBe(true);
    expect(titleInBook(book('עוגת גבינה'), inTheBook)).toBe(false);
    expect(titleInBook(book(''), inTheBook)).toBe(false);
    expect(titleInBook(book('', { titleOriginal: 'עוגת שוקולד של סבתא' }), inTheBook)).toBe(true);
  });

  it('by default a recipe is ticked, but not an incomplete one and not one that is already in the book', () => {
    expect(isChosen(book('עוגת גבינה'), {}, inTheBook)).toBe(true);
    expect(isChosen(book('סלט כרוב', { incomplete: 'steps' }), {}, inTheBook)).toBe(false);
    expect(isChosen(book('מרינדה', { incomplete: 'ingredients' }), {}, inTheBook)).toBe(false);
    expect(isChosen(book('עוגת שוקולד של סבתא'), {}, inTheBook)).toBe(false);
  });

  // Final review M1: a recipe the AI was unsure about needs a look first, like an incomplete one.
  it('a recipe the AI was unsure about starts unticked, until the person ticks it', () => {
    const unsure = book('עוגת תפוחים', { uncertain: ['cookMin', 'groups.0.items.1'] });
    expect(isChosen(unsure, {}, inTheBook)).toBe(false);
    expect(isChosen(unsure, { [recipeKey(unsure)]: true }, inTheBook)).toBe(true);
    expect(uncertainLabel(unsure)).toBe('לבדוק');
    expect(uncertainLabel(book('עוגת תפוחים'))).toBeNull();
  });

  it('the preview hints are the single review\'s: temperatures after the Fahrenheit conversion, and allergens by ingredient name', () => {
    const recipe = book('עוגת גבינה', {
      hashtags: [],
      groups: [{ title: '', items: [{ qty: 3, unitId: null, unitText: '', name: 'ביצים', note: '', original: 'ביצים' }, { qty: 250, unitId: null, unitText: 'גרם', name: 'גבינת שמנת', note: '', original: 'גבינת שמנת' }] }],
      steps: [{ text: 'מחממים תנור ל-350°F ואופים 40 דקות.', original: '' }],
    });
    const hints = bookSafetyHints(recipe, { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [] });
    expect(hints.temperatures).toEqual(['175°C', '350°F']);
    expect(hints.allergens).toEqual(['ביצים', 'חלב']);
  });

  // Final review L2: a recipe saved from this scan is never ticked again, whatever was ticked before.
  it('a recipe saved already is never chosen, even when it was ticked', () => {
    const cake = book('עוגת גבינה');
    const bread = book('לחם', { pages: { from: 30, to: 31 } });
    const saved = new Set([recipeKey(cake)]);
    expect(isChosen(cake, {}, inTheBook, saved)).toBe(false);
    expect(isChosen(cake, { [recipeKey(cake)]: true }, inTheBook, saved)).toBe(false);
    expect(chosenRecipes([cake, bread], { [recipeKey(cake)]: true }, inTheBook, saved).map((r) => r.title)).toEqual(['לחם']);
  });

  it('what the person ticked or unticked wins over the default, by recipe', () => {
    const cake = book('עוגת שוקולד של סבתא');
    const salad = book('סלט כרוב', { incomplete: 'steps', pages: { from: 20, to: 20 } });
    const choices = { [recipeKey(cake)]: true, [recipeKey(salad)]: true, [recipeKey(book('עוגת גבינה'))]: false };
    expect(isChosen(cake, choices, inTheBook)).toBe(true);
    expect(isChosen(salad, choices, inTheBook)).toBe(true);
    expect(isChosen(book('עוגת גבינה'), choices, inTheBook)).toBe(false);
  });

  it('two recipes with the same title on different pages are told apart', () => {
    expect(recipeKey(book('פשטידת תרד', { pages: { from: 3, to: 4 } }))).not.toBe(recipeKey(book('פשטידת תרד', { pages: { from: 17, to: 18 } })));
  });

  it('chosenRecipes keeps the order of the list', () => {
    const list = [book('א', { pages: { from: 1, to: 1 } }), book('ב', { pages: { from: 2, to: 2 }, incomplete: 'steps' }), book('ג', { pages: { from: 3, to: 3 } })];
    expect(chosenRecipes(list, {}, new Set()).map((r) => r.title)).toEqual(['א', 'ג']);
    expect(chosenRecipes(list, { [recipeKey(list[1] as BookRecipe)]: true, [recipeKey(list[0] as BookRecipe)]: false }, new Set()).map((r) => r.title)).toEqual(['ב', 'ג']);
  });

  it('the chips: what is missing', () => {
    expect(incompleteLabel(book('א'))).toBeNull();
    expect(incompleteLabel(book('א', { incomplete: 'steps' }))).toBe('חסרים שלבים');
    expect(incompleteLabel(book('א', { incomplete: 'ingredients' }))).toBe('חסרים רכיבים');
    expect(missingCategory(book('א'))).toBe(false);
    expect(missingCategory(book('א', { courseIds: [] }))).toBe(true);
  });
});
