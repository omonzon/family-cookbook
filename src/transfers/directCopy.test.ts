import type { User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRecipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

const store = new Map<string, Record<string, unknown>>();
/** Every setDoc path, in order (the Rules refuse a write that adds and removes nothing). */
const writes: string[] = [];
/** Makes every getDoc fail, as Firestore does offline. */
const offline = { on: false };
/** setDoc paths the Rules refuse (permission-denied). */
const refused = new Set<string>();
/** `writtenBefore`: the setDoc paths already written when the recipe create started. */
const createdRecipes: { familyId: string; content: unknown; source: unknown; writtenBefore: string[] }[] = [];
const addedUnits: { familyId: string; list: string; label: string; order: number }[] = [];
const mockTargetOptions: OptionLists = {
  course: [{ id: 'cTarget1', label: 'עיקריות', normLabel: 'עיקריות', order: 100, systemKey: 'main', archived: false }],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  unit: [{ id: 'uTargetGram', label: 'גרם', normLabel: 'גרם', order: 100, systemKey: 'gram', archived: false }],
  aisle: [],
  meal: [],
};

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/'), id: segments[segments.length - 1] ?? '' }),
    getDoc: async (ref: { path: string }) => {
      if (offline.on) throw new Error('Failed to get document because the client is offline.');
      const d = store.get(ref.path);
      return { exists: () => d !== undefined, data: () => d };
    },
    collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    getDocsFromServer: async (ref: { path: string }) => {
      if (offline.on) throw new Error('Failed to get documents because the client is offline.');
      const prefix = `${ref.path}/`;
      const docs = [...store.entries()]
        .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
        .map(([p, d]) => ({ id: p.slice(prefix.length), data: () => d }));
      return { docs };
    },
    setDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
      if (refused.has(ref.path)) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
      writes.push(ref.path);
      store.set(ref.path, data);
    },
    deleteDoc: async (ref: { path: string }) => {
      store.delete(ref.path);
    },
    serverTimestamp: () => 'SERVER_TS',
  };
});
vi.mock('../options/api', () => ({
  addOption: vi.fn(async (familyId: string, list: string, label: string, order: number) => {
    addedUnits.push({ familyId, list, label, order });
    return `uNew_${addedUnits.length}`;
  }),
  readAllOptions: vi.fn(async () => mockTargetOptions),
}));
vi.mock('../recipes/api', () => ({
  startCreateRecipe: vi.fn((_user: unknown, familyId: string, content: unknown, source: unknown) => {
    createdRecipes.push({ familyId, content, source, writtenBefore: [...writes] });
    return { id: `rCopy_${createdRecipes.length}`, done: Promise.resolve() };
  }),
}));

const {
  copyRecipesToMyFamily,
  copyRecipesToMyFamilyIn,
  mayDestroyAfterRelease,
  registerSharedImagesIn,
  releaseSharedImageIn,
  sharedImageRefId,
} = await import('./directCopy');

const fakeDb = {} as Firestore;
const user = {
  uid: 'uOwner0000000000000000000001',
  displayName: 'רחל לוי',
  email: 'rachel@example.com',
} as User;

const fromOptions: OptionLists = {
  course: [{ id: 'cFrom1', label: 'מנה עיקרית', normLabel: 'מנה עיקרית', order: 100, systemKey: 'main', archived: false }],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  unit: [
    { id: 'uFromGram', label: 'ג׳', normLabel: 'ג', order: 100, systemKey: 'gram', archived: false },
    { id: 'uFromCup', label: 'כוס מדידה', normLabel: 'כוס מדידה', order: 200, systemKey: null, archived: false },
  ],
  aisle: [],
  meal: [],
};

beforeEach(() => {
  store.clear();
  writes.length = 0;
  offline.on = false;
  refused.clear();
  createdRecipes.length = 0;
  addedUnits.length = 0;
});

describe('sharedImageRefId', () => {
  it('replaces all slashes with double underscores', () => {
    expect(sharedImageRefId('families/fA1/cover/img_1')).toBe('families__fA1__cover__img_1');
  });
});

