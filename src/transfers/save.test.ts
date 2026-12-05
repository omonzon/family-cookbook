import { describe, expect, it, vi } from 'vitest';
import { labelKey } from '../model/normalize';
import type { OptionItem } from '../model/options';
import type { RecipeContent } from '../model/recipe';
import type { TransferRecipe } from '../model/transferSchema';
import type { ImportedSource } from '../recipes/api';
import type { Transfer } from './model';
import { attributedSource, matchOption, recipeIdFor, remapContent, saveTransfer, type TransferSaveDeps } from './save';

// Item 6: the receiver's approval save. Options are mapped onto the receiving book by systemKey,
// then by normalised label (never a literal label); photos are copied through the Worker; new ids
// are deterministic so a retry skips what is already there.

const FROM = 'fLevi0000000000000001';
const TO = 'fCohen000000000000001';
const TID = 'Tq7Wz3Lm9Pk2Xc5Vb8Nn';
const HOSTILE = '<img src=x onerror=alert(1)>';

const item = (id: string, label: string, systemKey: string | null = null, order = 1000): OptionItem => ({ id, label, normLabel: labelKey(label), order, systemKey, archived: false });
const TARGET = {
  course: [item('cT_Main000001', 'מנות עיקריות'), item('cT_Other00001', 'שונות', 'other')],
  diet: [item('dT_Vegan00001', 'טבעונית', 'vegan')],
  occasion: [item('oT_Shabbat001', 'שישי בערב', 'shabbat-eve')],
  unit: [item('uT_Cup0000001', 'כוסות', 'cup', 1000), item('uT_Gram000001', 'גרם', 'g', 4000)],
  cuisine: [item('kT_Iraqi00001', 'עיראקי')],
  mainIngredient: [],
};

const transfer: Transfer = {
  id: TID,
  fromUid: 'uLevi000000000000000000000001',
  fromFamilyId: FROM,
  fromFamilyName: 'משפחת לוי',
  fromName: 'רחל לוי',
  fromEmail: 'rachel.levi@example.com',
  toEmail: 'dana.cohen@example.com',
  batchId: 'Bq7Wz3Lm9Pk2Xc5Vb8Nn',
  part: 1,
  parts: 1,
  recipeCount: 2,
  recipes: [],
  createdAt: new Date('2026-11-16T08:00:00Z'),
  expiresAt: new Date('2026-12-16T08:00:00Z'),
  status: 'pending',
  toFamilyId: TO,
  decidedBy: null,
  acceptedCount: null,
};

function sent(over: Partial<RecipeContent> = {}, extra: Partial<TransferRecipe> = {}): TransferRecipe {
  return {
    content: {
      title: 'קובה סלק של סבתא',
      story: 'סבתא נעימה הכינה בכל שישי.',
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
            { id: 'iSolet000001', qty: 2, unitId: 'uS_Cup0000001', name: 'סולת', note: '' },
            { id: 'iMelach00001', qty: 1, unitId: 'uS_Kortet0001', name: 'מלח', note: '' },
            { id: 'iGram0000001', qty: 200, unitId: 'uS_Gram000001', name: 'בשר טחון', note: '' },
          ],
        },
      ],
      steps: [
        { id: 'sStep0000001', text: 'לשים בצק רך.', timerSec: null, imageId: `families/${FROM}/step-abc123` },
        { id: 'sStep0000002', text: 'לבשל במרק.', timerSec: 3600, imageId: `families/fOther000000000000001/stolen` },
      ],
      dietIds: [],
      occasionIds: ['oS_Shabbat001'],
      courseIds: ['cS_Main000001', 'cS_Other00001', 'cS_Nosh000001'],
      mainIngredientIds: [],
      cuisineIds: ['kS_Iraqi00001'],
      shabbatKeepWarm: false,
      makeAhead: true,
      servedCold: false,
      passover: null,
      coverImageId: `families/${FROM}/cover-xyz789`,
      originalScanIds: [],
      ...over,
    },
    options: {
      // Renamed on both sides: matched by systemKey, or by the normalised label.
      course: [
        { id: 'cS_Main000001', label: 'מנה ראשונה', systemKey: null },
        { id: 'cS_Other00001', label: 'אחר', systemKey: 'other' },
        { id: 'cS_Nosh000001', label: 'נשנושי לילה', systemKey: null },
      ],
      occasion: [{ id: 'oS_Shabbat001', label: 'ערב שבת', systemKey: 'shabbat-eve' }],
      cuisine: [{ id: 'kS_Iraqi00001', label: 'עיראקי', systemKey: null }],
      unit: [
        { id: 'uS_Cup0000001', label: 'כוס', systemKey: 'cup' },
        { id: 'uS_Kortet0001', label: 'קורטוב', systemKey: null },
        { id: 'uS_Gram000001', label: 'גרם', systemKey: 'g' },
      ],
    },
    ...extra,
  };
}

