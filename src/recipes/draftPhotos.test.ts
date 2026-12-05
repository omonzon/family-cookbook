import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT } from '../model/recipe';
import { clearDraft, loadDraft, pendingDraftSlot, saveDraft, type EditorDraft } from './editorDraft';
import { toForm } from './editorForm';
import { destroyDiscardedDraftPhotos, discardOfferedDraft as discardReal, orphanPhotoIds } from './draftPhotos';

/** The drafts below are stamped with small times: read them at a fixed "now" inside their 14 days. */
const discardOfferedDraft = (d: Parameters<typeof discardReal>[0]) => discardReal({ now: 5000, ...d });

// Fable final review L8: "מחיקת הטיוטה" also destroys the photos that session uploaded and the stored recipe
// does not use. Best effort, only this family's folder, and never anything a saved recipe references.

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const OTHER_FAM = 'fZ3pL8wQ1xK6mR9tYv2B';
const pid = (kind: string, n: string) => `families/${FAM}/${kind}_${n}`;
const COVER = pid('cover', 'k3Lm9xQ2');
const STEP = pid('step', 'v8Nn4tR1');
const SCAN1 = pid('scan', 'a1Bc7yZ0');
const SCAN2 = pid('scan', 'b2Cd8xY9');

function draftForm() {
  const f = toForm({
    ...EMPTY_CONTENT,
    title: 'עוגת גבינה של סבתא רחל',
    coverImageId: COVER,
    originalScanIds: [SCAN1, SCAN2],
    steps: [
      { id: 'sSte1Ee5Ff6G', text: 'לשים ולהתפיח.', timerSec: null, imageId: STEP },
      { id: 'sSte2Ee5Ff6H', text: 'לאפות.', timerSec: null, imageId: null },
    ],
  });
  return f;
}

describe('orphanPhotoIds', () => {
  it('every photo of the draft when nothing is stored (a new recipe), once each', () => {
    const f = draftForm();
    f.originalScanIds = [SCAN1, SCAN1, SCAN2];
    expect(orphanPhotoIds(f, FAM, []).sort()).toEqual([COVER, SCAN1, SCAN2, STEP].sort());
  });

  it('never a photo the stored recipe still uses', () => {
    expect(orphanPhotoIds(draftForm(), FAM, [COVER, SCAN1]).sort()).toEqual([SCAN2, STEP].sort());
    expect(orphanPhotoIds(draftForm(), FAM, [COVER, SCAN1, SCAN2, STEP])).toEqual([]);
  });

  it('only ids under this family\'s folder: another family\'s, a foreign path and a plain string are left alone', () => {
    const f = draftForm();
    f.coverImageId = `families/${OTHER_FAM}/cover_zz9Yy8Xx`;
    f.originalScanIds = [SCAN1, '../../etc/passwd', 'cover_without_folder', `families/${FAM}`, `families/${FAM}/`];
    expect(orphanPhotoIds(f, FAM, [])).toEqual([SCAN1, STEP].sort());
  });

  it('a draft with no photos, and null or empty ids', () => {
    expect(orphanPhotoIds(toForm(EMPTY_CONTENT), FAM, [])).toEqual([]);
    const f = draftForm();
    f.coverImageId = null;
    f.originalScanIds = [''];
    f.steps = f.steps.map((s) => ({ ...s, imageId: null }));
    expect(orphanPhotoIds(f, FAM, [])).toEqual([]);
  });
});