describe('registerSharedImagesIn & releaseSharedImageIn', () => {
  it('registers valid shared images and ignores invalid or madeit ids', async () => {
    await registerSharedImagesIn(
      fakeDb,
      [
        'families/fFamA/cover/photo1',
        'families/fFamA/madeit/u1/pic1',
        'https://example.com/evil.jpg',
        'families/fFamA/cover/photo1',
      ],
      ['fFamA', 'fFamB'],
    );

    expect(store.size).toBe(1);
    expect(store.get('sharedImageRefs/families__fFamA__cover__photo1')).toEqual({
      publicId: 'families/fFamA/cover/photo1',
      families: ['fFamA', 'fFamB'],
      updatedAt: 'SERVER_TS',
    });
  });

  // F1: the Rules let a book be added only on the word of the first (or second) book of the list,
  // one already listed that the writer belongs to, so the source book of the copy goes first.
  it('merges additional family ids into an existing sharedImageRefs doc, the source book first', async () => {
    const pid = 'families/fFamA/steps/s1';
    await registerSharedImagesIn(fakeDb, [pid], ['fFamA', 'fFamB']);
    await registerSharedImagesIn(fakeDb, [pid], ['fFamB', 'fFamC']);

    expect(store.get(`sharedImageRefs/${sharedImageRefId(pid)}`)).toEqual({
      publicId: pid,
      families: ['fFamB', 'fFamA', 'fFamC'],
      updatedAt: 'SERVER_TS',
    });
  });

  it('answers which photos the Rules refused to register, and still throws on any other failure', async () => {
    const ok = 'families/fFamA/cover/sabichOk1';
    const old = 'families/fFamZ/cover/legacyNoRef2';
    refused.add(`sharedImageRefs/${sharedImageRefId(old)}`);
    await expect(registerSharedImagesIn(fakeDb, [ok, old], ['fFamA', 'fFamB'])).resolves.toEqual([old]);
    expect(store.has(`sharedImageRefs/${sharedImageRefId(ok)}`)).toBe(true);
    offline.on = true;
    await expect(registerSharedImagesIn(fakeDb, ['families/fFamA/cover/other3'], ['fFamA', 'fFamB'])).rejects.toThrow();
  });

  it('returns true immediately when no sharedImageRefs doc exists', async () => {
    await expect(releaseSharedImageIn(fakeDb, 'families/fFamA/cover/unshared', 'fFamA')).resolves.toBe(true);
    expect(store.size).toBe(0);
  });

  it('keeps the image while another book still points to it, and releases when the last book removes it', async () => {
    const pid = 'families/fFamA/cover/shared1';
    await registerSharedImagesIn(fakeDb, [pid], ['fFamA', 'fFamB']);

    // First book removes/purges: fFamB still points to it -> returns false (do NOT destroy)
    await expect(releaseSharedImageIn(fakeDb, pid, 'fFamA')).resolves.toBe(false);
    expect(store.get(`sharedImageRefs/${sharedImageRefId(pid)}`)).toEqual({
      publicId: pid,
      families: ['fFamB'],
      updatedAt: 'SERVER_TS',
    });

    // Last book removes/purges: doc is deleted -> returns true (safe to destroy in Cloudinary)
    await expect(releaseSharedImageIn(fakeDb, pid, 'fFamB')).resolves.toBe(true);
    expect(store.has(`sharedImageRefs/${sharedImageRefId(pid)}`)).toBe(false);
  });

  // The Rules accept only a write that adds or removes a book, so a no-op is never sent.
  it('does not rewrite a ref that already lists every book of the copy', async () => {
    const pid = 'families/fFamA/cover/shakshuka9Kq2';
    await registerSharedImagesIn(fakeDb, [pid], ['fFamA', 'fFamB']);
    await registerSharedImagesIn(fakeDb, [pid], ['fFamB', 'fFamA']);
    expect(writes).toEqual([`sharedImageRefs/${sharedImageRefId(pid)}`]);
  });

  it('a book that is not listed releases without writing: kept while others use it, free when the list is empty', async () => {
    const pid = 'families/fFamA/steps/kugel7Lm2';
    const path = `sharedImageRefs/${sharedImageRefId(pid)}`;
    store.set(path, { publicId: pid, families: ['fFamB'], updatedAt: 'OLD' });
    await expect(releaseSharedImageIn(fakeDb, pid, 'fFamC')).resolves.toBe(false);
    store.set(path, { publicId: pid, families: [], updatedAt: 'OLD' });
    await expect(releaseSharedImageIn(fakeDb, pid, 'fFamC')).resolves.toBe(true);
    expect(writes).toEqual([]);
    expect(store.get(path)).toEqual({ publicId: pid, families: [], updatedAt: 'OLD' });
  });
});

