import { describe, expect, it } from 'vitest';
import type { AiRecipe } from '../model/importSchema';
import { planWindows } from './book';
import { mergeBook, type BookRecipe } from './bookMerge';
import { recipeKey } from './bookView';

// IMPORT_PLAN F4: the answers of the windows of a book become one list of recipes in book page numbers:
// the same recipe seen on an overlap page is kept once, a recipe cut by a window boundary is joined, and
// two recipes that merely share a title are two. Pure, deterministic, never mutating its input.

type Ing = { name: string; qty?: number | null; note?: string; unit?: string };
interface Spec {
  ingredients?: Ing[];
  /** Several groups (instead of `ingredients` + `groupTitle`). */
  groups?: { title: string; ingredients: Ing[] }[];
  groupTitle?: string;
  steps?: string[];
  pages?: { from: number; to: number };
  cover?: { image: number; x: number; y: number; w: number; h: number } | null;
  continuesFromPrevious?: boolean;
  continuesOnNext?: boolean;
  servings?: number | null;
  prepMin?: number | null;
  story?: string;
  uncertain?: string[];
  courseIds?: string[];
}

/** One recipe as the AI returns it (cleaned), from a short spec. */
function ai(title: string, s: Spec = {}): AiRecipe {
  const line = (i: Ing) => ({ qty: i.qty ?? 1, unitId: null, unitText: i.unit ?? '', name: i.name, note: i.note ?? '', original: i.name });
  const items = (s.ingredients ?? []).map(line);
  return {
    title,
    titleOriginal: title,
    story: s.story ?? '',
    servings: s.servings ?? null,
    prepMin: s.prepMin ?? null,
    cookMin: null,
    kashrut: null,
    groups: s.groups ? s.groups.map((g) => ({ title: g.title, items: g.ingredients.map(line) })) : items.length ? [{ title: s.groupTitle ?? '', items }] : [],
    steps: (s.steps ?? []).map((text) => ({ text, original: text })),
    courseIds: s.courseIds ?? [],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: [],
    uncertain: s.uncertain ?? [],
    sourceLanguage: 'he',
    cover: s.cover ?? null,
    ...(s.pages ? { pages: s.pages } : {}),
    ...(s.continuesFromPrevious !== undefined ? { continuesFromPrevious: s.continuesFromPrevious } : {}),
    ...(s.continuesOnNext !== undefined ? { continuesOnNext: s.continuesOnNext } : {}),
  };
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const names = (r: BookRecipe) => r.groups.flatMap((g) => g.items.map((i) => i.name));
const stepTexts = (r: BookRecipe) => r.steps.map((s) => s.text);
const CAKE = [{ name: 'קמח' }, { name: 'סוכר' }, { name: 'שוקולד מריר' }];
const CAKE_STEPS = ['ממיסים את השוקולד.', 'מערבבים ואופים 35 דקות.'];
const COVER = { image: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3 };

describe('mergeBook: the basics', () => {
  it('an empty input, and windows that found nothing (an index page), give an empty list', () => {
    expect(mergeBook([])).toEqual([]);
    expect(mergeBook([{ start: 1, end: 6, recipes: [] }, { start: 6, end: 11, recipes: [] }])).toEqual([]);
  });

  it('converts pages and the cover\'s picture number to book pages (window start + offset)', () => {
    const [r] = mergeBook([{ start: 11, end: 16, recipes: [ai('עוגת שוקולד', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 2, to: 3 }, cover: COVER })] }]);
    expect(r?.pages).toEqual({ from: 12, to: 13 });
    expect(r?.cover).toEqual({ page: 12, x: 0.1, y: 0.2, w: 0.5, h: 0.3 });
    expect(r).not.toHaveProperty('continuesOnNext');
    expect(r?.incomplete).toBeNull();
  });

  it('without pages from the model the recipe takes the window\'s range; a cover still points at its own picture', () => {
    const [r] = mergeBook([{ start: 6, end: 11, recipes: [ai('מרק', { ingredients: CAKE, steps: CAKE_STEPS, cover: { ...COVER, image: 3 } })] }]);
    expect(r?.pages).toEqual({ from: 6, to: 11 });
    expect(r?.cover?.page).toBe(8);
    const [solo] = mergeBook([{ start: 6, recipes: [ai('מרק', { ingredients: CAKE, steps: CAKE_STEPS })] }]);
    expect(solo?.pages).toEqual({ from: 6, to: 6 });
  });

  it('keeps every text field of the recipe as the AI returned it', () => {
    const src = ai('פשטידת תרד', { ingredients: [{ name: 'תרד', qty: 500 }], steps: ['אופים.'], servings: 8, prepMin: 15, story: 'מתכון של סבתא רחל', courseIds: ['c7Hq2LmZ0aTqXy12bN'], uncertain: ['servings'] });
    const [r] = mergeBook([{ start: 1, end: 6, recipes: [src] }]);
    expect(r).toMatchObject({ title: 'פשטידת תרד', servings: 8, prepMin: 15, story: 'מתכון של סבתא רחל', courseIds: ['c7Hq2LmZ0aTqXy12bN'], uncertain: ['servings'], sourceLanguage: 'he' });
    expect(names(r as BookRecipe)).toEqual(['תרד']);
  });

  it('the output is sorted by first page, whatever the order the windows came in', () => {
    const w1 = { start: 1, end: 6, recipes: [ai('א', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 5, to: 6 } }), ai('ב', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 1, to: 2 } })] };
    const w2 = { start: 6, end: 11, recipes: [ai('ג', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 3, to: 3 } })] };
    expect(mergeBook([w1, w2]).map((r) => r.title)).toEqual(['ב', 'א', 'ג']);
    expect(mergeBook([w2, w1]).map((r) => r.title)).toEqual(['ב', 'א', 'ג']);
  });
});