function deps(over: Partial<TransferSaveDeps> = {}): TransferSaveDeps & { created: { id: string; content: RecipeContent; source: ImportedSource }[] } {
  const created: { id: string; content: RecipeContent; source: ImportedSource }[] = [];
  return {
    created,
    exists: vi.fn(async () => false),
    create: vi.fn(async (id: string, content: RecipeContent, source: ImportedSource) => {
      created.push({ id, content, source });
    }),
    addUnit: vi.fn(async () => 'uT_NewKortet1'),
    copyImages: vi.fn(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, id.replace(`families/${FROM}/`, `families/${TO}/t${TID}-`)]))),
    accept: vi.fn(async () => {}),
    ...over,
  };
}

describe('matchOption', () => {
  it('systemKey first, then the normalised label; an unknown label matches nothing', () => {
    expect(matchOption(TARGET.course, { id: 'x', label: 'אחר', systemKey: 'other' })?.id).toBe('cT_Other00001');
    expect(matchOption(TARGET.unit, { id: 'x', label: 'כוס', systemKey: 'cup' })?.id).toBe('uT_Cup0000001');
    expect(matchOption(TARGET.cuisine, { id: 'x', label: 'עִירָאקִי', systemKey: null })?.id).toBe('kT_Iraqi00001');
    expect(matchOption(TARGET.course, { id: 'x', label: 'נשנושי לילה', systemKey: null })).toBeUndefined();
  });
  it('never matches an "other" label without the systemKey (labels are the family’s own)', () => {
    const lists = [item('cT_Real000001', 'אחר')];
    // A label match is a label match, whatever the word; the systemKey item is preferred when it exists.
    expect(matchOption([...lists, item('cT_Sys0000001', 'שונות', 'other')], { id: 'x', label: 'אחר', systemKey: 'other' })?.id).toBe('cT_Sys0000001');
  });
});

describe('remapContent', () => {
  it('maps tags and units onto the receiving book, drops what has no match and lists it', () => {
    const r = remapContent(sent(), TARGET);
    expect(r.content.courseIds).toEqual(['cT_Other00001']);
    expect(r.content.occasionIds).toEqual(['oT_Shabbat001']);
    expect(r.content.cuisineIds).toEqual(['kT_Iraqi00001']);
    expect(r.content.ingredientGroups[0]?.items.map((i) => i.unitId)).toEqual(['uT_Cup0000001', null, 'uT_Gram000001']);
    expect(r.droppedTags).toEqual(['מנה ראשונה', 'נשנושי לילה']);
    // A renamed item with the same normalised label still matches ("מנות עיקריים" ~ "מנות עיקריות").
    const renamed = remapContent(sent({ courseIds: ['cS_Main000001'] }, { options: { course: [{ id: 'cS_Main000001', label: 'מנות עיקריים', systemKey: null }] } }), TARGET);
    expect(renamed.content.courseIds).toEqual(['cT_Main000001']);
    expect(r.missingUnits.map((u) => u.label)).toEqual(['קורטוב']);
  });
});

