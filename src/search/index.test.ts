import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { buildIndex, toSearchDoc, type SearchDoc } from './index';

const CUISINE_IRAQI = 'oIr7aQ1wE3rT5yU9iO0p';
const COURSE_SOUP = 'cK4nB6vC8xZ2aS3dF5gH';
const DIET_VEGAN = 'dV1gN7mQ4wE9rT2yU6iO';
const LABELS = new Map<string, string>([
  [CUISINE_IRAQI, 'עיראקי'],
  [COURSE_SOUP, 'מרקים'],
  [DIET_VEGAN, 'טבעוני'],
]);
const labelFor = (id: string) => LABELS.get(id) ?? null;

function recipe(id: string, over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id,
    source: MANUAL_SOURCE,
    createdBy: 'uA1',
    updatedBy: 'uA1',
    version: 1,
    schemaVersion: 2,
    createdAt: null,
    updatedAt: null,
    deletedAt: null,
    deletedBy: null,
    layout: null,
    parentRecipeId: null,
    versionLabel: '',
    createdAtRaw: null,
    ...over,
  };
}
const group = (title: string, names: string[]) => ({
  id: 'gR4tY7uI9oP1aS3dF5gH',
  title,
  items: names.map((name, i) => ({ id: `iT${i}kL2mN4bV6cX8zQ0wE`, qty: null, unitId: null, name, note: '' })),
});

const R_SOUP = 'rC8mWq2Lp5Zx1Vb7Nk3T';
const R_LENTIL = 'rH3jK5lP7oI9uY1tR2eW';
const R_SALAD = 'rQ9wE2rT4yU6iO8pA1sD';
const R_YEAST = 'rZ5xC7vB9nM1qW3eR4tY';
const R_QUICK = 'rL6kJ8hG0fD2sA4pO6iU';
const R_EGGS = 'rP0oI2uY4tR6eW8qA1sD';
const R_TOMATO = 'rM7nB9vC1xZ3lK5jH7gF';
const R_KUBBA = 'rS2dF4gH6jK8lQ0wE3rT';
const R_PIE = 'rU5yT7rE9wQ1aS3dF6gH';

const ALL: Recipe[] = [
  recipe(R_SOUP, {
    title: 'מרק עוף של סבתא',
    fromPerson: 'סבתא רוחמה',
    story: 'המרק שהיא הכינה כל יום שישי.',
    ingredientGroups: [group('', ['עוף שלם', 'גזר', 'בצל'])],
    courseIds: [COURSE_SOUP],
  }),
  recipe(R_LENTIL, {
    title: 'מרק עדשים כתומות',
    ingredientGroups: [group('לציפוי', ['עדשים כתומות', 'ובצל קצוץ'])],
  }),
  recipe(R_SALAD, { title: 'סלט עדשים שחורות', ingredientGroups: [group('', ['עדשים שחורות', 'לימון'])] }),
  recipe(R_YEAST, { title: 'עוּגַת שְׁמָרִים', story: 'עוגה לשבת עם קינמון' }),
  recipe(R_QUICK, { title: 'עוגה בחושה', ingredientGroups: [group('', ['קקאו', 'קמח'])] }),
  recipe(R_EGGS, { title: 'Breakfast scramble', ingredientGroups: [group('', ['2 egg', 'butter'])] }),
  recipe(R_TOMATO, { title: 'Summer salad', ingredientGroups: [group('', ['3 Tomato', 'basil'])] }),
  recipe(R_KUBBA, { title: 'קובה סלק', cuisineIds: [CUISINE_IRAQI], dietIds: [DIET_VEGAN] }),
  recipe(R_PIE, { title: 'פשטידת ירקות', story: 'מתכון עם עוף שנשאר מהשבת' }),
];

function idx(recipes: Recipe[] = ALL) {
  return buildIndex(recipes.map((r) => toSearchDoc(r, labelFor)));
}
const ids = (hits: { id: string }[]) => hits.map((h) => h.id);