// F2: the ref lists books, not recipes. A book with two recipes that show the same photo (copied
// twice, say) keeps its place in the list until the last of them lets the photo go.
describe('releaseSharedImageIn: another recipe of the same book still shows the photo', () => {
  const pid = 'families/fFamA/cover/jachnun5Rt8';
  const refPath = `sharedImageRefs/${sharedImageRefId(pid)}`;
  const recipe = (id: string, data: Record<string, unknown>) =>
    store.set(`families/fFamB/recipes/${id}`, { title: 'ג׳חנון של סבתא', coverImageId: null, originalScanIds: [], steps: [], ...data });

  it('keeps the book listed (no write) and answers false while another recipe uses it as a cover, a step photo or a scan', async () => {
    store.set(refPath, { publicId: pid, families: ['fFamB'], updatedAt: 'OLD' });
    for (const other of [{ coverImageId: pid }, { steps: [{ id: 's1', text: 'לגלגל', imageId: pid }] }, { originalScanIds: [pid] }]) {
      store.delete('families/fFamB/recipes/rOther0000000000002');
      recipe('rOther0000000000002', other);
      await expect(releaseSharedImageIn(fakeDb, pid, 'fFamB', 'rGone00000000000001')).resolves.toBe(false);
      expect(store.get(refPath)).toMatchObject({ families: ['fFamB'] });
    }
    expect(writes).toEqual([]);
  });

  it('ignores the recipe that is letting the photo go, and other books’ recipes', async () => {
    store.set(refPath, { publicId: pid, families: ['fFamB'], updatedAt: 'OLD' });
    recipe('rEdited000000000003', { coverImageId: pid }); // the editor's own save may not be on the server yet
    store.set('families/fFamC/recipes/rElse00000000000004', { coverImageId: pid, originalScanIds: [], steps: [] });
    await expect(releaseSharedImageIn(fakeDb, pid, 'fFamB', 'rEdited000000000003')).resolves.toBe(true);
    expect(store.has(refPath)).toBe(false);
  });

  it('keeps the photo (false) when the book’s recipes cannot be read', async () => {
    store.set(refPath, { publicId: pid, families: ['fFamB'], updatedAt: 'OLD' });
    offline.on = true;
    await expect(mayDestroyAfterRelease(fakeDb, pid, 'fFamB', 'rGone00000000000001')).resolves.toBe(false);
  });
});

// Purge and the editor destroy a photo only when the release says no book uses it. When unsure
// (offline, a Rules refusal), the photo stays: a leftover file costs little, a missing one breaks a book.
describe('mayDestroyAfterRelease', () => {
  it('is true when the last book released the photo, false while another book uses it', async () => {
    const pid = 'families/fFamA/cover/challah4Pq7';
    await registerSharedImagesIn(fakeDb, [pid], ['fFamA', 'fFamB']);
    await expect(mayDestroyAfterRelease(fakeDb, pid, 'fFamA')).resolves.toBe(false);
    await expect(mayDestroyAfterRelease(fakeDb, pid, 'fFamB')).resolves.toBe(true);
  });
  it('keeps the photo (false) when the ref cannot be read or written', async () => {
    const pid = 'families/fFamA/cover/challah4Pq7';
    await registerSharedImagesIn(fakeDb, [pid], ['fFamA', 'fFamB']);
    offline.on = true;
    await expect(mayDestroyAfterRelease(fakeDb, pid, 'fFamA')).resolves.toBe(false);
    await expect(mayDestroyAfterRelease(fakeDb, 'families/fFamA/cover/neverShared1', 'fFamA')).resolves.toBe(false);
  });
});