describe('rule 2: the same recipe on an overlap page, seen by two windows', () => {
  const first = ai('עוגת שוקולד', { ingredients: CAKE.slice(0, 2), steps: [], pages: { from: 5, to: 6 }, servings: 12, cover: { ...COVER, image: 5 } });
  const second = ai('עוגת שוקולד', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 1, to: 2 }, prepMin: 20, cover: { ...COVER, image: 2 } });

  it('is one recipe: the more complete one, with what only the other had filled in, and the wider pages', () => {
    const r = mergeBook([
      { start: 1, end: 6, recipes: [first] },
      { start: 6, end: 11, recipes: [second] },
    ]);
    expect(r).toHaveLength(1);
    const [only] = r;
    expect(names(only as BookRecipe)).toEqual(['קמח', 'סוכר', 'שוקולד מריר']);
    expect(stepTexts(only as BookRecipe)).toEqual(CAKE_STEPS);
    expect(only?.pages).toEqual({ from: 5, to: 7 });
    expect(only?.servings).toBe(12); // only the first said it
    expect(only?.prepMin).toBe(20);
  });

  it('keeps the cover of the more complete one (the second window\'s)', () => {
    const [r] = mergeBook([
      { start: 1, end: 6, recipes: [first] },
      { start: 6, end: 11, recipes: [second] },
    ]);
    expect(r?.cover).toEqual({ page: 7, x: 0.1, y: 0.2, w: 0.5, h: 0.3 });
  });

  it('when the first is the more complete one it is kept, and a cover only the other had is used', () => {
    const rich = ai('עוגת שוקולד', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 5, to: 6 } });
    const poor = ai('עוגת שוקולד', { ingredients: CAKE.slice(0, 1), steps: [], pages: { from: 1, to: 1 }, cover: { ...COVER, image: 1 } });
    const [r] = mergeBook([
      { start: 1, end: 6, recipes: [rich] },
      { start: 6, end: 11, recipes: [poor] },
    ]);
    expect(names(r as BookRecipe)).toHaveLength(3);
    expect(r?.cover?.page).toBe(6);
  });

  it('the titles are compared the way the app compares labels: niqqud, quotes, final letters and plural endings do not matter', () => {
    const a = ai('עוגַת שוקולד', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 5, to: 6 } });
    const b = ai('עוגת  שוקולד!', { ingredients: CAKE.slice(0, 1), steps: [], pages: { from: 1, to: 1 } });
    expect(mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [b] }])).toHaveLength(1);
  });

  it('pages that only touch (6 then 7) count as the same place; a gap of a page does not', () => {
    const a = ai('לחם שבת', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 4, to: 6 } }); // book 4-6
    const touching = ai('לחם שבת', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 2, to: 2 } }); // book 7
    const apart = ai('לחם שבת', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 3, to: 3 } }); // book 8
    expect(mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [touching] }])).toHaveLength(1);
    expect(mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [apart] }])).toHaveLength(2);
  });
});

