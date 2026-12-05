import { describe, expect, it } from 'vitest';
import { buildIngredientsFingerprint } from '../calc/nutrition';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, LIMITS, type RecipeContent } from '../model/recipe';
import { appendParsedItems, autoKashrut, fromForm, ingredientCount, meatItemsOf, move, moveItemToGroup, newItem, reconcileContentNutrition, toForm, toggleDiet, type FormGroup, type FormItem } from './editorForm';
import type { ParsedGroup } from './parseIngredientLines';

const shakshuka: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'שַׁקְשׁוּקָה של אבא',
  servings: 4,
  prepMin: 10,
  cookMin: 20,
  ingredientGroups: [
    {
      id: 'gSh4k1Lm2Nb3',
      title: '',
      items: [
        { id: 'iEgg5Vc6Xz7A', qty: 6, unitId: 'uPc8Qw9Er0Ty', name: 'ביצים', note: '' },
        { id: 'iTom1As2Df3G', qty: 1.5, unitId: 'uKg4Hj5Kl6Zx', name: 'עגבניות', note: 'בשלות מאוד' },
      ],
    },
  ],
  steps: [{ id: 'sSt7Cv8Bn9Mq', text: 'מטגנים בצל', timerSec: 300, imageId: 'families/fA7kQ2mZ9xLp3Rt8Wv1N/step_Qw8Er7Ty' }],
  coverImageId: 'families/fA7kQ2mZ9xLp3Rt8Wv1N/cover_x9Kq2LmZ',
};

describe('toForm / fromForm', () => {
  it('round-trips a recipe', () => {
    const { content, errors } = fromForm(toForm(shakshuka));
    expect(errors).toEqual([]);
    expect(content).toEqual(shakshuka);
  });
  it('starts a new recipe with one empty group and one empty step, and saves them as nothing', () => {
    const f = toForm(EMPTY_CONTENT);
    expect(f.groups).toHaveLength(1);
    expect(f.steps).toHaveLength(1);
    const { content, errors } = fromForm({ ...f, title: 'מרק' });
    expect(errors).toEqual([]);
    expect(content.ingredientGroups[0]?.items).toEqual([]);
    expect(content.steps).toEqual([]);
  });
  it('reports a missing title, bad numbers and unreadable quantities with field ids', () => {
    const f = toForm(shakshuka);
    const bad = { ...f, title: ' ', servings: '0', prepMin: 'רבע שעה', groups: [{ id: 'g1', title: '', items: [{ ...newItem(), id: 'iBad1Qw2Er3T', qtyText: 'קצת', name: 'מלח' }] }] };
    const ids = fromForm(bad).errors.map((e) => e.fieldId);
    expect(ids).toEqual(['f-title', 'f-servings', 'f-prep', 'qty-iBad1Qw2Er3T']);
  });
  it('flags a row with a quantity but no name', () => {
    const f = toForm(EMPTY_CONTENT);
    const g = { id: 'g1', title: '', items: [{ ...newItem(), id: 'iNoName1Ab2C', qtyText: '2' }] };
    expect(fromForm({ ...f, title: 'x', groups: [g] }).errors.map((e) => e.fieldId)).toEqual(['name-iNoName1Ab2C']);
  });
  it('counts more than 100 ingredients across groups as an error', () => {
    const f = toForm(EMPTY_CONTENT);
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ ...newItem(), name: `רכיב ${i}` }));
    const groups = [{ id: 'g1', title: 'א', items: rows(60) }, { id: 'g2', title: 'ב', items: rows(41) }];
    expect(fromForm({ ...f, title: 'x', groups }).errors.map((e) => e.fieldId)).toContain('add-group');
  });
});

