import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookReview } from './BookReview';
import type { BookRecipe } from './bookMerge';
import type { BookPages } from './bookPages';
import { AI_NOTICE, COOKING_SAFETY_NOTICE } from '../legal/content';
import type { Lists } from './draft';
import { existingTitleKeys, chosenRecipes, recipeKey } from './bookView';

// IMPORT_PLAN F5: the review of a book scan: one row per recipe (thumbnail, title, pages, chips, a box that is
// ticked unless the recipe is incomplete or already in the book), a read-only preview with the original page,
// the failed pages with "ניסיון חוזר", and a bar with the number of recipes to save.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const group = (names: string[], title = '') => ({ title, items: names.map((name, i) => ({ id: `i${i}${name}`, qty: i + 1, unitId: null, unitText: 'כוסות', name, note: '', original: name })) });
const recipe = (title: string, from: number, over: Partial<BookRecipe> = {}): BookRecipe =>
  ({
    title,
    titleOriginal: title,
    story: '',
    servings: 8,
    prepMin: null,
    cookMin: 35,
    kashrut: null,
    groups: [group(['קמח', 'סוכר'])],
    steps: [{ text: 'מערבבים ואופים 35 דקות.', original: '' }],
    courseIds: ['c7Hq2LmZ0aTqXy12bN'],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: [],
    uncertain: [],
    sourceLanguage: 'he',
    pages: { from, to: from + 1 },
    cover: null,
    incomplete: null,
    ...over,
  }) as unknown as BookRecipe;

const RECIPES: BookRecipe[] = [
  recipe('עוגת שוקולד', 1),
  recipe('פשטידת תרד', 3),
  recipe('סלט כרוב', 20, { incomplete: 'steps', steps: [] }),
  recipe('מרינדה לעוף', 22, { incomplete: 'ingredients', groups: [] }),
  recipe('עוגת גבינה', 24, { courseIds: [] }),
];
const EXISTING = existingTitleKeys(['פשטידת תרד']);
const LISTS = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [] } as unknown as Lists;

function fakePages(over: Partial<BookPages> = {}): BookPages & { thumbs: ReturnType<typeof vi.fn>; shown: ReturnType<typeof vi.fn> } {
  const thumbs = vi.fn(async (r: BookRecipe) => `blob:thumb-${r.pages.from}`);
  const shown = vi.fn(async (n: number) => `blob:page-${n}`);
  return { thumb: thumbs, page: shown, blob: vi.fn(async () => new Blob()), dispose: vi.fn(), thumbs, shown, ...over };
}

function Harness({ recipes = RECIPES, pages, onSave, onRetry = vi.fn(), initial = {}, saved }: { recipes?: BookRecipe[]; pages: BookPages; onSave: (r: BookRecipe[]) => void; onRetry?: (w: { start: number; end: number }[]) => void; initial?: Record<string, boolean>; saved?: ReadonlySet<string> }) {
  const [choices, setChoices] = useState(initial);
  return createElement(BookReview, {
    planned: [{ start: 1, end: 6 }, { start: 6, end: 11 }],
    outcomes: [{ status: 'ok', start: 1, end: 6, recipes: [] }, { status: 'ok', start: 6, end: 11, recipes: [] }],
    recipes,
    stop: null,
    existing: EXISTING,
    choices,
    onChoices: setChoices,
    pages,
    unitLabel: (id: string) => (id === 'cup-id' ? 'כוס' : null),
    lists: LISTS,
    ...(saved ? { saved } : {}),
    onSave: (chosen: BookRecipe[]) => onSave(chosen),
    onRetry,
    onExit: vi.fn(),
  });
}
const render = (props: Parameters<typeof Harness>[0]) => act(() => root.render(createElement(Harness, props)));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const rows = () => [...host.querySelectorAll('[data-testid="book-row"]')];
const box = (i: number) => rows()[i]?.querySelector('input[type="checkbox"]') as HTMLInputElement;
const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
const saveButton = () => host.querySelector('[data-testid="book-save"]') as HTMLButtonElement;
const button = (name: string | RegExp, within: ParentNode = host) => [...within.querySelectorAll('button')].find((b) => (typeof name === 'string' ? b.textContent === name : name.test(b.textContent ?? ''))) as HTMLButtonElement;