describe('toSearchDoc', () => {
  it('collects ingredient names and group titles', () => {
    const d = toSearchDoc(ALL[1] as Recipe, labelFor);
    expect(d.ingredients).toContain('לציפוי');
    expect(d.ingredients).toContain('עדשים כתומות');
    expect(d.ingredients).toContain('ובצל קצוץ');
  });

  it('turns every axis id into its label and skips unknown ids', () => {
    const d = toSearchDoc(
      recipe(R_KUBBA, {
        courseIds: [COURSE_SOUP, 'xX9zZ9zZ9zZ9zZ9zZ9zZ'],
        cuisineIds: [CUISINE_IRAQI],
        dietIds: [DIET_VEGAN],
        mainIngredientIds: ['nope'],
        occasionIds: [],
      }),
      labelFor,
    );
    expect(d.tags.split(' ')).toEqual(expect.arrayContaining(['מרקים', 'עיראקי', 'טבעוני']));
    expect(d.tags).not.toContain('xX9z');
    expect(d.tags).not.toContain('nope');
    expect(d.id).toBe(R_KUBBA);
  });

  it('copies title, story and person, and tolerates empty recipes', () => {
    const d = toSearchDoc(recipe(R_PIE), labelFor);
    expect(d).toEqual({ id: R_PIE, title: '', ingredients: '', story: '', fromPerson: '', tags: '' });
  });
});