describe('move', () => {
  it('moves within bounds and ignores moves past the ends', () => {
    expect(move(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(move(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
    expect(move(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });
});

describe('moveItemToGroup and optional ingredients', () => {
  it('moves an ingredient item from one group to another', () => {
    const i1 = { ...newItem(), id: 'i1aaaaaaaaaa', name: 'קמח' };
    const i2 = { ...newItem(), id: 'i2aaaaaaaaaa', name: 'מים', optional: true };
    const i3 = { ...newItem(), id: 'i3aaaaaaaaaa', name: 'שוקולד' };
    const groups = [
      { id: 'g1aaaaaaaaaa', title: 'לבצק', items: [i1, i2] },
      { id: 'g2aaaaaaaaaa', title: 'למילוי', items: [i3] },
    ];
    const next = moveItemToGroup(groups, 0, 1, 1);
    expect(next[0]?.items.map((x) => x.name)).toEqual(['קמח']);
    expect(next[1]?.items.map((x) => x.name)).toEqual(['שוקולד', 'מים']);
    expect(next[1]?.items[1]?.optional).toBe(true);
  });

  it('preserves optional: true on round-trip', () => {
    const withOpt: RecipeContent = {
      ...shakshuka,
      ingredientGroups: [
        {
          id: 'gSh4k1Lm2Nb3',
          title: '',
          items: [
            { id: 'iEgg5Vc6Xz7A', qty: 6, unitId: 'uPc8Qw9Er0Ty', name: 'ביצים', note: '', optional: true },
          ],
        },
      ],
    };
    const { content, errors } = fromForm(toForm(withOpt));
    expect(errors).toEqual([]);
    expect(content.ingredientGroups[0]?.items[0]?.optional).toBe(true);
  });
});

describe('toggleDiet', () => {
  const keys = { vegan: 'oVegan1aaaaa', vegetarian: 'oVeget1aaaaa' };
  it('ticking vegan also ticks vegetarian', () => {
    expect(toggleDiet([], keys.vegan, keys)).toEqual([keys.vegan, keys.vegetarian]);
  });
  it('unticking vegetarian also unticks vegan; unticking vegan keeps vegetarian', () => {
    expect(toggleDiet([keys.vegan, keys.vegetarian], keys.vegetarian, keys)).toEqual([]);
    expect(toggleDiet([keys.vegan, keys.vegetarian], keys.vegan, keys)).toEqual([keys.vegetarian]);
  });
  it('works when the family has no vegan item', () => {
    expect(toggleDiet([], 'oGlutenFree1', {})).toEqual(['oGlutenFree1']);
  });
});

describe('appendParsedItems (UX C1)', () => {
  const row = (id: string, name: string, extra: Partial<FormItem> = {}): FormItem => ({ id, qtyText: '', unitId: null, name, note: '', ...extra });
  const parsed = (title: string | null, ...names: string[]): ParsedGroup => ({ title, items: names.map((n, i) => row(`p${title ?? 'x'}${i}Zq8Lm2Kv`, n, { qtyText: String(i + 1) })) });
  const base = (): FormGroup[] => [
    { id: 'gDough4Xc9Vb', title: 'לבצק', items: [row('iFlour7Qa2Ws', 'קמח', { qtyText: '2' })] },
    { id: 'gFill3Nm8Kj', title: 'למילוי', items: [row('iCheese5Rt1Yu', 'גבינה')] },
  ];

  it('appends to the chosen group and leaves the others alone', () => {
    const { groups, added } = appendParsedItems(base(), 'gDough4Xc9Vb', [parsed(null, 'סוכר', 'מלח')]);
    expect(added).toBe(2);
    expect(groups[0]?.items.map((i) => i.name)).toEqual(['קמח', 'סוכר', 'מלח']);
    expect(groups[1]).toEqual(base()[1]);
  });

  it('replaces a single empty starter row', () => {
    const start: FormGroup[] = [{ id: 'gOnly2Ab3Cd', title: '', items: [row('iEmpty9Zx8Cv', '')] }];
    const { groups } = appendParsedItems(start, 'gOnly2Ab3Cd', [parsed(null, 'ביצים')]);
    expect(groups[0]?.items.map((i) => i.name)).toEqual(['ביצים']);
  });

  it('does not replace a lone row that has something in it (a quantity, a note, a unit)', () => {
    for (const extra of [{ qtyText: '3' }, { note: 'קצוץ' }, { unitId: 'uCup7Kq2Lm9XaB' }]) {
      const start: FormGroup[] = [{ id: 'gOnly2Ab3Cd', title: '', items: [row('iHalf1Pl2Oi', '', extra)] }];
      expect(appendParsedItems(start, 'gOnly2Ab3Cd', [parsed(null, 'ביצים')]).groups[0]?.items).toHaveLength(2);
    }
  });

  it('replaces the row the text was pasted into when it is empty, in place', () => {
    const start: FormGroup[] = [{ id: 'gOnly2Ab3Cd', title: '', items: [row('iA1Aa1Aa1Aa1', 'א'), row('iEmpty9Zx8Cv', ''), row('iC3Cc3Cc3Cc3', 'ג')] }];
    const { groups, firstItemId } = appendParsedItems(start, 'gOnly2Ab3Cd', [parsed(null, 'ב1', 'ב2')], 'iEmpty9Zx8Cv');
    expect(groups[0]?.items.map((i) => i.name)).toEqual(['א', 'ב1', 'ב2', 'ג']);
    expect(firstItemId).toBe(groups[0]?.items[1]?.id);
  });

  it('a pasted-into row that already has text is kept, and the new rows go to the end', () => {
    const { groups } = appendParsedItems(base(), 'gDough4Xc9Vb', [parsed(null, 'סוכר')], 'iFlour7Qa2Ws');
    expect(groups[0]?.items.map((i) => i.name)).toEqual(['קמח', 'סוכר']);
  });

  it('titled groups follow the chosen group, in order', () => {
    const { groups, added } = appendParsedItems(base(), 'gDough4Xc9Vb', [parsed(null, 'סוכר'), parsed('לרוטב', 'סויה'), parsed('לקישוט', 'פטרוזיליה')]);
    expect(added).toBe(3);
    expect(groups.map((g) => g.title)).toEqual(['לבצק', 'לרוטב', 'לקישוט', 'למילוי']);
    expect(groups[1]?.id).toMatch(/^[A-Za-z0-9]{12}$/);
  });

  it('a text that starts with a heading names an untouched, untitled group', () => {
    const start: FormGroup[] = [{ id: 'gOnly2Ab3Cd', title: '', items: [row('iEmpty9Zx8Cv', '')] }];
    const { groups, added } = appendParsedItems(start, 'gOnly2Ab3Cd', [parsed('לבצק', 'קמח', 'מים'), parsed('למילוי', 'גבינה')]);
    expect(added).toBe(3);
    expect(groups.map((g) => [g.id === 'gOnly2Ab3Cd', g.title, g.items.map((i) => i.name)])).toEqual([
      [true, 'לבצק', ['קמח', 'מים']],
      [false, 'למילוי', ['גבינה']],
    ]);
  });

  it('keeps to ten groups and a hundred ingredients in the whole form', () => {
    const many: FormGroup[] = Array.from({ length: 9 }, (_, i) => ({ id: `g${i}Aa1Bb2Cc3D`, title: `קבוצה ${i + 1}`, items: [row(`i${i}Aa1Bb2Cc3D`, `רכיב ${i}`)] }));
    const { groups } = appendParsedItems(many, 'g0Aa1Bb2Cc3D', [parsed('חדשה א', 'א'), parsed('חדשה ב', 'ב'), parsed('חדשה ג', 'ג')]);
    expect(groups).toHaveLength(LIMITS.groups);
    expect(groups.flatMap((g) => g.items)).toHaveLength(9 + 3);
    const full: FormGroup[] = [{ id: 'gFull5Aa1Bb2', title: '', items: Array.from({ length: 99 }, (_, i) => row(`i${String(i).padStart(3, '0')}Aa1Bb2Cc`, `רכיב ${i}`)) }];
    const res = appendParsedItems(full, 'gFull5Aa1Bb2', [parsed(null, 'עוד 1', 'עוד 2', 'עוד 3')]);
    expect(res.added).toBe(1);
    expect(res.groups[0]?.items).toHaveLength(LIMITS.ingredients);
  });

  it('an unknown group id changes nothing', () => {
    const res = appendParsedItems(base(), 'gNone0Aa1Bb2', [parsed(null, 'סוכר')]);
    expect(res.added).toBe(0);
    expect(res.groups).toEqual(base());
    expect(res.firstItemId).toBeNull();
  });
});

describe('ingredientCount', () => {
  it('counts named items across groups', () => {
    expect(ingredientCount([{ id: 'g1Aa1Bb2Cc3D', title: '', items: [newItem(), { ...newItem(), name: 'קמח' }] }])).toBe(1);
  });
});

describe('nutrition preservation and reconcileContentNutrition', () => {
  const UNITS: OptionItem[] = [
    { id: 'uG1Aa1Bb2Cc3', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false },
  ];
  const baseGroups = (flourG: number) => [
    {
      id: 'g1Aa1Bb2Cc3D',
      title: '',
      items: [{ id: 'i1Aa1Bb2Cc3D', qty: flourG, unitId: 'uG1Aa1Bb2Cc3', name: 'קמח לבן', note: '' }],
    },
  ];
  const prevContent: RecipeContent = {
    ...EMPTY_CONTENT,
    title: 'בצק',
    servings: 4,
    ingredientGroups: baseGroups(200),
    nutrition: {
      calories: 700,
      proteinG: 20,
      carbsG: 150,
      fatG: 2,
      fiberG: 5,
      ingredientsFingerprint: buildIngredientsFingerprint(baseGroups(200)),
      source: 'ai',
    },
  };

  it('fromForm preserves nutrition from RecipeForm', () => {
    const { content, errors } = fromForm(toForm(prevContent));
    expect(errors).toEqual([]);
    expect(content.nutrition).toEqual(prevContent.nutrition);
  });

  it('fromForm keeps the ratings profile, including the fields set by hand (the editor has no profile UI yet)', () => {
    const profile = {
      difficulty: 2 as const,
      kidsCanHelp: false,
      waitMin: 90,
      spice: 1 as const,
      freezable: true,
      allergens: ['gluten' as const],
      equipment: ['standMixer' as const, 'oven' as const],
      clarity: { score: 4 as const, fixes: ['לא צוין כמה זמן ללוש.'] },
      manual: ['spice' as const],
      basis: 'q8z2k1m0x7',
    };
    const { content } = fromForm(toForm({ ...prevContent, profile }));
    expect(content.profile).toEqual(profile);
    expect('profile' in fromForm(toForm(prevContent)).content).toBe(false);
  });

  it('reconcileContentNutrition keeps prevContent.nutrition when ingredients are unchanged', () => {
    const next = reconcileContentNutrition({ ...prevContent, title: 'בצק חדש' }, prevContent, UNITS);
    expect(next.nutrition).toEqual(prevContent.nutrition);
  });

  it('reconcileContentNutrition scales linearly when quantities change for the same ingredients', () => {
    const scaledContent: RecipeContent = { ...prevContent, ingredientGroups: baseGroups(400) };
    const next = reconcileContentNutrition(scaledContent, prevContent, UNITS);
    expect(next.nutrition).toMatchObject({
      calories: 1400,
      proteinG: 40,
      carbsG: 300,
      fatG: 4,
      fiberG: 10,
      source: 'ai',
    });
  });

  it('reconcileContentNutrition recalculates locally on substantive ingredient change', () => {
    const substantive: RecipeContent = {
      ...prevContent,
      ingredientGroups: [
        {
          id: 'g1Aa1Bb2Cc3D',
          title: '',
          items: [{ id: 'i2Aa1Bb2Cc3D', qty: 100, unitId: 'uG1Aa1Bb2Cc3', name: 'סוכר', note: '' }],
        },
      ],
    };
    const next = reconcileContentNutrition(substantive, prevContent, UNITS);
    expect(next.nutrition?.source).toBe('local');
    expect(next.nutrition?.calories).toBe(387);
  });

  it('reconcileContentNutrition estimates locally for a new recipe without prior nutrition', () => {
    const fresh: RecipeContent = { ...EMPTY_CONTENT, title: 'בצק', ingredientGroups: baseGroups(200) };
    const next = reconcileContentNutrition(fresh, null, UNITS);
    expect(next.nutrition?.source).toBe('local');
    expect(next.nutrition?.calories).toBe(728);
  });
});

describe('reconcileContentNutrition: never throws good numbers away (N1)', () => {
  const UNITS: OptionItem[] = [
    { id: 'uG1Aa1Bb2Cc3', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false },
    { id: 'uPc8Qw9Er0Ty', label: 'יחידה', normLabel: 'יחידה', order: 2, systemKey: 'pcs', archived: false },
  ];
  const item = (id: string, name: string, qty: number | null = 100) => ({ id, qty, unitId: 'uG1Aa1Bb2Cc3', name, note: '' });
  const groups = (...items: ReturnType<typeof item>[]) => [{ id: 'g1Aa1Bb2Cc3D', title: '', items }];
  // Realistic: an AI estimate for a dish with two ingredients the local table knows and one it does not.
  const aiGroups = groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 300), item('i2Aa1Bb2Cc3D', 'סוכר', 100), item('i3Aa1Bb2Cc3D', 'סומאק טחון', 20));
  const ai = {
    calories: 1450,
    proteinG: 31,
    carbsG: 330,
    fatG: 4.2,
    fiberG: 9,
    ingredientsFingerprint: buildIngredientsFingerprint(aiGroups),
    source: 'ai' as const,
  };
  const base = (over: Partial<RecipeContent> = {}): RecipeContent => ({ ...EMPTY_CONTENT, title: 'עוגיות סומאק', servings: 6, ingredientGroups: aiGroups, nutrition: ai, ...over });

  it('a typo fix keeps the AI estimate and marks it stale instead of swapping in a partial local one', () => {
    const typo = base({ ingredientGroups: groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 300), item('i2Aa1Bb2Cc3D', 'סוכר', 100), item('i3Aa1Bb2Cc3D', 'סומק טחון', 20)) });
    const next = reconcileContentNutrition(typo, base(), UNITS);
    expect(next.nutrition).toMatchObject({ calories: 1450, proteinG: 31, carbsG: 330, fatG: 4.2, fiberG: 9, source: 'ai', stale: true });
  });

  it('an AI estimate is not replaced by a local result that matched only some of the ingredients', () => {
    const swapped = base({ ingredientGroups: groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 300), item('i9Aa1Bb2Cc3D', 'שמיר טרי', 10)) });
    const next = reconcileContentNutrition(swapped, base(), UNITS);
    expect(next.nutrition?.source).toBe('ai');
    expect(next.nutrition?.calories).toBe(1450);
    expect(next.nutrition?.stale).toBe(true);
  });

  it('an AI estimate is replaced when the local table covers every ingredient (and is then not stale)', () => {
    const covered = base({ ingredientGroups: groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 200), item('i2Aa1Bb2Cc3D', 'סוכר', 100)) });
    const next = reconcileContentNutrition(covered, base(), UNITS);
    expect(next.nutrition?.source).toBe('local');
    expect(next.nutrition?.calories).toBe(1115); // 200g flour 728 + 100g sugar 387
    expect(next.nutrition).not.toHaveProperty('stale');
  });

  it('manual values are never overwritten, even when the local table covers every ingredient', () => {
    const manual = { ...ai, calories: 999, source: 'manual' as const };
    const prev = base({ nutrition: manual });
    const covered = base({ nutrition: manual, ingredientGroups: groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 200), item('i2Aa1Bb2Cc3D', 'סוכר', 100)) });
    const next = reconcileContentNutrition(covered, prev, UNITS);
    expect(next.nutrition).toMatchObject({ calories: 999, proteinG: 31, source: 'manual', stale: true });
  });

  it('manual values stay put on a quantity-only change too (marked stale, not rescaled)', () => {
    const manual = { ...ai, calories: 999, source: 'manual' as const };
    const prev = base({ nutrition: manual });
    const doubled = base({ nutrition: manual, ingredientGroups: groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 600), item('i2Aa1Bb2Cc3D', 'סוכר', 200), item('i3Aa1Bb2Cc3D', 'סומאק טחון', 40)) });
    const next = reconcileContentNutrition(doubled, prev, UNITS);
    expect(next.nutrition).toMatchObject({ calories: 999, source: 'manual', stale: true });
  });

  it('a local estimate that no longer matches anything is kept (stale), not deleted', () => {
    const localPrev = { ...ai, source: 'local' as const };
    const prev = base({ nutrition: localPrev });
    const next = reconcileContentNutrition(base({ nutrition: localPrev, ingredientGroups: groups(item('i9Aa1Bb2Cc3D', 'שמיר טרי', 10)) }), prev, UNITS);
    expect(next.nutrition).toMatchObject({ calories: 1450, source: 'local', stale: true });
  });

  it('an unchanged recipe keeps its values and an existing stale flag', () => {
    const prev = base({ nutrition: { ...ai, stale: true } });
    const next = reconcileContentNutrition({ ...prev, title: 'עוגיות סומאק של אמא' }, prev, UNITS);
    expect(next.nutrition).toEqual({ ...ai, stale: true });
  });

  it('a linear change that cannot be scaled (unknown ingredient changed) keeps the AI values and marks them stale', () => {
    const next = reconcileContentNutrition(
      base({ ingredientGroups: groups(item('i1Aa1Bb2Cc3D', 'קמח לבן', 300), item('i2Aa1Bb2Cc3D', 'סוכר', 100), item('i3Aa1Bb2Cc3D', 'סומאק טחון', 50)) }),
      base(),
      UNITS,
    );
    expect(next.nutrition).toMatchObject({ calories: 1450, source: 'ai', stale: true });
  });

  it('a very long, unmatched ingredient list and an emptied ingredient list do not drop the stored values', () => {
    const many = Array.from({ length: 60 }, (_, i) => item(`iLong${String(i).padStart(7, '0')}`, `תבלין מיוחד מספר ${i} ${'א'.repeat(80)}`));
    expect(reconcileContentNutrition(base({ ingredientGroups: groups(...many) }), base(), UNITS).nutrition).toMatchObject({ calories: 1450, stale: true });
    expect(reconcileContentNutrition(base({ ingredientGroups: [] }), base(), UNITS).nutrition).toMatchObject({ calories: 1450, source: 'ai', stale: true });
  });

  it('a stale flag survives fromForm (the editor round trip)', () => {
    const stale = base({ nutrition: { ...ai, stale: true } });
    expect(fromForm(toForm(stale)).content.nutrition).toEqual({ ...ai, stale: true });
  });
});

