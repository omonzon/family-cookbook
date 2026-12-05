import { describe, expect, it } from 'vitest';
import { LIMITS, MANUAL_SOURCE, parseRecipe, type Recipe } from './recipe';
import type { ListId, OptionItem } from './options';
import {
  TRANSFER_DOC_BYTES,
  TRANSFER_RECIPE_BYTES,
  TooManyRecipesError,
  buildTransferRecipe,
  jsonBytes,
  parseTransferRecipe,
  prepareTransfer,
  transferImageIds,
} from './transferSchema';

// Item 6: what leaves the sender's book when recipes are sent to another family, and how the
// receiver re-checks it. Realistic fixtures: generated ids, Hebrew text, a hostile title.

const FROM = 'fLevi0000000000000001';
const HOSTILE = '<img src=x onerror=alert(1)>';

const item = (id: string, label: string, systemKey: string | null = null): OptionItem => ({ id, label, normLabel: label, order: 1000, systemKey, archived: false });
const LISTS: Partial<Record<ListId, OptionItem[]>> = {
  course: [item('c_Qw8Er7Ty6Ui', 'עיקריות'), item('c_Uo8Wb0Fx2q', 'אחר', 'other')],
  diet: [item('d_Zx1Cv2Bn3Mm', 'טבעוני', 'vegan')],
  occasion: [item('o_Pl9Ok8Ij7Uh', 'ערב שבת', 'shabbat-eve')],
  unit: [item('u_Gt5Fr4De3Sw', 'כוס', 'cup'), item('u_Ot7cRf4Yz1', 'קורט', 'pinch')],
  cuisine: [item('k_Yh6Tg5Rf4Ed', 'עיראקי')],
};

function recipe(over: Record<string, unknown> = {}): Recipe {
  return parseRecipe('rKubehSelek0000000001', {
    title: 'קובה סלק של סבתא',
    story: 'סבתא נעימה הייתה מכינה את זה בכל יום שישי בבגדד.',
    fromPerson: 'סבתא נעימה',
    servings: 6,
    prepMin: 60,
    cookMin: 90,
    kashrut: 'meat',
    ingredientGroups: [
      {
        id: 'gBatzek00001',
        title: 'לבצק',
        items: [
          { id: 'iSolet000001', qty: 2, unitId: 'u_Gt5Fr4De3Sw', name: 'סולת', note: '' },
          { id: 'iMelach00001', qty: null, unitId: 'u_Ot7cRf4Yz1', name: 'מלח', note: '' },
          { id: 'iGone0000001', qty: 1, unitId: 'u_DeletedUnit1', name: 'מים', note: 'פושרים' },
        ],
      },
    ],
    steps: [
      { id: 'sStep0000001', text: 'לשים בצק רך.', timerSec: null, imageId: `families/${FROM}/step-abc123` },
      { id: 'sStep0000002', text: 'לבשל במרק סלק.', timerSec: 3600, imageId: null },
    ],
    dietIds: [],
    occasionIds: ['o_Pl9Ok8Ij7Uh'],
    courseIds: ['c_Qw8Er7Ty6Ui', 'c_DeletedItem1'],
    mainIngredientIds: [],
    cuisineIds: ['k_Yh6Tg5Rf4Ed'],
    shabbatKeepWarm: false,
    makeAhead: true,
    servedCold: false,
    passover: null,
    coverImageId: `families/${FROM}/cover-xyz789`,
    originalScanIds: [`families/${FROM}/scan-1`],
    source: { kind: 'website', platform: null, url: 'https://example.co.il/kubeh', urlHash: null, author: 'אתר המטבח העיראקי', authorUrl: null, importedAt: { toDate: () => new Date() }, importedBy: 'uSavta0000000000000000000001', extractedFrom: ['website'], originalText: 'טקסט מקורי ארוך' },
    layout: { template: 'classic' },
    parentRecipeId: 'rOriginal00000000001',
    versionLabel: 'הגרסה של אמא',
    createdBy: 'uSavta0000000000000000000001',
    searchText: 'קובה סלק',
    ...over,
  });
}