describe('rule 3: a recipe cut by a window boundary', () => {
  const soupA = ai('מרק עדשים כתום', {
    ingredients: [{ name: 'עדשים כתומות' }, { name: 'בצל' }],
    steps: ['קוצצים את הבצל ומטגנים.', 'מוסיפים עדשים ומים ומבשלים 20 דקות.'],
    pages: { from: 5, to: 6 }, // book 5-6
    continuesOnNext: true,
  });
  const soupB = ai('מרק עדשים כתום', {
    ingredients: [{ name: 'בצל' }, { name: 'מלח' }],
    steps: ['מוסיפים  עדשים ומים ומבשלים 20 דקות', 'טוחנים בבלנדר.', 'מגישים חם עם לימון.'],
    pages: { from: 1, to: 2 }, // book 6-7
    continuesFromPrevious: true,
  });

  it('is joined: ingredients appended without repeating one, steps in order without repeating a step the overlap page showed twice', () => {
    const r = mergeBook([
      { start: 1, end: 6, recipes: [soupA] },
      { start: 6, end: 11, recipes: [soupB] },
    ]);
    expect(r).toHaveLength(1);
    const [soup] = r as [BookRecipe];
    expect(names(soup)).toEqual(['עדשים כתומות', 'בצל', 'מלח']);
    expect(stepTexts(soup)).toEqual(['קוצצים את הבצל ומטגנים.', 'מוסיפים עדשים ומים ומבשלים 20 דקות.', 'טוחנים בבלנדר.', 'מגישים חם עם לימון.']);
    expect(soup.pages).toEqual({ from: 5, to: 7 });
    expect(soup.incomplete).toBeNull();
    expect(soup).not.toHaveProperty('continuesOnNext');
  });

  it('the ratings of the two parts are combined conservatively: the allergens of the second half are not lost', () => {
    const rate = (o: Partial<NonNullable<AiRecipe['profile']>>): NonNullable<AiRecipe['profile']> => ({
      difficulty: 1,
      kidsCanHelp: true,
      waitMin: 0,
      spice: 0,
      freezable: true,
      allergens: [],
      equipment: [],
      clarity: null,
      ...o,
    });
    const a = { ...soupA, profile: rate({ allergens: ['celery'] }) };
    const b = { ...soupB, profile: rate({ difficulty: 2, allergens: ['sesame'], equipment: ['blender'], waitMin: 30 }) };
    const [soup] = mergeBook([
      { start: 1, end: 6, recipes: [a] },
      { start: 6, end: 11, recipes: [b] },
    ]);
    expect(soup?.profile).toEqual(rate({ difficulty: 2, allergens: ['sesame', 'celery'], equipment: ['blender'], waitMin: 30 }));
    // A part without ratings adds nothing.
    const [one] = mergeBook([
      { start: 1, end: 6, recipes: [a] },
      { start: 6, end: 11, recipes: [soupB] },
    ]);
    expect(one?.profile).toEqual(a.profile);
  });

  it('groups with the same title are one group; another title is its own group', () => {
    const a = ai('חלה', { ingredients: [{ name: 'קמח' }], groupTitle: 'לבצק', steps: ['לשים.'], pages: { from: 5, to: 6 }, continuesOnNext: true });
    const b = ai('חלה', { ingredients: [{ name: 'שומשום' }, { name: 'ביצה' }], groupTitle: 'לציפוי', steps: ['מורחים.'], pages: { from: 1, to: 1 }, continuesFromPrevious: true });
    const c = ai('חלה', { ingredients: [{ name: 'שמרים' }], groupTitle: 'לבצק', steps: ['מתפיחים.'], pages: { from: 1, to: 1 }, continuesFromPrevious: true });
    const [other] = mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [b] }]);
    expect(other?.groups.map((g) => [g.title, g.items.map((i) => i.name)])).toEqual([['לבצק', ['קמח']], ['לציפוי', ['שומשום', 'ביצה']]]);
    const [same] = mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [c] }]);
    expect(same?.groups.map((g) => [g.title, g.items.map((i) => i.name)])).toEqual([['לבצק', ['קמח', 'שמרים']]]);
  });

  // Fable review M1: only what the overlap page can repeat is a repeat.
  describe('a cheesecake cut between "בצק" (pages 5-6) and "מילוי" (pages 6-7): names shared by two groups are not repeats', () => {
    const base = ai('עוגת גבינה אפויה', {
      groups: [{ title: 'בצק', ingredients: [{ name: 'קמח', qty: 2, unit: 'כוסות' }, { name: 'סוכר', qty: 0.5, unit: 'כוס' }, { name: 'ביצה', qty: 1 }] }],
      steps: ['מערבבים את הבצק.', 'מערבבים היטב.', 'מרדדים לתבנית.'],
      pages: { from: 5, to: 6 },
      continuesOnNext: true,
    });
    const filling = (steps: string[], extra: Ing[] = []) =>
      ai('עוגת גבינה אפויה', {
        groups: [
          { title: 'בצק', ingredients: [{ name: 'קמח', qty: 2, unit: 'כוסות' }] }, // the overlap page shows the last dough line again
          { title: 'מילוי', ingredients: [{ name: 'גבינה לבנה', qty: 500, unit: 'גרם' }, { name: 'סוכר', qty: 1, unit: 'כוס' }, { name: 'ביצה', qty: 3 }, ...extra] },
        ],
        steps,
        pages: { from: 1, to: 2 },
        continuesFromPrevious: true,
      });
    const run = (second: AiRecipe) => mergeBook([{ start: 1, end: 6, recipes: [base] }, { start: 6, end: 11, recipes: [second] }])[0] as BookRecipe;
    const group = (r: BookRecipe, title: string) => r.groups.find((g) => g.title === title)?.items.map((i) => `${i.name} ${i.qty}${i.unitText ? ` ${i.unitText}` : ''}`);

    it('the filling keeps its sugar and eggs although the dough has them; the dough line the overlap page repeated is dropped', () => {
      const r = run(filling(['שופכים את המילוי.', 'אופים 40 דקות.']));
      expect(group(r, 'בצק')).toEqual(['קמח 2 כוסות', 'סוכר 0.5 כוס', 'ביצה 1']);
      expect(group(r, 'מילוי')).toEqual(['גבינה לבנה 500 גרם', 'סוכר 1 כוס', 'ביצה 3']);
    });

    it('the same name in the same group with another amount is another line, not a repeat', () => {
      const second = ai('עוגת גבינה אפויה', { groups: [{ title: 'בצק', ingredients: [{ name: 'סוכר', qty: 2, unit: 'כפות' }] }], steps: ['אופים.'], pages: { from: 1, to: 1 }, continuesFromPrevious: true });
      expect(group(run(second), 'בצק')).toEqual(['קמח 2 כוסות', 'סוכר 0.5 כוס', 'ביצה 1', 'סוכר 2 כפות']);
    });

    it('two equal lines inside the incoming part are both kept (only the existing ones are compared)', () => {
      const r = run(filling(['אופים.'], [{ name: 'ביצה', qty: 3 }]));
      expect(group(r, 'מילוי')).toEqual(['גבינה לבנה 500 גרם', 'סוכר 1 כוס', 'ביצה 3', 'ביצה 3']);
    });

    it('a step that only repeats an earlier step ("מערבבים היטב.") is kept: only the steps the overlap page showed twice are dropped', () => {
      const r = run(filling(['שופכים את המילוי.', 'מערבבים היטב.', 'אופים 40 דקות.']));
      expect(r.steps.map((s) => s.text)).toEqual(['מערבבים את הבצק.', 'מערבבים היטב.', 'מרדדים לתבנית.', 'שופכים את המילוי.', 'מערבבים היטב.', 'אופים 40 דקות.']);
    });

    it('a leading run of steps that equals the end of the existing ones is dropped, even when it is several steps', () => {
      const r = run(filling(['מערבבים  היטב', 'מרדדים לתבנית.', 'שופכים את המילוי.']));
      expect(r.steps.map((s) => s.text)).toEqual(['מערבבים את הבצק.', 'מערבבים היטב.', 'מרדדים לתבנית.', 'שופכים את המילוי.']);
    });

    it('the unsure paths follow the lines that were kept (a step the overlap repeated is dropped, the other later ones move up)', () => {
      const second = { ...filling(['מרדדים לתבנית.', 'שופכים את המילוי.', 'אופים.']), uncertain: ['steps.0', 'steps.2', 'groups.1.items.1'] };
      const r = run(second);
      expect([...r.uncertain].sort()).toEqual(['groups.1.items.1', 'steps.4']);
    });
  });

  it('halves that are each incomplete are complete once joined', () => {
    const a = ai('רוגלך', { ingredients: [{ name: 'קמח' }], steps: [], pages: { from: 6, to: 6 }, continuesOnNext: true });
    const b = ai('רוגלך', { ingredients: [], steps: ['מגלגלים ואופים.'], pages: { from: 1, to: 1 }, continuesFromPrevious: true });
    const [r] = mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [b] }]);
    expect(r?.incomplete).toBeNull();
    expect(names(r as BookRecipe)).toEqual(['קמח']);
    expect(stepTexts(r as BookRecipe)).toEqual(['מגלגלים ואופים.']);
  });

  it('joins on the page when the second half has another title ("המשך"): its first page is the first half\'s last page', () => {
    const b = ai('המשך המתכון', { ingredients: [], steps: ['מגישים חם.'], pages: { from: 1, to: 1 }, continuesFromPrevious: true });
    const [r] = mergeBook([{ start: 1, end: 6, recipes: [soupA] }, { start: 6, end: 11, recipes: [b] }]);
    expect(r?.title).toBe('מרק עדשים כתום');
    expect(stepTexts(r as BookRecipe)).toEqual(['קוצצים את הבצל ומטגנים.', 'מוסיפים עדשים ומים ומבשלים 20 דקות.', 'מגישים חם.']);
  });

  it('is not joined when the flags are there but nothing else lines up: another title on another page', () => {
    const b = ai('סלט חצילים', { ingredients: [{ name: 'חציל' }], steps: ['צולים.'], pages: { from: 3, to: 3 }, continuesFromPrevious: true });
    expect(mergeBook([{ start: 1, end: 6, recipes: [soupA] }, { start: 6, end: 11, recipes: [b] }])).toHaveLength(2);
  });

  it('is not joined when the windows are not neighbours (the one between was never read)', () => {
    const far = ai('מרק עדשים כתום', { ingredients: [{ name: 'מלח' }], steps: ['מגישים.'], pages: { from: 1, to: 1 }, continuesFromPrevious: true });
    // 1-6 and 11-16: the window 6-11 is missing, so the continuation is not on the overlap page.
    const r = mergeBook([{ start: 1, end: 6, recipes: [soupA] }, { start: 11, end: 16, recipes: [far] }]);
    expect(r).toHaveLength(2);
  });

  it('a recipe split over three windows (5-7, then 7-9, then 9-11 in book pages) is one', () => {
    const a = ai('צלי בשר', { ingredients: [{ name: 'בשר' }], steps: ['צולים.'], pages: { from: 6, to: 6 }, continuesOnNext: true });
    const b = ai('צלי בשר', { ingredients: [{ name: 'יין' }], steps: ['מוסיפים יין.'], pages: { from: 1, to: 6 }, continuesFromPrevious: true, continuesOnNext: true });
    const c = ai('צלי בשר', { ingredients: [{ name: 'פטרוזיליה' }], steps: ['מגישים.'], pages: { from: 1, to: 2 }, continuesFromPrevious: true });
    const r = mergeBook([
      { start: 1, end: 6, recipes: [a] },
      { start: 6, end: 11, recipes: [b] },
      { start: 11, end: 16, recipes: [c] },
    ]);
    expect(r).toHaveLength(1);
    expect(names(r[0] as BookRecipe)).toEqual(['בשר', 'יין', 'פטרוזיליה']);
    expect(r[0]?.pages).toEqual({ from: 6, to: 12 });
  });

  it('the "unsure" paths of the second half follow their lines to the joined recipe; the ones it dropped as repeats are dropped', () => {
    const a = ai('מרק עדשים כתום', { ingredients: [{ name: 'עדשים' }, { name: 'בצל' }], steps: ['מטגנים.', 'מבשלים.'], pages: { from: 5, to: 6 }, continuesOnNext: true, uncertain: ['groups.0.items.1', 'steps.0'] });
    const b = ai('מרק עדשים כתום', {
      ingredients: [{ name: 'בצל' }, { name: 'מלח' }, { name: 'כמון' }],
      steps: ['מבשלים.', 'טוחנים.', 'מגישים.'],
      pages: { from: 1, to: 2 },
      continuesFromPrevious: true,
      uncertain: ['groups.0.items.0', 'groups.0.items.2', 'steps.0', 'steps.2'],
    });
    const [r] = mergeBook([{ start: 1, end: 6, recipes: [a] }, { start: 6, end: 11, recipes: [b] }]);
    expect(names(r as BookRecipe)).toEqual(['עדשים', 'בצל', 'מלח', 'כמון']);
    expect(stepTexts(r as BookRecipe)).toEqual(['מטגנים.', 'מבשלים.', 'טוחנים.', 'מגישים.']);
    // a's own paths stay; b's item 2 (כמון) is now item 3; b's step 2 (מגישים) is now step 3; the repeats (בצל, "מבשלים.") are gone
    expect([...(r?.uncertain ?? [])].sort()).toEqual(['groups.0.items.1', 'groups.0.items.3', 'steps.0', 'steps.3']);
  });
});