describe('autoKashrut: meat in the ingredients switches parve or empty to meat, once per ingredient', () => {
  const row = (id: string, name: string): FormItem => ({ ...newItem(), id, name });
  const groupOf = (...items: FormItem[]): FormGroup[] => [{ id: 'gMeat1Xq7Lm2', title: '', items }];
  const none: ReadonlySet<string> = new Set();

  it('finds the meat rows by id', () => {
    const groups = groupOf(row('iAa1Bb2Cc3Dd', 'קמח'), row('iAa1Bb2Cc3De', 'פרגיות'), row('iAa1Bb2Cc3Df', 'שוקולד'));
    expect(meatItemsOf(groups).map((i) => i.id)).toEqual(['iAa1Bb2Cc3De']);
  });
  it('a new meat row on a parve recipe switches it to meat and names the row', () => {
    const r = autoKashrut('parve', groupOf(row('iAa1Bb2Cc3De', 'פרגיות')), none);
    expect(r).toEqual({ kashrut: 'meat', changed: true, seen: new Set(['iAa1Bb2Cc3De']), markedIds: ['iAa1Bb2Cc3De'] });
  });
  it('an empty kashrut switches too', () => {
    expect(autoKashrut(null, groupOf(row('iAa1Bb2Cc3De', 'חזה עוף')), none)?.kashrut).toBe('meat');
  });
  it('nothing to do when there is no meat, or when every meat row was seen already', () => {
    expect(autoKashrut('parve', groupOf(row('iAa1Bb2Cc3Dd', 'קמח')), none)).toBeNull();
    expect(autoKashrut('parve', groupOf(row('iAa1Bb2Cc3De', 'פרגיות')), new Set(['iAa1Bb2Cc3De']))).toBeNull();
  });
  it('the person picked parve after the switch: editing the same row does not switch it back', () => {
    const first = autoKashrut('parve', groupOf(row('iAa1Bb2Cc3De', 'פרגיות')), none);
    const seen = first?.seen ?? none;
    // The same row, renamed ("פרגיות מתובלות"), the form is still parve by choice.
    expect(autoKashrut('parve', groupOf(row('iAa1Bb2Cc3De', 'פרגיות מתובלות')), seen)).toBeNull();
  });
  it('a NEW meat row after that does switch it again, naming only the new one', () => {
    const seen = new Set(['iAa1Bb2Cc3De']);
    const r = autoKashrut('parve', groupOf(row('iAa1Bb2Cc3De', 'פרגיות'), row('iAa1Bb2Cc3Dg', 'כנפיים')), seen);
    expect(r).toMatchObject({ kashrut: 'meat', changed: true, markedIds: ['iAa1Bb2Cc3Dg'] });
    expect([...(r?.seen ?? [])].sort()).toEqual(['iAa1Bb2Cc3De', 'iAa1Bb2Cc3Dg']);
  });
  it('dairy is never changed, but the new row is remembered (no surprise later)', () => {
    const r = autoKashrut('dairy', groupOf(row('iAa1Bb2Cc3De', 'נקניקיות')), none);
    expect(r).toEqual({ kashrut: 'dairy', changed: false, seen: new Set(['iAa1Bb2Cc3De']), markedIds: [] });
  });
  it('meat already: the row is remembered, so a later deliberate parve is respected', () => {
    const r = autoKashrut('meat', groupOf(row('iAa1Bb2Cc3De', 'אסאדו')), none);
    expect(r).toMatchObject({ kashrut: 'meat', changed: false });
    expect(autoKashrut('parve', groupOf(row('iAa1Bb2Cc3De', 'אסאדו')), r?.seen ?? none)).toBeNull();
  });
  it('typing a name letter by letter switches only when the word is complete (שוק... שוקולד never does)', () => {
    let seen: ReadonlySet<string> = none;
    let kashrut: 'parve' | 'meat' = 'parve';
    for (const typed of ['ש', 'שו', 'שוק', 'שוקו', 'שוקול', 'שוקולד']) {
      const r = autoKashrut(kashrut, groupOf(row('iAa1Bb2Cc3Dh', typed)), seen);
      if (r) {
        seen = r.seen;
        kashrut = r.kashrut === 'meat' ? 'meat' : 'parve';
      }
    }
    expect(kashrut).toBe('parve');
    expect(autoKashrut('parve', groupOf(row('iAa1Bb2Cc3Di', 'פרגי')), none)).toBeNull();
    expect(autoKashrut('parve', groupOf(row('iAa1Bb2Cc3Di', 'פרגיות')), none)?.kashrut).toBe('meat');
  });
});