describe('BookReview: the rows', () => {
  it('"נמצאו N מתכונים בספר", one row per recipe in the order given, each with its pages', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    expect(host.querySelector('h2')?.textContent).toBe('נמצאו 5 מתכונים בספר');
    expect(rows()).toHaveLength(5);
    expect(rows().map((r) => r.querySelector('[data-testid="book-row-title"]')?.textContent)).toEqual(['עוגת שוקולד', 'פשטידת תרד', 'סלט כרוב', 'מרינדה לעוף', 'עוגת גבינה']);
    expect(rows()[0]?.textContent).toContain('עמ׳ 1–2');
    expect(rows()[2]?.textContent).toContain('עמ׳ 20–21');
  });

  it('a recipe on one page says "עמ׳ 7"', () => {
    render({ recipes: [recipe('לחם', 7, { pages: { from: 7, to: 7 } })], pages: fakePages(), onSave: vi.fn() });
    expect(rows()[0]?.textContent).toContain('עמ׳ 7');
    expect(rows()[0]?.textContent).not.toContain('7–7');
  });

  it('every title is shown whole and may wrap (a 120-character title)', () => {
    const long = 'עוגת שוקולד מריר עם פרלינה אגוזים קרמל מלוח ושמנת מתוקה וכל מיני דברים טובים של סבתא רחל מהספר הישן '.repeat(2).trim().slice(0, 120);
    render({ recipes: [recipe(long, 5)], pages: fakePages(), onSave: vi.fn() });
    const title = rows()[0]?.querySelector('[data-testid="book-row-title"]');
    expect(title?.textContent).toBe(long);
    expect(title?.className).toContain('break-words');
    expect(rows()[0]?.className).toContain('min-w-0');
  });

  it('chips: incomplete ones say what is missing, "כבר בספר" for a title already there, "בלי קטגוריה" for a recipe in no course', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    expect(rows()[1]?.textContent).toContain('כבר בספר');
    expect(rows()[2]?.textContent).toContain('חסרים שלבים');
    expect(rows()[3]?.textContent).toContain('חסרים רכיבים');
    expect(rows()[4]?.textContent).toContain('בלי קטגוריה');
    expect(rows()[0]?.textContent).not.toMatch(/כבר בספר|חסרים|בלי קטגוריה/);
  });
});

// Final review M1: a bulk save has the per-recipe AI safeguards the single review has.
describe('BookReview: the AI safeguards', () => {
  const unsure = recipe('עוגת תפוחים', 30, { uncertain: ['cookMin', 'groups.0.items.1'] });
  const baking = recipe('עוגת גבינה', 40, {
    groups: [group(['ביצים', 'גבינת שמנת'])],
    steps: [{ text: 'מחממים תנור ל-350°F ואופים 40 דקות.', original: '' }],
  });

  it('a recipe the AI was unsure about has a "לבדוק" chip and starts unticked; a sure one has neither', () => {
    render({ recipes: [recipe('עוגת שוקולד', 1), unsure], pages: fakePages(), onSave: vi.fn() });
    expect(rows()[1]?.textContent).toContain('לבדוק');
    expect(rows()[0]?.textContent).not.toContain('לבדוק');
    expect(rows().map((_, i) => box(i).checked)).toEqual([true, false]);
    expect(saveButton().textContent).toBe('שמירת מתכון אחד');
    click(box(1));
    expect(box(1).checked).toBe(true);
  });

  it('the AI notice and the cooking-safety line are on the review', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    const note = host.querySelector('[data-testid="ai-notice"]') as HTMLElement;
    expect(note.textContent).toContain(AI_NOTICE);
    expect(note.textContent).toContain(COOKING_SAFETY_NOTICE);
  });

  it('the preview names the temperatures and the allergens, as the single review does', async () => {
    render({ recipes: [baking], pages: fakePages(), onSave: vi.fn() });
    click(button('פתיחה'));
    await settle();
    const preview = host.querySelector('[data-testid="book-preview"]') as HTMLElement;
    expect(preview.querySelector('[data-testid="ai-notice-temperatures"]')?.textContent).toContain('175°C');
    expect(preview.querySelector('[data-testid="ai-notice-allergens"]')?.textContent).toMatch(/ביצים.*חלב/);
  });

  it('a recipe with no temperature and no allergen has no hint lines', async () => {
    render({ recipes: [recipe('סלט', 5, { groups: [group(['מלפפון', 'עגבנייה'])], steps: [{ text: 'חותכים ומערבבים.', original: '' }] })], pages: fakePages(), onSave: vi.fn() });
    click(button('פתיחה'));
    await settle();
    expect(host.querySelector('[data-testid="ai-notice-temperatures"]')).toBeNull();
    expect(host.querySelector('[data-testid="ai-notice-allergens"]')).toBeNull();
  });
});

