import { describe, expect, it } from 'vitest';
import { aiResultSchema, allowedIdsOf } from '../model/importSchema';
import { seedItems, type OptionItem } from '../model/options';
import { isProfileStale, profileBasis } from '../model/profile';
import { convertFahrenheit, convertUsUnit, hashtagSuggestions, importOptionsOf, toDraft, type Lists } from './draft';

// Seeded option lists with generated ids, like a real family (labels Hebrew, systemKeys set).
let n = 0;
const listOf = (id: Parameters<typeof seedItems>[0]): OptionItem[] =>
  seedItems(id).map((s) => ({ id: `${id.slice(0, 3)}${(n++).toString(36).padStart(4, '0')}Xq7Lm2`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
const LISTS: Lists = {
  course: listOf('course'),
  mainIngredient: listOf('mainIngredient'),
  cuisine: listOf('cuisine'),
  diet: listOf('diet'),
  occasion: listOf('occasion'),
  unit: listOf('unit'),
};
const byKey = (l: OptionItem[], k: string) => {
  const i = l.find((x) => x.systemKey === k);
  if (!i) throw new Error(k);
  return i;
};
const CUP = byKey(LISTS.unit, 'cup');
const G = byKey(LISTS.unit, 'g');
const ML = byKey(LISTS.unit, 'ml');

describe('importOptionsOf', () => {
  it('sends active items as id + label only', () => {
    const lists = { ...LISTS, course: [...LISTS.course, { ...LISTS.course[0]!, id: 'archivedCourse01', archived: true }] }; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    const o = importOptionsOf(lists);
    expect(o.course.some((c) => c.id === 'archivedCourse01')).toBe(false);
    expect(Object.keys(o.unit[0] ?? {})).toEqual(['id', 'label']);
  });
});

describe('convertUsUnit', () => {
  it('ounces and pounds → grams, with the original kept', () => {
    expect(convertUsUnit(8, 'oz', null, LISTS.unit)).toEqual({ qty: 227, unitId: G.id, note: 'במקור: 8 oz' });
    expect(convertUsUnit(1.5, 'pounds', null, LISTS.unit)).toEqual({ qty: 680, unitId: G.id, note: 'במקור: 1.5 pounds' });
    expect(convertUsUnit(1, 'stick', null, LISTS.unit)?.qty).toBe(113);
  });
  it('fluid ounces → ml (not grams)', () => {
    expect(convertUsUnit(4, 'fl oz', null, LISTS.unit)).toEqual({ qty: 118, unitId: ML.id, note: 'במקור: 4 fl oz' });
  });
  it('cups map to the family cup when the AI found no unit; a mapped unit is left alone', () => {
    expect(convertUsUnit(2, 'cups', null, LISTS.unit)).toEqual({ qty: 2, unitId: CUP.id, note: 'במקור: 2 cups' });
    expect(convertUsUnit(2, 'cups', CUP.id, LISTS.unit)).toBeNull();
  });
  it('Hebrew units and empty units are not touched', () => {
    expect(convertUsUnit(2, 'כוסות', CUP.id, LISTS.unit)).toBeNull();
    expect(convertUsUnit(null, '', null, LISTS.unit)).toBeNull();
  });
});

describe('convertFahrenheit', () => {
  it('converts oven temperatures and shows both', () => {
    expect(convertFahrenheit('אופים ב-350°F כ-30 דקות')).toBe('אופים ב-175°C (350°F) כ-30 דקות');
    expect(convertFahrenheit('Bake at 425 degrees F.')).toBe('Bake at 220°C (425°F).');
    expect(convertFahrenheit('מחממים ל-400 מעלות פרנהייט')).toBe('מחממים ל-205°C (400°F)');
  });
  it('leaves Celsius and non-oven numbers alone', () => {
    expect(convertFahrenheit('אופים ב-180 מעלות')).toBe('אופים ב-180 מעלות');
    expect(convertFahrenheit('100F')).toBe('100F');
  });
});

describe('hashtagSuggestions', () => {
  it('matches Hebrew hashtags to labels and English ones through aliases', () => {
    const s = hashtagSuggestions(['טבעוני', 'glutenfree', 'עוגות', '#ראש_השנה', 'yummy'], LISTS, {});
    expect(s.map((x) => [x.list, x.label])).toEqual([
      ['diet', 'טבעוני'],
      ['diet', 'ללא גלוטן'],
      ['course', 'עוגות'],
      ['occasion', 'ראש השנה'],
    ]);
  });
  it('skips what the recipe already has', () => {
    const vegan = byKey(LISTS.diet, 'vegan');
    expect(hashtagSuggestions(['vegan', 'טבעוני'], LISTS, { diet: [vegan.id] })).toEqual([]);
  });
});

describe('toDraft', () => {
  const allowed = allowedIdsOf(importOptionsOf(LISTS));
  const parse = (r: unknown) => aiResultSchema(allowed).parse({ recipes: [r], noRecipeReason: '' }).recipes[0];
  const ai = parse({
    title: 'לחם בננה',
    titleOriginal: 'Banana bread',
    story: '',
    servings: 8,
    prepMin: 15,
    cookMin: null,
    kashrut: null,
    groups: [
      {
        title: '',
        items: [
          { qty: 3, unitId: null, unitText: '', name: 'בננות בשלות', note: '', original: '3 ripe bananas' },
          { qty: 8, unitId: null, unitText: 'oz', name: 'חמאה', note: 'רכה', original: '8 oz butter, soft' },
          { qty: null, unitId: null, unitText: '', name: 'מלח', note: 'כמות לא צוינה', original: 'salt' },
        ],
      },
    ],
    steps: [{ text: 'אופים ב-350°F כשעה.', original: 'Bake at 350°F for about an hour.' }],
    courseIds: [],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: ['vegan'],
    uncertain: ['groups.0.items.2', 'steps.0', 'cookMin'],
    sourceLanguage: 'en',
  });
  it('builds content with fresh ids, conversions and highlights', () => {
    if (!ai) throw new Error('no recipe');
    const d = toDraft(ai, LISTS);
    const items = d.content.ingredientGroups[0]?.items ?? [];
    expect(items.map((i) => i.name)).toEqual(['בננות בשלות', 'חמאה', 'מלח']);
    expect(items[1]).toMatchObject({ qty: 227, unitId: G.id, note: 'רכה · במקור: 8 oz' });
    expect(d.uncertain.has(`item:${items[2]?.id}`)).toBe(true);
    expect(d.uncertain.has(`step:${d.content.steps[0]?.id}`)).toBe(true);
    expect(d.uncertain.has('cookMin')).toBe(true);
    expect(d.content.steps[0]?.text).toBe('אופים ב-175°C (350°F) כשעה.');
    expect(d.originals[items[0]?.id ?? '']).toBe('3 ripe bananas');
    expect(d.titleOriginal).toBe('Banana bread');
    expect(d.suggestions.map((s) => s.label)).toEqual(['טבעוני']);
    expect(d.language).toBe('en');
    expect(new Set(items.map((i) => i.id)).size).toBe(3);
  });

  it('sets content.nutrition from AI nutrition with fingerprint when provided, or falls back to local estimation', () => {
    if (!ai) throw new Error('no recipe');
    const withAi = toDraft({ ...ai, nutrition: { calories: 1450.4, proteinG: 22.34, carbsG: 180.55, fatG: 65.12, fiberG: 14.08 } }, LISTS);
    expect(withAi.content.nutrition).toMatchObject({
      calories: 1450,
      proteinG: 22.3,
      carbsG: 180.6,
      fatG: 65.1,
      fiberG: 14.1,
      source: 'ai',
    });
    expect(withAi.content.nutrition?.ingredientsFingerprint).toBeTruthy();

    const withoutAi = toDraft(ai, LISTS);
    expect(withoutAi.content.nutrition?.source).toBe('local');
    expect(withoutAi.content.nutrition?.calories).toBeGreaterThan(0);
  });

  it('carries the nutrition extras the AI gave (and leaves out the ones it could not estimate)', () => {
    if (!ai) throw new Error('no recipe');
    const d = toDraft({ ...ai, nutrition: { calories: 2900, proteinG: 38, carbsG: 390, fatG: 130, fiberG: 12, sugarG: 180.44, satFatG: 80.06, sodiumMg: 1200.4, weightG: null } }, LISTS);
    expect(d.content.nutrition).toMatchObject({ sugarG: 180.4, satFatG: 80.1, sodiumMg: 1200 });
    expect(d.content.nutrition && 'weightG' in d.content.nutrition).toBe(false);
  });

  it('carries the AI profile into the content with no hand-set fields and the basis of the draft', () => {
    if (!ai) throw new Error('no recipe');
    const profile = {
      difficulty: 1 as const,
      kidsCanHelp: true,
      waitMin: 0,
      spice: 0 as const,
      freezable: true,
      allergens: ['dairy' as const, 'gluten' as const, 'eggs' as const],
      equipment: ['oven' as const],
      clarity: { score: 3 as const, fixes: ['לא צוין גודל התבנית.'] },
    };
    const d = toDraft({ ...ai, profile }, LISTS);
    expect(d.content.profile).toEqual({ ...profile, manual: [], basis: profileBasis(d.content) });
    expect(isProfileStale(d.content)).toBe(false);
    // Without an AI profile (the JSON-LD fallback when the AI is down) the recipe simply has none.
    expect('profile' in toDraft({ ...ai, profile: null }, LISTS).content).toBe(false);
  });
});

describe('toDraft: meat makes the recipe kashrut meat', () => {
  const allowed = allowedIdsOf(importOptionsOf(LISTS));
  const recipeWith = (kashrut: 'meat' | 'dairy' | 'parve' | null, ...names: string[]) => {
    const r = aiResultSchema(allowed).parse({
      recipes: [
        {
          title: 'פרגיות בתנור',
          titleOriginal: 'פרגיות בתנור',
          story: '',
          servings: 4,
          prepMin: 15,
          cookMin: 45,
          kashrut,
          groups: [{ title: '', items: names.map((name) => ({ qty: 500, unitId: null, unitText: 'גרם', name, note: '', original: name })) }],
          steps: [{ text: 'אופים 45 דקות.', original: 'אופים 45 דקות.' }],
          courseIds: [],
          mainIngredientIds: [],
          cuisineIds: [],
          dietIds: [],
          occasionIds: [],
          hashtags: [],
          uncertain: [],
          sourceLanguage: 'he',
        },
      ],
      noRecipeReason: '',
    }).recipes[0];
    if (!r) throw new Error('no recipe');
    return r;
  };

  it('parve from the AI with פרגיות becomes meat, with a note naming the ingredient', () => {
    const d = toDraft(recipeWith('parve', 'פרגיות', 'שמן זית'), LISTS);
    expect(d.content.kashrut).toBe('meat');
    expect(d.kashrutNote).toBe('סומן בשרי כי יש: פרגיות');
  });
  it('an empty kashrut becomes meat too', () => {
    const d = toDraft(recipeWith(null, 'חזה עוף', 'פפריקה'), LISTS);
    expect(d.content.kashrut).toBe('meat');
    expect(d.kashrutNote).toBe('סומן בשרי כי יש: חזה עוף');
  });
  it('already meat: no note; dairy is left for the editor warning', () => {
    const meat = toDraft(recipeWith('meat', 'פרגיות'), LISTS);
    expect(meat.content.kashrut).toBe('meat');
    expect(meat.kashrutNote).toBeNull();
    const dairy = toDraft(recipeWith('dairy', 'פרגיות', 'שמנת'), LISTS);
    expect(dairy.content.kashrut).toBe('dairy');
    expect(dairy.kashrutNote).toBeNull();
  });
  it('no meat: parve stays parve and there is no note; a look-alike (שוקולד, חלב כבשים) is not meat', () => {
    const cake = toDraft(recipeWith('parve', 'קמח', 'שוקולד מריר', 'סוכר'), LISTS);
    expect(cake.content.kashrut).toBe('parve');
    expect(cake.kashrutNote).toBeNull();
    const cheese = toDraft(recipeWith(null, 'חלב כבשים', 'אבקת מרק בטעם עוף'), LISTS);
    expect(cheese.content.kashrut).toBeNull();
    expect(cheese.kashrutNote).toBeNull();
  });
  it('a list with several meats names them (a book recipe saved by bookRecipeContent goes through toDraft too)', () => {
    const d = toDraft(recipeWith('parve', 'אסאדו', 'בשר טחון', 'מלח'), LISTS);
    expect(d.content.kashrut).toBe('meat');
    expect(d.kashrutNote).toBe('סומן בשרי כי יש: אסאדו, בשר טחון');
  });
});