describe('recipeKey (Fable review L4): two recipes are never one key', () => {
  it('two untitled recipes that start on the same page have different keys, stable between runs', () => {
    const a = ai('', { ingredients: [{ name: 'קמח' }], steps: ['אופים.'], pages: { from: 3, to: 3 } });
    const b = ai('', { ingredients: [{ name: 'סוכר' }], steps: ['מערבבים.'], pages: { from: 3, to: 4 } });
    const windows = [{ start: 1, end: 6, recipes: [a, b] }];
    const keys = mergeBook(windows).map((r) => recipeKey(r));
    expect(mergeBook(windows)).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(mergeBook(windows).map((r) => recipeKey(r))).toEqual(keys);
  });
  it('a recipe that is alone on its page has the plain key (page and title), no suffix', () => {
    const a = ai('פשטידה', { ingredients: [{ name: 'תרד' }], steps: ['אופים.'], pages: { from: 2, to: 2 } });
    const [first] = mergeBook([{ start: 1, end: 6, recipes: [a] }]);
    expect(recipeKey(first as BookRecipe)).toMatch(/^2:/);
    expect(recipeKey(first as BookRecipe)).not.toContain('#');
  });
});

describe('rule 4: the same title far apart is two recipes', () => {
  it('two different פשטידה on pages 20 and 80 stay two, each with its own content', () => {
    const a = ai('פשטידה', { ingredients: [{ name: 'תרד' }], steps: ['אופים.'], pages: { from: 2, to: 3 } }); // book 20-21
    const b = ai('פשטידה', { ingredients: [{ name: 'גבינה' }], steps: ['מערבבים.'], pages: { from: 4, to: 5 } }); // book 80-81
    const r = mergeBook([{ start: 19, end: 24, recipes: [a] }, { start: 77, end: 82, recipes: [b] }]);
    expect(r.map((x) => [x.title, x.pages.from])).toEqual([['פשטידה', 20], ['פשטידה', 80]]);
    expect(names(r[0] as BookRecipe)).toEqual(['תרד']);
    expect(names(r[1] as BookRecipe)).toEqual(['גבינה']);
  });
  it('the titles are left as they are (a "(2)" is added only when saving would collide)', () => {
    const a = ai('פשטידה', { ingredients: [{ name: 'תרד' }], steps: ['אופים.'], pages: { from: 2, to: 3 } });
    const b = ai('פשטידה', { ingredients: [{ name: 'גבינה' }], steps: ['מערבבים.'], pages: { from: 4, to: 5 } });
    expect(mergeBook([{ start: 19, end: 24, recipes: [a] }, { start: 77, end: 82, recipes: [b] }]).map((x) => x.title)).toEqual(['פשטידה', 'פשטידה']);
  });
});