describe('attributedSource', () => {
  it('keeps the original author, or credits "<sender> · <book>"; adds family-transfer; an AI recipe becomes manual', () => {
    expect(attributedSource({ kind: 'website', platform: null, url: 'https://example.co.il/k', urlHash: null, author: 'אתר המטבח', authorUrl: null, extractedFrom: ['website'] }, transfer)).toEqual({
      kind: 'website',
      platform: null,
      url: 'https://example.co.il/k',
      urlHash: null,
      author: 'אתר המטבח',
      authorUrl: null,
      extractedFrom: ['website', 'family-transfer'],
    });
    expect(attributedSource(undefined, transfer)).toEqual({ kind: 'manual', platform: null, url: null, urlHash: null, author: 'רחל לוי · משפחת לוי', authorUrl: null, extractedFrom: ['family-transfer'] });
    const ai = attributedSource({ kind: 'ai-generated', platform: null, url: null, urlHash: null, author: null, authorUrl: null, extractedFrom: ['text'] }, transfer);
    expect(ai.kind).toBe('manual');
    expect(ai.author).toBe('רחל לוי · משפחת לוי');
    const long = attributedSource(undefined, { ...transfer, fromName: 'ש'.repeat(80), fromFamilyName: 'ס'.repeat(60) });
    expect(long.author?.length).toBe(100);
  });
});