describe('buildTransferRecipe', () => {
  it('sends the content and the credit, never the layout, scans, version link, search text, original text or who/when', () => {
    const t = buildTransferRecipe(recipe(), LISTS, { includeStory: true });
    expect(Object.keys(t).sort()).toEqual(['content', 'options', 'source']);
    expect(t.content.title).toBe('קובה סלק של סבתא');
    expect(t.content.story).toContain('בגדד');
    expect(t.content.fromPerson).toBe('סבתא נעימה');
    expect(t.content.originalScanIds).toEqual([]);
    expect(t.content.coverImageId).toBe(`families/${FROM}/cover-xyz789`);
    const json = JSON.stringify(t);
    for (const gone of ['layout', 'parentRecipeId', 'versionLabel', 'searchText', 'originalText', 'createdBy', 'importedBy', 'importedAt', 'scan-1', 'madeIt', 'favorites']) {
      expect(json, gone).not.toContain(gone);
    }
    expect(t.source).toEqual({ kind: 'website', platform: null, url: 'https://example.co.il/kubeh', urlHash: null, author: 'אתר המטבח העיראקי', authorUrl: null, extractedFrom: ['website'] });
  });

  it('without the story toggle, the story and "from whom" stay home', () => {
    const t = buildTransferRecipe(recipe(), LISTS, { includeStory: false });
    expect(t.content.story).toBe('');
    expect(t.content.fromPerson).toBe('');
  });

  it('only the option items the recipe uses go along (by id, with label and systemKey); deleted ones are dropped', () => {
    const t = buildTransferRecipe(recipe(), LISTS, { includeStory: true });
    expect(t.options).toEqual({
      course: [{ id: 'c_Qw8Er7Ty6Ui', label: 'עיקריות', systemKey: null }],
      occasion: [{ id: 'o_Pl9Ok8Ij7Uh', label: 'ערב שבת', systemKey: 'shabbat-eve' }],
      cuisine: [{ id: 'k_Yh6Tg5Rf4Ed', label: 'עיראקי', systemKey: null }],
      unit: [
        { id: 'u_Gt5Fr4De3Sw', label: 'כוס', systemKey: 'cup' },
        { id: 'u_Ot7cRf4Yz1', label: 'קורט', systemKey: 'pinch' },
      ],
    });
    expect(t.content.courseIds).toEqual(['c_Qw8Er7Ty6Ui']);
    expect(t.content.ingredientGroups[0]?.items[2]?.unitId).toBeNull();
    expect(JSON.stringify(t)).not.toContain('אחר');
  });

  it('a hand-typed recipe sends no source at all', () => {
    const t = buildTransferRecipe(recipe({ source: MANUAL_SOURCE }), LISTS, { includeStory: true });
    expect(t.source).toBeUndefined();
  });

  it('keeps a hostile title as plain text (it is data, rendered as text on the other side)', () => {
    const t = buildTransferRecipe(recipe({ title: HOSTILE }), LISTS, { includeStory: true });
    expect(t.content.title).toBe(HOSTILE);
    expect(parseTransferRecipe(JSON.parse(JSON.stringify(t)))?.content.title).toBe(HOSTILE);
  });
});

