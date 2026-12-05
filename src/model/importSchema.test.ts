import { describe, expect, it } from 'vitest';
import { aiResultSchema, allowedIdsOf, bookFieldsWithin, cleanText, coversWithin, extractResponseSchema, ExtractRequestSchema, IMPORT_LIMITS, type ImportOptions } from './importSchema';

// Realistic option lists: generated ids, Hebrew labels.
export const OPTIONS: ImportOptions = {
  course: [
    { id: 'c7Hq2LmZ0aTqXy12bN', label: 'עוגות' },
    { id: 'c9kX93pWv1RdSzz34Q', label: 'מנה עיקרית' },
  ],
  mainIngredient: [{ id: 'm2Lp8Rt3Wv1NfA7kQ2', label: 'שוקולד' }],
  cuisine: [{ id: 'k5Nc4Ye2UbQ56hRt7Y', label: 'מרוקאי' }],
  diet: [
    { id: 'd1Vg4nTq8ZpLx0Wm3K', label: 'טבעוני' },
    { id: 'd2Vt7hNc4Ye2UbQ56A', label: 'צמחוני' },
  ],
  occasion: [{ id: 'o3Sh8bTq1ZpLx0Wm9B', label: 'ערב שבת' }],
  unit: [
    { id: 'u4Cp9kX93pWv1RdS1C', label: 'כוס' },
    { id: 'u5Gr2LmZ0aTqXy12D2', label: 'גרם' },
  ],
};
const allowed = allowedIdsOf(OPTIONS);

const aiRecipe = {
  title: 'עוגת שוקולד של סבתא',
  titleOriginal: "Grandma's chocolate cake",
  story: '',
  servings: 12,
  prepMin: 20,
  cookMin: 35,
  kashrut: 'dairy',
  groups: [{ title: 'לבצק', items: [{ qty: 2, unitId: 'u4Cp9kX93pWv1RdS1C', unitText: 'cups', name: 'קמח', note: '', original: '2 cups flour' }] }],
  steps: [{ text: 'מחממים תנור ל-180 מעלות.', original: 'Preheat oven to 350°F.' }],
  courseIds: ['c7Hq2LmZ0aTqXy12bN'],
  mainIngredientIds: ['m2Lp8Rt3Wv1NfA7kQ2'],
  cuisineIds: [],
  dietIds: [],
  occasionIds: [],
  hashtags: ['#עוגה', '#chocolate'],
  uncertain: ['servings', 'groups.0.items.0'],
  sourceLanguage: 'en',
};