// Final review L2: back from a partial save, the recipes that were saved are marked and cannot be saved twice.
describe('BookReview: recipes already saved from this scan', () => {
  const savedKeys = new Set([recipeKey(RECIPES[0] as BookRecipe), recipeKey(RECIPES[4] as BookRecipe)]);

  it('are marked "נשמר בספר", unticked and not tickable, and the count and "בחירת הכול" leave them out', () => {
    render({ pages: fakePages(), onSave: vi.fn(), saved: savedKeys });
    expect(host.querySelector('h2')?.textContent).toBe('נמצאו 5 מתכונים בספר');
    expect(rows()[0]?.textContent).toContain('נשמר בספר');
    expect(rows()[4]?.textContent).toContain('נשמר בספר');
    expect(rows()[1]?.textContent).not.toContain('נשמר בספר');
    expect([0, 4].map((i) => [box(i).checked, box(i).disabled])).toEqual([[false, true], [false, true]]);
    expect(saveButton().disabled).toBe(true); // 1 and 2 and 3 start unticked (already in the book / incomplete)
    click(button('בחירת הכול'));
    expect(rows().map((_, i) => box(i).checked)).toEqual([false, true, true, true, false]);
    expect(saveButton().textContent).toBe('שמירת 3 מתכונים');
  });

  it('an earlier tick on a saved recipe does not bring it back', () => {
    render({ pages: fakePages(), onSave: vi.fn(), saved: savedKeys, initial: { [recipeKey(RECIPES[0] as BookRecipe)]: true } });
    expect(box(0).checked).toBe(false);
    expect(chosenRecipes(RECIPES, { [recipeKey(RECIPES[0] as BookRecipe)]: true }, EXISTING, savedKeys).map((r) => r.title)).not.toContain('עוגת שוקולד');
  });
});