describe('copyRecipesToMyFamilyIn & copyRecipesToMyFamily', () => {
  it('copies recipes using Copy-on-Write images, maps options, creates missing units, and registers sharedImageRefs', async () => {
    const validRecipe = parseRecipe('rSource00000000000001', {
      title: 'שקשוקה של שבת',
      story: 'מתכון מהספר הראשון',
      fromPerson: 'אבא',
      servings: 4,
      courseIds: ['cFrom1'],
      ingredientGroups: [
        {
          id: 'g1',
          title: '',
          items: [
            { id: 'i1', qty: 200, unitId: 'uFromGram', name: 'עגבניות', note: '' },
            { id: 'i2', qty: 1, unitId: 'uFromCup', name: 'מים', note: '' },
          ],
        },
      ],
      steps: [
        { id: 's1', text: 'לבשל עגבניות', timerSec: null, imageId: 'families/fFamA/steps/step1' },
      ],
      coverImageId: 'families/fFamA/cover/main1',
    });
    const invalidRecipe = parseRecipe('rInvalid0000000000002', {
      title: '   ',
      ingredientGroups: [],
      steps: [],
    });

    const outcome = await copyRecipesToMyFamilyIn(
      fakeDb,
      user,
      { id: 'fFamA', name: 'משפחת כהן' },
      'fFamB',
      [validRecipe, invalidRecipe],
      fromOptions,
      mockTargetOptions,
    );

    expect(outcome).toEqual({ copied: 1, skipped: 1, photosDropped: 0 });
    expect(addedUnits).toEqual([
      { familyId: 'fFamB', list: 'unit', label: 'כוס מדידה', order: 1100 },
    ]);
    expect(createdRecipes).toHaveLength(1);
    const created = createdRecipes[0];
    expect(created).toBeDefined();
    expect(created?.familyId).toBe('fFamB');
    expect(created?.content).toMatchObject({
      title: 'שקשוקה של שבת',
      story: 'מתכון מהספר הראשון',
      fromPerson: 'אבא',
      courseIds: ['cTarget1'],
      coverImageId: 'families/fFamA/cover/main1',
      steps: [{ id: 's1', text: 'לבשל עגבניות', timerSec: null, imageId: 'families/fFamA/steps/step1' }],
    });
    expect(created?.source).toMatchObject({
      extractedFrom: ['family-transfer'],
      author: 'רחל לוי · משפחת כהן',
    });
    expect(store.get('sharedImageRefs/families__fFamA__cover__main1')).toMatchObject({
      families: ['fFamA', 'fFamB'],
    });
    expect(store.get('sharedImageRefs/families__fFamA__steps__step1')).toMatchObject({
      families: ['fFamA', 'fFamB'],
    });
  });

  // S11: the Rules accept a cover from another book's folder only when its sharedImageRefs doc
  // already lists the receiving book, so the refs must be written before the recipe.
  it('writes the shared photo refs before the recipe, and writes no recipe when they cannot be registered', async () => {
    const recipe = parseRecipe('rSource00000000000005', {
      title: 'חלה מתוקה של סבתא',
      ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 1, unitId: null, name: 'קמח', note: '' }] }],
      steps: [{ id: 's1', text: 'לשים בצק רך', timerSec: null, imageId: null }],
      coverImageId: 'families/fFamA/cover_Hl9Qz2Wx',
    });
    await copyRecipesToMyFamilyIn(fakeDb, user, { id: 'fFamA', name: 'משפחת כהן' }, 'fFamB', [recipe], fromOptions, mockTargetOptions);
    expect(createdRecipes[0]?.writtenBefore).toContain('sharedImageRefs/families__fFamA__cover_Hl9Qz2Wx');

    createdRecipes.length = 0;
    store.clear();
    offline.on = true;
    await expect(
      copyRecipesToMyFamilyIn(fakeDb, user, { id: 'fFamA', name: 'משפחת כהן' }, 'fFamB', [recipe], fromOptions, mockTargetOptions),
    ).rejects.toThrow();
    expect(createdRecipes).toHaveLength(0);
  });

  it('copyRecipesToMyFamily loads target options via readAllOptions', async () => {
    const recipe = parseRecipe('rSource00000000000003', {
      title: 'סלט ירקות',
      ingredientGroups: [],
      steps: [{ id: 's1', text: 'לחתוך ירקות', timerSec: null, imageId: null }],
    });

    const outcome = await copyRecipesToMyFamily(
      user,
      { id: 'fFamA', name: 'משפחת כהן' },
      'fFamB',
      [recipe],
      fromOptions,
    );

    expect(outcome).toEqual({ copied: 1, skipped: 0, photosDropped: 0 });
    expect(createdRecipes).toHaveLength(1);
  });

  // F1: an old copy can show a photo that no ref lists for its book, so no listed book vouches for
  // it and the Rules refuse to register it. The recipe is still copied, without that photo.
  it('copies a recipe without the photos the Rules refuse to register, and counts them', async () => {
    const legacyCover = 'families/fFamZ/cover/oldCopyNoRef7';
    const legacyStep = 'families/fFamZ/steps/oldStepNoRef8';
    const fine = 'families/fFamA/steps/fineStep9Kq';
    refused.add(`sharedImageRefs/${sharedImageRefId(legacyCover)}`);
    refused.add(`sharedImageRefs/${sharedImageRefId(legacyStep)}`);
    const recipe = parseRecipe('rSource00000000000006', {
      title: 'עוגת גבינה של דודה מרים',
      ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 500, unitId: 'uFromGram', name: 'גבינה לבנה', note: '' }] }],
      steps: [
        { id: 's1', text: 'לערבב', timerSec: null, imageId: legacyStep },
        { id: 's2', text: 'לאפות', timerSec: 3000, imageId: fine },
      ],
      coverImageId: legacyCover,
    });
    const outcome = await copyRecipesToMyFamilyIn(fakeDb, user, { id: 'fFamA', name: 'משפחת כהן' }, 'fFamB', [recipe], fromOptions, mockTargetOptions);
    expect(outcome).toEqual({ copied: 1, skipped: 0, photosDropped: 2 });
    expect(createdRecipes[0]?.content).toMatchObject({
      coverImageId: null,
      steps: [{ id: 's1', imageId: null }, { id: 's2', imageId: fine }],
    });
  });
});