describe('prepareTransfer: limits', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => recipe({ title: `עוגת שמרים ${i + 1}` }));

  it('splits up to 50 recipes into documents of at most 10', () => {
    const p = prepareTransfer(many(23), LISTS, { includeStory: true });
    expect(p.docs.map((d) => d.length)).toEqual([10, 10, 3]);
    expect(p.skipped).toEqual([]);
    const p50 = prepareTransfer(many(50), LISTS, { includeStory: true });
    expect(p50.docs).toHaveLength(5);
  });

  it('more than 50 is refused, with a Hebrew message', () => {
    expect(() => prepareTransfer(many(51), LISTS, { includeStory: true })).toThrow(TooManyRecipesError);
    expect(() => prepareTransfer(many(51), LISTS, { includeStory: true })).toThrow(/50/);
  });

  it('a recipe over 48 KB is left out and named; maximum-length fields still fit', () => {
    const maxed = recipe({
      title: 'א'.repeat(LIMITS.title),
      story: 'ב'.repeat(LIMITS.story),
      fromPerson: 'ג'.repeat(LIMITS.fromPerson),
      steps: Array.from({ length: LIMITS.steps }, (_, i) => ({ id: `sMax${String(i).padStart(8, '0')}`, text: 'ד'.repeat(LIMITS.stepText), timerSec: null, imageId: null })),
    });
    const p = prepareTransfer([maxed, recipe()], LISTS, { includeStory: true });
    expect(p.docs.flat()).toHaveLength(1);
    expect(p.skipped).toEqual([{ title: 'א'.repeat(LIMITS.title), reason: 'too-large' }]);
    // A big but legal one goes.
    const big = recipe({ story: 'ב'.repeat(LIMITS.story), steps: Array.from({ length: 6 }, (_, i) => ({ id: `sBig${String(i).padStart(8, '0')}`, text: 'ד'.repeat(LIMITS.stepText), timerSec: null, imageId: null })) });
    const ok = prepareTransfer([big], LISTS, { includeStory: true });
    expect(ok.skipped).toEqual([]);
    expect(jsonBytes(ok.docs[0]?.[0])).toBeLessThanOrEqual(TRANSFER_RECIPE_BYTES);
  });

  it('an invalid recipe (an empty title stub) is left out and named', () => {
    const p = prepareTransfer([recipe({ title: '' }), recipe()], LISTS, { includeStory: true });
    expect(p.docs.flat()).toHaveLength(1);
    expect(p.skipped).toEqual([{ title: '', reason: 'invalid' }]);
  });

  it('no document is over 700 KB', () => {
    const p = prepareTransfer(many(50), LISTS, { includeStory: true });
    for (const d of p.docs) expect(jsonBytes(d)).toBeLessThanOrEqual(TRANSFER_DOC_BYTES);
  });

  it('nothing to send gives no documents', () => {
    expect(prepareTransfer([], LISTS, { includeStory: true }).docs).toEqual([]);
  });
});

describe('parseTransferRecipe (the receiver re-checks everything)', () => {
  const good = () => JSON.parse(JSON.stringify(buildTransferRecipe(recipe(), LISTS, { includeStory: true }))) as Record<string, unknown>;

  it('accepts what a sender built', () => {
    expect(parseTransferRecipe(good())?.content.title).toBe('קובה סלק של סבתא');
  });

  it('refuses extra keys, scans, a too-long title, a bad option item, a non-https link and a huge payload', () => {
    expect(parseTransferRecipe({ ...good(), layout: {} })).toBeNull();
    const g1 = good();
    (g1.content as Record<string, unknown>).originalScanIds = [`families/${FROM}/scan-1`];
    expect(parseTransferRecipe(g1)).toBeNull();
    const g2 = good();
    (g2.content as Record<string, unknown>).title = 'א'.repeat(LIMITS.title + 1);
    expect(parseTransferRecipe(g2)).toBeNull();
    expect(parseTransferRecipe({ ...good(), options: { unit: [{ id: '../x', label: 'כוס', systemKey: null }] } })).toBeNull();
    expect(parseTransferRecipe({ ...good(), options: { aisle: [] } })).toBeNull();
    expect(parseTransferRecipe({ ...good(), source: { kind: 'website', platform: null, url: 'javascript:alert(1)', urlHash: null, author: null, authorUrl: null, extractedFrom: [] } })).toBeNull();
    const g3 = good();
    (g3.content as Record<string, unknown>).story = 'ב'.repeat(LIMITS.story);
    (g3.content as Record<string, unknown>).steps = Array.from({ length: 30 }, (_, i) => ({ id: `sHuge${String(i).padStart(7, '0')}`, text: 'ד'.repeat(LIMITS.stepText), timerSec: null, imageId: null }));
    expect(parseTransferRecipe(g3)).toBeNull();
    expect(parseTransferRecipe(null)).toBeNull();
    expect(parseTransferRecipe('קובה')).toBeNull();
  });
});

describe('transferImageIds', () => {
  it('only the cover and step photos in the sender book folder, never another book or a made-it photo', () => {
    const t = buildTransferRecipe(recipe(), LISTS, { includeStory: true });
    expect(transferImageIds(t, FROM)).toEqual([`families/${FROM}/cover-xyz789`, `families/${FROM}/step-abc123`]);
    expect(transferImageIds(t, 'fOther000000000000001')).toEqual([]);
    const made = buildTransferRecipe(recipe({ coverImageId: `families/${FROM}/madeit/u1/p1` }), LISTS, { includeStory: true });
    expect(transferImageIds(made, FROM)).toEqual([`families/${FROM}/step-abc123`]);
  });
});