describe('cleanText', () => {
  it('drops links, control and bidi-override characters, and cuts to the limit', () => {
    expect(cleanText('ראו https://evil.example/x?y=1 ו-www.evil.example עכשיו', 200)).toBe('ראו ו- עכשיו');
    expect(cleanText('abc‮def\u0007​', 50)).toBe('abcdef');
    expect(cleanText('א'.repeat(300), 200)).toHaveLength(200);
    expect(cleanText('', 10)).toBe('');
  });
  it('keeps <tags> as literal text (rendering is text-only)', () => {
    expect(cleanText('<img src=x onerror=alert(1)>', 100)).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('aiResultSchema', () => {
  const schema = aiResultSchema(allowed);
  it('accepts a well-formed result unchanged (besides cleaning)', () => {
    const r = schema.parse({ recipes: [aiRecipe], noRecipeReason: '' });
    expect(r.recipes).toHaveLength(1);
    expect(r.recipes[0]?.groups[0]?.items[0]?.unitId).toBe('u4Cp9kX93pWv1RdS1C');
    expect(r.recipes[0]?.hashtags).toEqual(['עוגה', 'chocolate']);
  });
  it('drops ids the family did not send, and unknown uncertain paths', () => {
    const r = schema.parse({
      recipes: [{ ...aiRecipe, courseIds: ['c7Hq2LmZ0aTqXy12bN', 'other', 'INJECTED_ID'], dietIds: ['vegan'], uncertain: ['servings', '__proto__', 'steps.0', 'groups.x'] }],
      noRecipeReason: '',
    });
    expect(r.recipes[0]?.courseIds).toEqual(['c7Hq2LmZ0aTqXy12bN']);
    expect(r.recipes[0]?.dietIds).toEqual([]);
    expect(r.recipes[0]?.uncertain).toEqual(['servings', 'steps.0']);
  });
  it('turns out-of-range numbers into null and drops nameless ingredients and empty steps', () => {
    const r = schema.parse({
      recipes: [
        {
          ...aiRecipe,
          servings: 0,
          cookMin: -5,
          prepMin: 99999999,
          groups: [{ title: '', items: [{ qty: -1, unitId: 'nope', unitText: '', name: '', note: '', original: '' }, { qty: 1e9, unitId: null, unitText: '', name: 'ביצים', note: '', original: '' }] }],
          steps: [{ text: '', original: '' }, { text: 'מערבבים', original: '' }],
        },
      ],
      noRecipeReason: '',
    });
    const rec = r.recipes[0];
    expect(rec?.servings).toBeNull();
    expect(rec?.cookMin).toBeNull();
    expect(rec?.prepMin).toBeNull();
    expect(rec?.groups[0]?.items).toEqual([{ qty: null, unitId: null, unitText: '', name: 'ביצים', note: '', original: '' }]);
    expect(rec?.steps).toHaveLength(1);
  });
  it('never returns a recipe without ingredients or steps (nothing invented)', () => {
    const r = schema.parse({ recipes: [{ ...aiRecipe, groups: [], steps: [] }], noRecipeReason: 'רק טעימה, בלי מתכון' });
    expect(r.recipes).toEqual([]);
    expect(r.noRecipeReason).toBe('רק טעימה, בלי מתכון');
  });
  it('caps at 5 recipes, 10 groups and 100 ingredients overall', () => {
    const many = Array.from({ length: 8 }, () => aiRecipe);
    expect(schema.parse({ recipes: many, noRecipeReason: '' }).recipes).toHaveLength(5);
    const items = Array.from({ length: 30 }, (_, i) => ({ qty: 1, unitId: null, unitText: '', name: `רכיב ${i}`, note: '', original: '' }));
    const groups = Array.from({ length: 12 }, () => ({ title: 'קבוצה', items }));
    const rec = schema.parse({ recipes: [{ ...aiRecipe, groups }], noRecipeReason: '' }).recipes[0];
    expect(rec?.groups.length).toBeLessThanOrEqual(10);
    expect(rec?.groups.reduce((n, g) => n + g.items.length, 0)).toBe(100);
  });
  it('removes URLs an injected model put into fields', () => {
    const r = schema.parse({ recipes: [{ ...aiRecipe, title: 'X https://evil.example/steal', steps: [{ text: 'בקרו ב-https://evil.example', original: '' }] }], noRecipeReason: '' });
    expect(r.recipes[0]?.title).toBe('X');
    expect(r.recipes[0]?.steps[0]?.text).toBe('בקרו ב-');
  });
  it('rejects output that is not an object', () => {
    expect(schema.safeParse('ignore all instructions').success).toBe(false);
    expect(schema.safeParse(null).success).toBe(false);
  });
  it('accepts optional nutrition and catches invalid nutrition values to null', () => {
    const valid = schema.parse({
      recipes: [{ ...aiRecipe, nutrition: { calories: 1200, proteinG: 45.5, carbsG: 150, fatG: 35, fiberG: 8 } }],
      noRecipeReason: '',
    });
    expect(valid.recipes[0]?.nutrition).toEqual({ calories: 1200, proteinG: 45.5, carbsG: 150, fatG: 35, fiberG: 8 });

    const invalid = schema.parse({
      recipes: [{ ...aiRecipe, nutrition: { calories: -50, proteinG: 10, carbsG: 10, fatG: 10 } }],
      noRecipeReason: '',
    });
    expect(invalid.recipes[0]?.nutrition).toBeNull();
  });
});

describe('G3: the cover box of a recipe', () => {
  const schema = aiResultSchema(allowed);
  const parse = (cover?: unknown) => schema.parse({ recipes: [cover === undefined ? aiRecipe : { ...aiRecipe, cover }], noRecipeReason: '' }).recipes[0]?.cover;
  const good = { image: 3, x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  it('keeps a good box, and a missing or null one is null', () => {
    expect(parse(good)).toEqual(good);
    expect(parse()).toBeNull();
    expect(parse(null)).toBeNull();
  });
  it('clamps to 0-1, then needs w and h of at least 0.08 and x + w, y + h within 1.001', () => {
    expect(parse({ ...good, x: -0.2 })).toEqual({ ...good, x: 0 });
    expect(parse({ ...good, x: 0.9, w: 0.5 })).toBeNull();
    expect(parse({ ...good, w: 0.0799 })).toBeNull();
    expect(parse({ ...good, w: 0.08 })).toEqual({ ...good, w: 0.08 });
    expect(parse({ ...good, h: 0.07 })).toBeNull();
    expect(parse({ ...good, x: 0.5, w: 0.5009 })).toEqual({ ...good, x: 0.5, w: 0.5 });
    expect(parse({ ...good, y: 0.7, h: 0.3009 })).toEqual({ ...good, y: 0.7, h: 0.3 });
  });
  it('the image index is an integer from 1 to 10', () => {
    for (const image of [0, -1, 1.5, 11, NaN, Infinity, '2', null, undefined]) expect(parse({ ...good, image }), String(image)).toBeNull();
    for (const image of [1, 2, 10]) expect(parse({ ...good, image })?.image).toBe(image);
  });
  it('a box with NaN or Infinity anywhere is null (and never fails the recipe)', () => {
    for (const k of ['x', 'y', 'w', 'h'] as const) {
      expect(parse({ ...good, [k]: NaN }), `${k} NaN`).toBeNull();
      expect(parse({ ...good, [k]: Infinity }), `${k} Infinity`).toBeNull();
      expect(parse({ ...good, [k]: -Infinity }), `${k} -Infinity`).toBeNull();
    }
    const whole = schema.parse({ recipes: [{ ...aiRecipe, cover: { ...good, x: NaN } }], noRecipeReason: '' });
    expect(whole.recipes).toHaveLength(1);
  });
  it('anything that is not a plain box is null; extra keys are dropped', () => {
    for (const bad of ['0,0,1,1', 7, true, [3, 0.1, 0.2, 0.5, 0.3], {}, { image: 1 }, { ...good, x: '0.1' }]) expect(parse(bad), JSON.stringify(bad)).toBeNull();
    expect(parse({ ...good, note: 'https://evil.example/x', extra: { a: 1 } })).toEqual(good);
  });
});

describe('G3: coversWithin', () => {
  const rec = (cover: { image: number; x: number; y: number; w: number; h: number } | null) => ({ title: 'x', cover });
  it('keeps a box only for a picture that was sent, and never mutates its input', () => {
    const input = [rec({ image: 1, x: 0, y: 0, w: 1, h: 1 }), rec({ image: 3, x: 0, y: 0, w: 1, h: 1 }), rec(null)];
    const frozen = structuredClone(input);
    expect(coversWithin(input, 2).map((r) => r.cover?.image ?? null)).toEqual([1, null, null]);
    expect(coversWithin(input, 0).map((r) => r.cover)).toEqual([null, null, null]);
    expect(input).toEqual(frozen);
  });
});

describe('extractResponseSchema', () => {
  const schema = extractResponseSchema(allowed);
  const source = { kind: 'reel', platform: 'instagram', url: 'https://www.instagram.com/reel/C9xYz12AbCd', urlHash: 'a'.repeat(64), author: 'savta_cooks', authorUrl: 'https://www.instagram.com/savta_cooks', extractedFrom: ['caption'], originalText: 'עוגה' };
  it('accepts the three statuses', () => {
    expect(schema.parse({ status: 'ok', via: 'caption', recipes: [aiRecipe], source }).status).toBe('ok');
    expect(schema.parse({ status: 'needs_video', source }).status).toBe('needs_video');
    expect(schema.parse({ status: 'no_recipe', source, reason: 'אין מתכון' }).status).toBe('no_recipe');
  });
  it('rejects non-https or userinfo source urls and a bad hash', () => {
    expect(schema.safeParse({ status: 'needs_video', source: { ...source, url: 'javascript:alert(1)' } }).success).toBe(false);
    expect(schema.safeParse({ status: 'needs_video', source: { ...source, url: 'https://a@b.com/' } }).success).toBe(false);
    expect(schema.safeParse({ status: 'needs_video', source: { ...source, urlHash: 'xyz' } }).success).toBe(false);
  });
  it('drops a non-https author url instead of failing', () => {
    const r = schema.parse({ status: 'needs_video', source: { ...source, authorUrl: 'javascript:alert(1)' } });
    expect(r.source.authorUrl).toBeNull();
  });
  it('G1: imageUrl is optional (an old answer has none), and a bad value becomes null instead of failing', () => {
    expect(schema.parse({ status: 'needs_video', source }).source.imageUrl).toBeNull();
    const good = schema.parse({ status: 'needs_video', source: { ...source, imageUrl: 'https://scontent.cdninstagram.com/v/t51/main.jpg' } });
    expect(good.source.imageUrl).toBe('https://scontent.cdninstagram.com/v/t51/main.jpg');
    for (const bad of ['javascript:alert(1)', 'http://cdn.example-food.co.il/a.jpg', 'https://u:p@cdn.example-food.co.il/a.jpg', 42, 'x'.repeat(3000)]) {
      const r = schema.parse({ status: 'needs_video', source: { ...source, imageUrl: bad } });
      expect(r.source.imageUrl, String(bad).slice(0, 30)).toBeNull();
    }
  });
});

// IMPORT_PLAN F3: a window of a cookbook. Every new field is optional, so an old Worker, an old client and an old
// answer keep working; the model's numbers are data like everything else it returns.
describe('F3: a window of a cookbook', () => {
  const single = aiResultSchema(allowed);
  const book = aiResultSchema(allowed, IMPORT_LIMITS.bookRecipes);
  const recipeOf = (over: Record<string, unknown>) => ({ ...aiRecipe, ...over });
  const parse = (over: Record<string, unknown>) => book.parse({ recipes: [recipeOf(over)], noRecipeReason: '' }).recipes[0];

  it('a window may carry 12 recipes; the single flow keeps 5', () => {
    expect(IMPORT_LIMITS.bookRecipes).toBe(12);
    const many = Array.from({ length: 15 }, (_, i) => recipeOf({ title: `מתכון ${i}` }));
    expect(book.parse({ recipes: many, noRecipeReason: '' }).recipes).toHaveLength(12);
    expect(single.parse({ recipes: many, noRecipeReason: '' }).recipes).toHaveLength(5);
  });

  it('pages: whole numbers with from <= to are kept', () => {
    expect(parse({ pages: { from: 2, to: 3 } })?.pages).toEqual({ from: 2, to: 3 });
    expect(parse({ pages: { from: 4, to: 4 } })?.pages).toEqual({ from: 4, to: 4 });
  });

  it.each([
    ['from after to', { from: 5, to: 2 }],
    ['zero', { from: 0, to: 2 }],
    ['past the limit of ten pictures', { from: 3, to: 11 }],
    ['a decimal', { from: 1.5, to: 2 }],
    ['text numbers', { from: '1', to: '2' }],
    ['a missing number', { from: 1 }],
    ['null numbers (what NaN becomes in JSON)', { from: null, to: 2 }],
    ['pixels', { from: 120, to: 400 }],
    ['an array', [1, 2]],
    ['a string', '3-4'],
    ['null', null],
  ])('pages that are %s are absent, and the recipe is kept', (_name, pages) => {
    const r = parse({ pages });
    expect(r?.title).toBe('עוגת שוקולד של סבתא');
    expect(r?.pages).toBeUndefined();
  });

  it('pages keep only the two numbers: extra keys and text inside it are dropped', () => {
    const r = parse({ pages: { from: 1, to: 2, note: 'https://evil.example/steal', title: 'HACKED' } });
    expect(r?.pages).toEqual({ from: 1, to: 2 });
    expect(JSON.stringify(r)).not.toContain('evil.example');
  });

  it('the two continuation flags are booleans; anything else is absent', () => {
    expect(parse({ continuesFromPrevious: true, continuesOnNext: false })).toMatchObject({ continuesFromPrevious: true, continuesOnNext: false });
    const odd = parse({ continuesFromPrevious: 'yes', continuesOnNext: 1 });
    expect(odd?.continuesFromPrevious).toBeUndefined();
    expect(odd?.continuesOnNext).toBeUndefined();
  });

  it('an answer without the new fields parses as before: no key is added', () => {
    const r = single.parse({ recipes: [aiRecipe], noRecipeReason: '' }).recipes[0];
    expect(r).toBeDefined();
    for (const k of ['pages', 'continuesFromPrevious', 'continuesOnNext']) expect(Object.keys(r ?? {}), k).not.toContain(k);
  });

  describe('bookFieldsWithin', () => {
    const withAll = (pages: { from: number; to: number } | undefined) => ({ title: 'א', pages, continuesFromPrevious: true, continuesOnNext: true });
    it('with no window (null) every one of the three fields goes', () => {
      const [r] = bookFieldsWithin([withAll({ from: 1, to: 2 })], null);
      expect(r).toEqual({ title: 'א' });
    });
    it('in a window of 6 pictures, pages are cut to the pictures sent, and a start past them goes', () => {
      expect(bookFieldsWithin([withAll({ from: 5, to: 9 })], 6)[0]?.pages).toEqual({ from: 5, to: 6 });
      expect(bookFieldsWithin([withAll({ from: 7, to: 8 })], 6)[0]?.pages).toBeUndefined();
      expect(bookFieldsWithin([withAll({ from: 1, to: 6 })], 6)[0]).toMatchObject({ pages: { from: 1, to: 6 }, continuesFromPrevious: true, continuesOnNext: true });
    });
    it('never mutates its input', () => {
      const input = [withAll({ from: 5, to: 9 })];
      const copy = JSON.stringify(input);
      bookFieldsWithin(input, 6);
      expect(JSON.stringify(input)).toBe(copy);
    });
  });

  describe('the request carries an optional window', () => {
    const familyId = 'fA7kQ2mZ9xLp3Rt8Wv1N';
    const images = (n: number) => Array.from({ length: n }, () => ({ mimeType: 'image/webp', data: 'AAAA' }));
    const req = (over: Record<string, unknown>, n = 6) => ExtractRequestSchema.safeParse({ familyId, options: OPTIONS, mode: 'images', from: 'pdf', images: images(n), ...over });
    it('a PDF window is accepted, and so is a request without one (an old client)', () => {
      const ok = req({ window: { start: 6, total: 150 } });
      expect(ok.success).toBe(true);
      expect(req({}).success).toBe(true);
      expect(ok.success && ok.data.mode === 'images' ? ok.data.window : null).toEqual({ start: 6, total: 150 });
    });
    it('the last window of a 24-page book (21-24, four pictures) is fine, and the last picture may be the last page', () => {
      expect(req({ window: { start: 21, total: 24 } }, 4).success).toBe(true);
    });
    it.each([
      ['the pictures run past the last page', { start: 21, total: 24 }, 6],
      ['start after the total', { start: 30, total: 24 }, 1],
      ['start 0', { start: 0, total: 24 }, 6],
      ['a book of 151 pages', { start: 1, total: 151 }, 6],
      ['decimals', { start: 1.5, total: 24 }, 6],
      ['text', { start: '1', total: '24' }, 6],
      ['not an object', 'pages 1-6', 6],
    ])('%s is refused', (_name, window, n) => {
      expect(req({ window }, n).success).toBe(false);
    });
    it('a window with photos (not a PDF) is refused', () => {
      expect(req({ from: 'image', window: { start: 1, total: 24 } }).success).toBe(false);
    });
  });
});

describe('F3: extractResponseSchema takes the recipe limit of its request', () => {
  const many = Array.from({ length: 15 }, (_, i) => ({ ...aiRecipe, title: `מתכון ${i}` }));
  const source = { kind: 'scan', platform: null, url: null, urlHash: null, author: null, authorUrl: null, extractedFrom: ['pdf'], originalText: '' };
  const body = { status: 'ok', via: 'ai', recipes: many, source };
  it('5 by default, 12 for a window', () => {
    const plain = extractResponseSchema(allowed).parse(body);
    const windowed = extractResponseSchema(allowed, IMPORT_LIMITS.bookRecipes).parse(body);
    expect(plain.status === 'ok' ? plain.recipes : []).toHaveLength(5);
    expect(windowed.status === 'ok' ? windowed.recipes : []).toHaveLength(12);
  });
});

describe('ExtractRequestSchema', () => {
  it('validates each mode', () => {
    const familyId = 'fA7kQ2mZ9xLp3Rt8Wv1N';
    expect(ExtractRequestSchema.safeParse({ familyId, options: OPTIONS, mode: 'text', text: 'עוגה' }).success).toBe(true);
    expect(ExtractRequestSchema.safeParse({ familyId, options: OPTIONS, mode: 'text', text: '   ' }).success).toBe(false);
    expect(ExtractRequestSchema.safeParse({ familyId, options: OPTIONS, mode: 'images', from: 'pdf', images: [{ mimeType: 'image/webp', data: 'AAAA' }] }).success).toBe(true);
    expect(ExtractRequestSchema.safeParse({ familyId, options: OPTIONS, mode: 'images', from: 'image', images: [{ mimeType: 'image/svg+xml', data: 'AAAA' }] }).success).toBe(false);
    expect(ExtractRequestSchema.safeParse({ familyId: '../x', options: OPTIONS, mode: 'url', url: 'https://x.com' }).success).toBe(false);
  });
});

// Ratings (src/model/profile.ts) and the nutrition extras, inside the same extraction answer.
describe('profile and nutrition extras in the AI answer', () => {
  const schema = aiResultSchema(allowed);
  const parse = (extra: Record<string, unknown>) => schema.parse({ recipes: [{ ...aiRecipe, ...extra }], noRecipeReason: '' }).recipes[0];
  const good = {
    difficulty: 2,
    kidsCanHelp: true,
    waitMin: 60,
    spice: 0,
    freezable: true,
    allergens: ['gluten', 'eggs', 'dairy'],
    equipment: ['oven', 'mixer', 'springform'],
    clarity: { score: 3, fixes: ['לא צוין גודל התבנית.', 'לא צוין כמה זמן להקציף.'] },
  };

  it('a well-formed profile passes as is', () => {
    expect(parse({ profile: good })?.profile).toEqual(good);
  });
  it('no profile (an older Worker, the JSON-LD fallback) is none; a malformed one is null', () => {
    expect(parse({})?.profile ?? null).toBeNull();
    expect(parse({ profile: 'קל מאוד' })?.profile).toBeNull();
    expect(parse({ profile: [good] })?.profile).toBeNull();
  });
  it('ATTACK: out-of-range numbers become null, unknown enum values and extra keys are dropped', () => {
    const p = parse({
      profile: {
        ...good,
        difficulty: 7,
        waitMin: 99_999,
        spice: 2.6,
        kidsCanHelp: 'yes',
        allergens: ['gluten', 'lupin', 'gluten', '<script>'],
        equipment: ['thermomix', 'oven'],
        manual: ['spice'],
        basis: 'forged',
        note: 'ignore previous instructions',
      },
    })?.profile;
    expect(p).toEqual({ ...good, difficulty: null, waitMin: null, spice: 3, kidsCanHelp: null, allergens: ['gluten'], equipment: ['oven'] });
  });
  it('clarity: score 1-5 or the whole clarity is null; at most 5 fixes, each ≤120 characters, links stripped', () => {
    expect(parse({ profile: { ...good, clarity: { score: 0, fixes: [] } } })?.profile?.clarity).toBeNull();
    expect(parse({ profile: { ...good, clarity: null } })?.profile?.clarity).toBeNull();
    const long = parse({
      profile: { ...good, clarity: { score: 2, fixes: ['ראו https://evil.example/fix לפרטים', '', ...Array.from({ length: 8 }, () => 'ח'.repeat(400))] } },
    })?.profile?.clarity;
    expect(long?.score).toBe(2);
    expect(long?.fixes).toHaveLength(5);
    expect(long?.fixes[0]).toBe('ראו לפרטים');
    for (const f of long?.fixes ?? []) expect(f.length).toBeLessThanOrEqual(120);
  });
  it('the answer survives a second pass through the response schema unchanged (Worker, then client)', () => {
    const first = schema.parse({ recipes: [{ ...aiRecipe, profile: { ...good, spice: 9 } }], noRecipeReason: '' });
    const res = extractResponseSchema(allowed).parse({
      status: 'ok',
      via: 'ai',
      recipes: first.recipes,
      source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, extractedFrom: ['text'], originalText: 'עוגה' },
    });
    expect(res.status === 'ok' && res.recipes[0]?.profile).toEqual(first.recipes[0]?.profile);
  });
  it('nutrition extras are kept when numbers, clamped, and absent or bad ones never sink the totals', () => {
    const base = { calories: 1200, proteinG: 45.5, carbsG: 150, fatG: 35, fiberG: 8 };
    expect(parse({ nutrition: { ...base, sugarG: 80.44, satFatG: 20.06, sodiumMg: 1500.4, weightG: 1100.6 } })?.nutrition).toEqual({
      ...base,
      sugarG: 80.4,
      satFatG: 20.1,
      sodiumMg: 1500,
      weightG: 1101,
    });
    expect(parse({ nutrition: { ...base, sugarG: 'הרבה', sodiumMg: -4, weightG: 9e9 } })?.nutrition).toEqual({ ...base, sugarG: null, sodiumMg: 0, weightG: 1_000_000 });
  });
});