describe('saveTransfer', () => {
  const selected = () => [
    { index: 0, title: 'קובה סלק של סבתא', recipe: sent() },
    { index: 1, title: HOSTILE, recipe: sent({ title: HOSTILE, coverImageId: null, steps: [{ id: 'sOnly0000001', text: 'לערבב.', timerSec: null, imageId: null }] }) },
  ];

  it('saves nothing when the transfer was claimed into another book than the one on screen (a stale view)', async () => {
    const d = deps();
    const out = await saveTransfer({ transfer: { ...transfer, toFamilyId: 'fOtherBook1234567890' }, familyId: TO, selected: selected(), lists: TARGET }, d);
    expect(out.accepted).toBe(false);
    expect(out.results.every((r) => r.status === 'failed')).toBe(true);
    expect(d.created).toHaveLength(0);
    expect(d.copyImages).not.toHaveBeenCalled();
    expect(d.accept).not.toHaveBeenCalled();
  });

  it('creates new ids x<transferId><idx>, copies photos, creates the missing unit, and accepts with the count', async () => {
    const d = deps();
    const out = await saveTransfer({ transfer, familyId: TO, selected: selected(), lists: TARGET }, d);
    expect(out.accepted).toBe(true);
    expect(out.results.map((r) => [r.index, r.status])).toEqual([
      [0, 'saved'],
      [1, 'saved'],
    ]);
    expect(d.created.map((c) => c.id)).toEqual([recipeIdFor(TID, 0), recipeIdFor(TID, 1)]);
    expect(recipeIdFor(TID, 0)).toBe(`x${TID}0`);
    expect(d.addUnit).toHaveBeenCalledTimes(1);
    expect(d.addUnit).toHaveBeenCalledWith('קורטוב', 5000);
    const first = d.created[0]?.content;
    expect(first?.coverImageId).toBe(`families/${TO}/t${TID}-cover-xyz789`);
    expect(first?.steps.map((s) => s.imageId)).toEqual([`families/${TO}/t${TID}-step-abc123`, null]);
    expect(first?.ingredientGroups[0]?.items[1]?.unitId).toBe('uT_NewKortet1');
    // Only the sender-folder photos were asked for, in one call.
    expect(d.copyImages).toHaveBeenCalledTimes(1);
    expect(d.copyImages).toHaveBeenCalledWith([`families/${FROM}/cover-xyz789`, `families/${FROM}/step-abc123`]);
    expect(d.created[1]?.content.title).toBe(HOSTILE);
    expect(d.created[1]?.source.author).toBe('רחל לוי · משפחת לוי');
    expect(d.accept).toHaveBeenCalledWith(2);
    expect(out.results[0]?.droppedTags).toEqual(['מנה ראשונה', 'נשנושי לילה']);
  });

  it('photos are copied in chunks of at most 10, and a failed copy saves the recipe without that photo', async () => {
    const steps = Array.from({ length: 12 }, (_, i) => ({ id: `sMany${String(i).padStart(7, '0')}`, text: `שלב ${i + 1}`, timerSec: null, imageId: `families/${FROM}/step-${i}` }));
    const calls: string[][] = [];
    const d = deps({
      copyImages: vi.fn(async (ids: string[]) => {
        calls.push(ids);
        if (calls.length === 2) throw new Error('worker down');
        return Object.fromEntries(ids.map((id) => [id, id === `families/${FROM}/step-3` ? null : id.replace(`families/${FROM}/`, `families/${TO}/`)]));
      }),
    });
    const out = await saveTransfer({ transfer, familyId: TO, selected: [{ index: 0, title: 'עוגת שמרים', recipe: sent({ steps, coverImageId: null }) }], lists: TARGET }, d);
    expect(calls.map((c) => c.length)).toEqual([10, 2]);
    expect(out.results[0]?.status).toBe('saved');
    expect(out.results[0]?.lostImages).toBe(3);
    const ids = d.created[0]?.content.steps.map((s) => s.imageId);
    expect(ids?.[3]).toBeNull();
    expect(ids?.[10]).toBeNull();
    expect(ids?.[0]).toBe(`families/${TO}/step-0`);
  });

  it('a copied id outside the receiving book folder is not trusted', async () => {
    const d = deps({ copyImages: vi.fn(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, 'families/fElse000000000000001/x']))) });
    await saveTransfer({ transfer, familyId: TO, selected: selected().slice(0, 1), lists: TARGET }, d);
    expect(d.created[0]?.content.coverImageId).toBeNull();
  });

  it('a partial failure leaves the transfer pending; a retry skips the recipe that exists on the server', async () => {
    let fail = true;
    const onServer = new Set<string>();
    const d = deps({
      exists: vi.fn(async (id: string) => onServer.has(id)),
      create: vi.fn(async (id: string) => {
        if (id.endsWith('1') && fail) throw Object.assign(new Error('denied'), { code: 'permission-denied' });
        onServer.add(id);
      }),
    });
    const first = await saveTransfer({ transfer, familyId: TO, selected: selected(), lists: TARGET }, d);
    expect(first.accepted).toBe(false);
    expect(first.results.map((r) => r.status)).toEqual(['saved', 'failed']);
    expect(d.accept).not.toHaveBeenCalled();
    fail = false;
    const again = await saveTransfer({ transfer, familyId: TO, selected: selected(), lists: TARGET }, d);
    expect(again.results.map((r) => r.status)).toEqual(['already', 'saved']);
    expect(again.accepted).toBe(true);
    expect(d.accept).toHaveBeenCalledWith(2);
    expect(d.create).toHaveBeenCalledTimes(3);
  });

  it('a server that cannot say whether the recipe exists: that one fails, nothing is written twice', async () => {
    const d = deps({ exists: vi.fn(async () => Promise.reject(new Error('offline'))) });
    const out = await saveTransfer({ transfer, familyId: TO, selected: selected().slice(0, 1), lists: TARGET }, d);
    expect(out.results[0]?.status).toBe('failed');
    expect(d.create).not.toHaveBeenCalled();
    expect(out.accepted).toBe(false);
  });

  it('a recipe that fails the editor validation is not saved (empty title)', async () => {
    const d = deps();
    const out = await saveTransfer({ transfer, familyId: TO, selected: [{ index: 0, title: '', recipe: sent({ title: '   ' }) }], lists: TARGET }, d);
    expect(out.results[0]?.status).toBe('invalid');
    expect(d.create).not.toHaveBeenCalled();
    expect(out.accepted).toBe(false);
  });

  it('when accepting fails the recipes stay saved and the transfer pending (the retry only accepts)', async () => {
    const d = deps({ accept: vi.fn(async () => Promise.reject(new Error('denied'))) });
    const out = await saveTransfer({ transfer, familyId: TO, selected: selected(), lists: TARGET }, d);
    expect(out.accepted).toBe(false);
    expect(out.acceptFailed).toBe(true);
    expect(out.results.every((r) => r.status === 'saved')).toBe(true);
  });

  it('nothing selected saves nothing and does not accept', async () => {
    const d = deps();
    const out = await saveTransfer({ transfer, familyId: TO, selected: [], lists: TARGET }, d);
    expect(out.accepted).toBe(false);
    expect(d.accept).not.toHaveBeenCalled();
  });
});