describe('BookReview: the boxes and the bar', () => {
  it('ticked by default, except an incomplete recipe and one that is already in the book; the bar counts the ticked', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    expect(rows().map((_, i) => box(i).checked)).toEqual([true, false, false, false, true]);
    expect(saveButton().textContent).toBe('שמירת 2 מתכונים');
    expect(saveButton().disabled).toBe(false);
  });

  it('ticking and unticking updates the count at once', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    click(box(2));
    expect(saveButton().textContent).toBe('שמירת 3 מתכונים');
    click(box(0));
    click(box(4));
    expect(saveButton().textContent).toBe('שמירת מתכון אחד');
    click(box(2));
    expect(saveButton().textContent).toBe('שמירת 0 מתכונים');
    expect(saveButton().disabled).toBe(true);
  });

  it('"בחירת הכול" ticks every row, "ניקוי" none', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    click(button('בחירת הכול'));
    expect(rows().map((_, i) => box(i).checked)).toEqual([true, true, true, true, true]);
    expect(saveButton().textContent).toBe('שמירת 5 מתכונים');
    click(button('ניקוי הבחירה'));
    expect(rows().map((_, i) => box(i).checked)).toEqual([false, false, false, false, false]);
    expect(saveButton().disabled).toBe(true);
  });

  it('"שמירה" hands over the ticked recipes in page order', () => {
    const onSave = vi.fn();
    render({ pages: fakePages(), onSave });
    click(box(2));
    click(saveButton());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect((onSave.mock.calls[0]?.[0] as BookRecipe[]).map((r) => r.title)).toEqual(['עוגת שוקולד', 'סלט כרוב', 'עוגת גבינה']);
  });

  it('an earlier choice (kept by the page across a retry) is respected', () => {
    render({ pages: fakePages(), onSave: vi.fn(), initial: { '3:פשטידת תרד': true, '1:עוגת שוקולד': false } });
    expect(box(0).checked).toBe(false);
    expect(box(1).checked).toBe(true);
    expect(chosenRecipes(RECIPES, { '3:פשטידת תרד': true }, EXISTING).map((r) => r.title)).toContain('פשטידת תרד');
  });

  it('the bar is the one the app moves toasts above, and says what it does', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    const bar = host.querySelector('[data-save-bar]');
    expect(bar).not.toBeNull();
    expect(bar?.className).toContain('sticky');
    expect(bar?.contains(saveButton())).toBe(true);
  });
});

// Fable review L8: a screen reader is told when the result is there, and each button says which recipe it is for.
describe('BookReview: accessibility', () => {
  it('the heading "נמצאו N מתכונים בספר" takes the focus when the review appears', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    expect(document.activeElement).toBe(host.querySelector('h2'));
    expect(host.querySelector('h2')?.getAttribute('tabindex')).toBe('-1');
  });

  it('each row\'s open and close button names its recipe, and still starts with the visible word', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    const names = [...host.querySelectorAll('[data-testid="book-row"] button')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['פתיחה: עוגת שוקולד', 'פתיחה: פשטידת תרד', 'פתיחה: סלט כרוב', 'פתיחה: מרינדה לעוף', 'פתיחה: עוגת גבינה']);
    click(button('פתיחה', rows()[1]));
    expect(rows()[1]?.querySelector('button')?.getAttribute('aria-label')).toBe('סגירה: פשטידת תרד');
    expect(rows()[1]?.querySelector('button')?.textContent).toBe('סגירה');
  });

  it('an untitled recipe is named by its original title, then by a default', () => {
    render({ recipes: [recipe('', 1, { titleOriginal: 'Challah' }), recipe('', 5, { titleOriginal: '' })], pages: fakePages(), onSave: vi.fn() });
    expect([...host.querySelectorAll('[data-testid="book-row"] button')].map((b) => b.getAttribute('aria-label'))).toEqual(['פתיחה: Challah', 'פתיחה: מתכון']);
  });
});