describe('rule 5: what is not a recipe, and what is half of one', () => {
  it('a recipe with no ingredients and no steps is dropped', () => {
    const empty = ai('עמוד קישוט', { pages: { from: 1, to: 1 } });
    const [only, ...rest] = mergeBook([{ start: 1, end: 6, recipes: [empty, ai('עוגה', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 2, to: 3 } })] }]);
    expect(only?.title).toBe('עוגה');
    expect(rest).toEqual([]);
  });
  it('with only ingredients it is kept and marked as missing its steps; with only steps, missing its ingredients', () => {
    const [a, b] = mergeBook([
      {
        start: 1,
        end: 6,
        recipes: [ai('סלט כרוב', { ingredients: [{ name: 'כרוב' }], pages: { from: 1, to: 1 } }), ai('מרינדה', { steps: ['מערבבים הכל.'], pages: { from: 2, to: 2 } })],
      },
    ]);
    expect([a?.incomplete, b?.incomplete]).toEqual(['steps', 'ingredients']);
  });
});

describe('a whole book', () => {
  it('40 one-page recipes over the 8 windows of a 40-page book come out in page order, each once (every overlap page was seen twice)', () => {
    const windows = planWindows(40).map((w) => ({
      start: w.start,
      end: w.end,
      recipes: Array.from({ length: w.end - w.start + 1 }, (_, i) => ai(`מתכון ${w.start + i}`, { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: i + 1, to: i + 1 } })),
    }));
    expect(windows).toHaveLength(8);
    expect(windows.flatMap((w) => w.recipes)).toHaveLength(47); // 40 pages + 7 overlap pages
    const r = mergeBook(windows);
    expect(r.map((x) => x.title)).toEqual(Array.from({ length: 40 }, (_, i) => `מתכון ${i + 1}`));
    expect(r.map((x) => x.pages)).toEqual(Array.from({ length: 40 }, (_, i) => ({ from: i + 1, to: i + 1 })));
  });
});

describe('purity', () => {
  const windows = [
    { start: 1, end: 6, recipes: [ai('מרק', { ingredients: CAKE.slice(0, 2), steps: ['מבשלים.'], pages: { from: 5, to: 6 }, continuesOnNext: true, cover: COVER, uncertain: ['steps.0'] })] },
    { start: 6, end: 11, recipes: [ai('מרק', { ingredients: CAKE.slice(1), steps: ['מגישים.'], pages: { from: 1, to: 2 }, continuesFromPrevious: true }), ai('עוגה', { ingredients: CAKE, steps: CAKE_STEPS, pages: { from: 4, to: 5 } })] },
  ];
  it('never changes its input (frozen all the way down)', () => {
    expect(() => mergeBook(deepFreeze(structuredClone(windows)))).not.toThrow();
  });
  it('gives the same answer twice, and its result shares nothing with the input', () => {
    const input = structuredClone(windows);
    const a = mergeBook(input);
    const b = mergeBook(input);
    expect(a).toEqual(b);
    const first = a[0] as BookRecipe;
    first.groups[0]?.items.push({ id: 'x' } as never);
    first.steps.push({ text: 'שונה' } as never);
    expect(input).toEqual(windows);
  });
});