describe('destroyDiscardedDraftPhotos', () => {
  it('destroys each orphan once, through the injected function, and reports what it tried', async () => {
    const destroy = vi.fn(() => Promise.resolve());
    const tried = await destroyDiscardedDraftPhotos(draftForm(), FAM, [COVER], destroy);
    expect(destroy).toHaveBeenCalledTimes(3);
    expect(destroy.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual([SCAN1, SCAN2, STEP].sort());
    expect(tried.sort()).toEqual([SCAN1, SCAN2, STEP].sort());
  });

  it('a failure on one photo (offline, not found) does not stop the others and never throws', async () => {
    const destroy = vi.fn((id: string) => (id === STEP ? Promise.reject(new Error('offline')) : Promise.resolve()));
    await expect(destroyDiscardedDraftPhotos(draftForm(), FAM, [], destroy)).resolves.toHaveLength(4);
    expect(destroy).toHaveBeenCalledTimes(4);
  });

  it('a guard that says the recipe may be saved on the server stops everything (nothing from a saved recipe is destroyed)', async () => {
    const destroy = vi.fn(() => Promise.resolve());
    expect(await destroyDiscardedDraftPhotos(draftForm(), FAM, [], destroy, () => Promise.resolve(false))).toEqual([]);
    expect(await destroyDiscardedDraftPhotos(draftForm(), FAM, [], destroy, () => Promise.reject(new Error('offline')))).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
    expect(await destroyDiscardedDraftPhotos(draftForm(), FAM, [], destroy, () => Promise.resolve(true))).toHaveLength(4);
  });
});

// Fable fix-release review F1 (data loss): "מחיקת הטיוטה" destroys a photo only if the draft is still the very one
// stored, and never one that any recipe the book has loaded uses.
describe('discardOfferedDraft (F1)', () => {
  const UID = 'uAliceQ7mZ2x9LpR3tWv1';
  const PENDING = 'rPendingA00000000001';
  const baseDraft = (savedAt: number) => ({ form: draftForm(), savedAt, baseVersion: 0 });
  const holder = (cover: string | null, scans: string[] = []) => ({ coverImageId: cover, originalScanIds: scans, steps: [] });
  beforeEach(() => localStorage.clear());

  it('scenario A, two tabs: the other tab continued and saved (the shared draft moved away), so nothing is destroyed', async () => {
    const draft = baseDraft(1000);
    saveDraft(UID, FAM, null, draft.form, 0, 1000); // both tabs were offered this shared `new` draft
    const offered = loadDraft(UID, FAM, null, 1500) as EditorDraft;
    // Tab 2: "המשך מהטיוטה", save: the draft moves to its own key, the shared key is cleared; recipe A uses the cover.
    saveDraft(UID, FAM, pendingDraftSlot(PENDING), draft.form, 0, 2000, PENDING);
    clearDraft(UID, FAM, null);
    const destroy = vi.fn(() => Promise.resolve());
    const tried = await discardOfferedDraft({ uid: UID, familyId: FAM, slot: null, offered, recipes: [], destroy });
    expect(tried).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
    expect(loadDraft(UID, FAM, pendingDraftSlot(PENDING), 2500)).not.toBeNull(); // the other tab's draft is untouched
  });

  it('a newer draft in the same slot (another tab typed on) is neither cleared nor makes the old one\'s photos go', async () => {
    saveDraft(UID, FAM, null, draftForm(), 0, 1000);
    const offered = loadDraft(UID, FAM, null, 1500) as EditorDraft;
    const newer = { ...draftForm(), title: 'עוגת שוקולד של דודה שרה' };
    saveDraft(UID, FAM, null, newer, 0, 3000);
    const destroy = vi.fn(() => Promise.resolve());
    await discardOfferedDraft({ uid: UID, familyId: FAM, slot: null, offered, recipes: [], destroy });
    expect(destroy).not.toHaveBeenCalled();
    expect(loadDraft(UID, FAM, null, 3500)?.form.title).toBe(newer.title);
  });

  it('scenario B, storage was full at save so the shared draft is stale: the saved recipe\'s photos are kept, the unused ones go', async () => {
    saveDraft(UID, FAM, null, draftForm(), 0, 1000); // recipe A was saved with COVER and SCAN1; the stale draft stayed
    const offered = loadDraft(UID, FAM, null, 1500) as EditorDraft;
    const destroy = vi.fn(() => Promise.resolve());
    const tried = await discardOfferedDraft({ uid: UID, familyId: FAM, slot: null, offered, recipes: [holder(COVER, [SCAN1]), holder(null)], destroy });
    expect(tried.sort()).toEqual([SCAN2, STEP].sort());
    expect(destroy.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual([SCAN2, STEP].sort());
    expect(loadDraft(UID, FAM, null, 1500)).toBeNull(); // and the draft is gone
  });

  it('a draft that is still the stored one, with no recipe using its photos: all of them go and the draft is cleared', async () => {
    saveDraft(UID, FAM, null, draftForm(), 0, 1000);
    const offered = loadDraft(UID, FAM, null, 1500) as EditorDraft;
    const destroy = vi.fn(() => Promise.resolve());
    expect(await discardOfferedDraft({ uid: UID, familyId: FAM, slot: null, offered, recipes: [], destroy })).toHaveLength(4);
    expect(loadDraft(UID, FAM, null, 1500)).toBeNull();
  });

  it('a draft that carries a save id waits for the server\'s answer: the recipe exists (or the answer fails) means nothing is destroyed', async () => {
    saveDraft(UID, FAM, pendingDraftSlot(PENDING), draftForm(), 0, 1000, PENDING);
    const offered = loadDraft(UID, FAM, pendingDraftSlot(PENDING), 1500) as EditorDraft;
    const destroy = vi.fn(() => Promise.resolve());
    expect(await discardOfferedDraft({ uid: UID, familyId: FAM, slot: pendingDraftSlot(PENDING), offered, recipes: [], destroy, serverHas: () => Promise.resolve(true) })).toEqual([]);
    expect(await discardOfferedDraft({ uid: UID, familyId: FAM, slot: pendingDraftSlot(PENDING), offered, recipes: [], destroy, serverHas: () => Promise.reject(new Error('offline')) })).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
  });

  it('without the photo service (no destroy function) it only clears the draft', async () => {
    saveDraft(UID, FAM, null, draftForm(), 0, 1000);
    const offered = loadDraft(UID, FAM, null, 1500) as EditorDraft;
    expect(await discardOfferedDraft({ uid: UID, familyId: FAM, slot: null, offered, recipes: [] })).toEqual([]);
    expect(loadDraft(UID, FAM, null, 1500)).toBeNull();
  });
});