describe('BookReview: the preview', () => {
  it('"פתיחה" shows the recipe read-only with its page beside it; "סגירה" hides it again', async () => {
    const pages = fakePages();
    render({ recipes: [recipe('עוגת שוקולד', 1, { story: 'מתכון משפחתי' })], pages, onSave: vi.fn() });
    expect(host.querySelector('[data-testid="book-preview"]')).toBeNull();
    const open = button('פתיחה');
    expect(open.getAttribute('aria-expanded')).toBe('false');
    click(open);
    await settle();
    const preview = host.querySelector('[data-testid="book-preview"]') as HTMLElement;
    expect(preview.textContent).toContain('קמח');
    expect(preview.textContent).toContain('מערבבים ואופים 35 דקות.');
    expect(preview.textContent).toContain('8 מנות');
    expect(preview.querySelector('input, textarea, select')).toBeNull(); // read-only
    expect(button('סגירה').getAttribute('aria-expanded')).toBe('true');
    expect(pages.shown).toHaveBeenCalledWith(1);
    const img = preview.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:page-1');
    expect(img.getAttribute('alt')).toBe('עמוד 1 מהספר');
    click(button('סגירה'));
    expect(host.querySelector('[data-testid="book-preview"]')).toBeNull();
  });

  it('a recipe over several pages shows up to its first three, each named', async () => {
    const pages = fakePages();
    render({ recipes: [recipe('צלי', 5, { pages: { from: 5, to: 9 } })], pages, onSave: vi.fn() });
    click(button('פתיחה'));
    await settle();
    expect([...host.querySelectorAll('[data-testid="book-preview"] img')].map((i) => i.getAttribute('alt'))).toEqual(['עמוד 5 מהספר', 'עמוד 6 מהספר', 'עמוד 7 מהספר']);
  });

  it('opening one preview does not tick or untick the recipe', async () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    const before = rows().map((_, i) => box(i).checked);
    click(button('פתיחה', rows()[0]));
    await settle();
    expect(rows().map((_, i) => box(i).checked)).toEqual(before);
  });
});

describe('BookReview: thumbnails', () => {
  it('each row asks for its thumbnail and shows it (decorative: the title is beside it)', async () => {
    const pages = fakePages();
    render({ pages, onSave: vi.fn() });
    await settle();
    expect(pages.thumbs).toHaveBeenCalledTimes(5);
    const img = rows()[0]?.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:thumb-1');
    expect(img.getAttribute('alt')).toBe('');
  });

  it('a thumbnail that cannot be made leaves a plain box, not a broken picture, and the row still works', async () => {
    const pages = fakePages({ thumb: vi.fn(async () => { throw new Error('no canvas'); }) });
    render({ pages, onSave: vi.fn() });
    await settle();
    expect(host.querySelectorAll('[data-testid="book-row"] img')).toHaveLength(0);
    expect(rows()).toHaveLength(5);
  });
});

describe('BookReview: pages that could not be read', () => {
  it('are listed on top with "ניסיון חוזר", which hands over exactly those windows', () => {
    const onRetry = vi.fn();
    act(() =>
      root.render(
        createElement(BookReview, {
          planned: [{ start: 1, end: 6 }, { start: 6, end: 11 }, { start: 11, end: 16 }],
          outcomes: [{ status: 'ok', start: 1, end: 6, recipes: [] }, { status: 'failed', start: 6, end: 11, code: 'upstream' }],
          recipes: RECIPES,
          stop: null,
          existing: EXISTING,
          choices: {},
          onChoices: vi.fn(),
          pages: fakePages(),
          unitLabel: () => null,
          lists: LISTS,
          onSave: vi.fn(),
          onRetry,
          onExit: vi.fn(),
        }),
      ),
    );
    const failed = host.querySelector('[data-testid="book-failed"]') as HTMLElement;
    expect([...failed.querySelectorAll('[data-testid="book-failed-range"]')].map((e) => e.textContent)).toEqual(['עמודים 6–11', 'עמודים 11–16']);
    expect(host.firstElementChild?.firstElementChild?.getAttribute('data-testid')).not.toBe('book-row');
    click(button('ניסיון חוזר', failed));
    expect(onRetry).toHaveBeenCalledWith([{ start: 6, end: 11 }, { start: 11, end: 16 }]);
  });

  it('nothing to retry, no box', () => {
    render({ pages: fakePages(), onSave: vi.fn() });
    expect(host.querySelector('[data-testid="book-failed"]')).toBeNull();
  });
});

describe('BookReview: an empty result', () => {
  it('says nothing was found, keeps the way out, and has no save bar', () => {
    render({ recipes: [], pages: fakePages(), onSave: vi.fn() });
    expect(host.querySelector('h2')?.textContent).toBe('לא נמצאו מתכונים בספר');
    expect(host.querySelector('[data-save-bar]')).toBeNull();
    expect(button('ייבוא אחר')).toBeTruthy();
  });
});