describe('buildIndex / search', () => {
  it('reports its size', () => {
    expect(idx().size).toBe(ALL.length);
    expect(buildIndex([]).size).toBe(0);
  });

  it('returns nothing for empty, blank or punctuation-only queries', () => {
    const i = idx();
    expect(i.search('')).toEqual([]);
    expect(i.search('   ')).toEqual([]);
    expect(i.search('!?,')).toEqual([]);
    expect(buildIndex([]).search('מרק')).toEqual([]);
  });

  it('finds a title with or without niqqud, and by Hebrew plural', () => {
    const i = idx();
    expect(ids(i.search('מרק'))).toContain(R_SOUP);
    expect(ids(i.search('מָרָק'))).toContain(R_SOUP);
    expect(ids(i.search('מרקים'))).toContain(R_SOUP);
    expect(ids(i.search('עוף'))).toContain(R_SOUP);
  });

  it('is not thrown off by niqqud and final letters in the stored text', () => {
    const i = idx();
    expect(ids(i.search('שמרים'))).toContain(R_YEAST);
    expect(ids(i.search('שמרים'))[0]).toBe(R_YEAST);
    expect(ids(i.search('שְׁמָרִים'))).toContain(R_YEAST);
  });

  it('matches singular and plural of the same word', () => {
    const i = idx();
    expect(ids(i.search('עוגה'))).toEqual(expect.arrayContaining([R_QUICK]));
    expect(ids(i.search('עוגות'))).toEqual(expect.arrayContaining([R_QUICK]));
    expect(ids(i.search('והעוגה'))).toEqual(expect.arrayContaining([R_QUICK]));
    expect(ids(i.search('העוגות'))).toEqual(expect.arrayContaining([R_QUICK]));
  });

  // Known limitation: the construct form "עוגת" is not folded into "עוגה". The reverse works
  // only because the stem "עוג" is a prefix of "עוגת" (prefix search), so "עוגה" also finds
  // "עוגת שמרים", while a query for the construct form does not find recipes that only say "עוגה".
  it('finds the construct form through the stem prefix', () => {
    expect(ids(idx().search('עוגה'))).toEqual(expect.arrayContaining([R_YEAST, R_QUICK]));
  });

  it('matches a Hebrew prefix letter either way (בצל / ובצל)', () => {
    const i = idx();
    // the ingredient says "ובצל קצוץ"
    expect(ids(i.search('בצל'))).toEqual(expect.arrayContaining([R_LENTIL, R_SOUP]));
    // the ingredient says "בצל"
    expect(ids(i.search('ובצל'))).toEqual(expect.arrayContaining([R_LENTIL, R_SOUP]));
  });

  it('matches English plurals and case', () => {
    const i = idx();
    expect(ids(i.search('Eggs'))).toContain(R_EGGS);
    expect(ids(i.search('TOMATOES'))).toContain(R_TOMATO);
    expect(ids(i.search('tomato'))).toContain(R_TOMATO);
  });

  it('finds a recipe by an option label that comes only through labelFor', () => {
    const hits = idx().search('עיראקי');
    expect(ids(hits)).toEqual([R_KUBBA]);
    expect(ids(idx().search('טבעוני'))).toEqual([R_KUBBA]);
    // with a labelFor that does not know the id, the label is not searchable
    const blind = buildIndex(ALL.map((r) => toSearchDoc(r, () => null)));
    expect(blind.search('עיראקי')).toEqual([]);
  });

  it('finds recipes by the person they came from', () => {
    expect(ids(idx().search('רוחמה'))).toEqual([R_SOUP]);
    expect(ids(idx().search('סבתא רוחמה'))).toEqual([R_SOUP]);
  });

  it('requires every word (AND)', () => {
    const i = idx();
    expect(ids(i.search('מרק עדשים'))).toEqual([R_LENTIL]);
    expect(ids(i.search('עדשים'))).toEqual(expect.arrayContaining([R_LENTIL, R_SALAD]));
    expect(i.search('מרק קינמון בצלצלים')).toEqual([]);
  });

  it('supports prefixes for words of 2+ letters', () => {
    const i = idx();
    expect(ids(i.search('עדש'))).toEqual(expect.arrayContaining([R_LENTIL, R_SALAD]));
    expect(ids(i.search('Brea'))).toContain(R_EGGS);
  });

  it('tolerates one typo in long words only', () => {
    const i = idx();
    expect(ids(i.search('קינומון'))).toContain(R_YEAST); // 7 letters, fuzzy
    expect(i.search('קמד')).toEqual([]); // short, no fuzzy
  });

  it('ranks title matches above story-only matches', () => {
    const hits = idx().search('עוף');
    expect(ids(hits)).toEqual(expect.arrayContaining([R_SOUP, R_PIE]));
    expect(ids(hits).indexOf(R_SOUP)).toBeLessThan(ids(hits).indexOf(R_PIE));
    expect((hits[0] as { score: number }).score).toBeGreaterThan(0);
  });

  it('returns the matched normalised index terms', () => {
    const hit = idx()
      .search('מרקים')
      .find((h) => h.id === R_SOUP);
    expect(hit).toBeDefined();
    expect(hit?.terms).toContain('מרק');
    expect(hit?.terms.every((t) => t === t.toLowerCase() && !/[֑-ׇ]/.test(t))).toBe(true);
  });

  it('does not treat HTML in text as anything special', () => {
    const docs: SearchDoc[] = [
      { id: 'rX1', title: '<script>alert(1)</script> מרק', ingredients: '', story: '', fromPerson: '', tags: '' },
    ];
    const i = buildIndex(docs);
    expect(ids(i.search('script'))).toEqual(['rX1']);
    expect(ids(i.search('מרק'))).toEqual(['rX1']);
  });

  it('survives a very long query', () => {
    const t0 = performance.now();
    const hits = idx().search('מרק עדשים '.repeat(500));
    expect(performance.now() - t0).toBeLessThan(500);
    expect(Array.isArray(hits)).toBe(true);
    expect(idx().search('א'.repeat(5000))).toEqual([]);
  });

  it('indexes a 300-recipe collection and answers 50 searches in under 500 ms', () => {
    const words = ['מרק', 'עוף', 'בצל', 'שמרים', 'עוגה', 'עדשים', 'ירקות', 'לימון', 'קמח', 'שמן זית', 'tomato', 'eggs'];
    const many: Recipe[] = Array.from({ length: 300 }, (_, n) =>
      recipe(`r${String(n).padStart(3, '0')}Ab7Kq2Lp5Zx1Vb7N`, {
        title: `${words[n % words.length]} ${words[(n * 7) % words.length]} מספר ${n}`,
        story: Array.from({ length: 60 }, (_, k) => words[(n + k) % words.length]).join(' '),
        fromPerson: n % 3 === 0 ? 'סבתא רוחמה' : 'דודה שרה',
        ingredientGroups: [group('', words.slice(n % 5, (n % 5) + 6))],
        cuisineIds: n % 2 ? [CUISINE_IRAQI] : [],
      }),
    );
    const queries = ['מרק', 'עוף בצל', 'שמרים', 'עוגות', 'tomatoes', 'רוחמה', 'עיראקי', 'קמח לימון', 'ירקות שמן', 'לא קיים'];
    const t0 = performance.now();
    const index = idx(many);
    let total = 0;
    for (let k = 0; k < 50; k++) total += index.search(queries[k % queries.length] as string).length;
    expect(performance.now() - t0).toBeLessThan(500);
    expect(index.size).toBe(300);
    expect(total).toBeGreaterThan(0);
  });
});
