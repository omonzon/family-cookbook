import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, type RecipeContent } from '../model/recipe';
import { decideDraft, draftDiffersFrom, pickPendingOffer } from './draftStartup';
import type { EditorDraft } from './editorDraft';
import { toForm } from './editorForm';

// UX C2 (Fable review F2): what the editor does with a draft it finds on opening. A draft that says
// what the recipe already says is not offered; it is removed only when the SERVER is known to have it
// (a save the server has not confirmed may be all the person has).

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const SAVED_ID = 'rSavedUX2E000000000001';
const content = (extra: Partial<RecipeContent> = {}): RecipeContent => ({
  ...EMPTY_CONTENT,
  title: 'קוגל תפוחי אדמה של סבתא רחל',
  ingredientGroups: [{ id: 'gKugel1Aa2Bb', title: '', items: [{ id: 'iPota1Cc3Dd4', qty: 1.5, unitId: 'uKgx5Mc3Sd8VjK', name: 'תפוחי אדמה', note: '' }] }],
  steps: [{ id: 'sSte1Ee5Ff6G', text: 'מערבבים ואופים.', timerSec: null, imageId: null }],
  ...extra,
});
const draftOf = (c: RecipeContent, extra: Partial<EditorDraft> = {}): EditorDraft => ({ form: toForm(c), savedAt: 1_786_000_000_000, baseVersion: 3, ...extra });

function deps(over: Partial<{ server: RecipeContent | null | 'offline'; cached: boolean }> = {}) {
  const { server = null, cached = false } = over;
  return {
    fetchServer: vi.fn(async (): Promise<RecipeContent | null> => {
      if (server === 'offline') throw Object.assign(new Error('offline'), { code: 'unavailable' });
      return server;
    }),
    inLocalCache: vi.fn(async () => cached),
    clear: vi.fn(),
    liveId: 'rKugelUX2E000000000001',
  };
}

describe('draftDiffersFrom', () => {
  it('a blank trailing row, a blank step and other ids are not a difference', () => {
    const live = content();
    const d = draftOf(content({ ingredientGroups: [{ id: 'gOther9Zz8Yy', title: '', items: [{ id: 'iOther9Zz8Yy7', qty: 1.5, unitId: 'uKgx5Mc3Sd8VjK', name: 'תפוחי אדמה', note: '' }] }] }));
    d.form.groups[0]?.items.push({ id: 'iBlank1Aa2Bb3', qtyText: '', unitId: null, name: '', note: '' });
    d.form.steps.push({ id: 'sBlank1Aa2Bb3', text: '  ', timerMin: '', imageId: null });
    expect(draftDiffersFrom(d, live)).toBe(false);
  });
  it('a changed title or quantity is one; for a new recipe the base is an empty one', () => {
    expect(draftDiffersFrom(draftOf(content({ title: 'קוגל תפוחי אדמה של סבתא רחל, בלי בצל' })), content())).toBe(true);
    expect(draftDiffersFrom(draftOf(EMPTY_CONTENT), null)).toBe(false);
    expect(draftDiffersFrom(draftOf(content()), null)).toBe(true);
  });
});

describe('decideDraft', () => {
  it('an edit with only a blank trailing row: no banner, and the stored draft goes once the server has the same content', async () => {
    const live = content();
    const d = draftOf(live);
    d.form.groups[0]?.items.push({ id: 'iBlank1Aa2Bb3', qtyText: '', unitId: null, name: '', note: '' });
    const dep = deps({ server: live });
    expect(await decideDraft(d, { familyId: FAM, live, ...dep })).toBe('hide');
    expect(dep.clear).toHaveBeenCalledTimes(1);
    // The server is not known (offline), or still has older content: the draft stays, silently.
    const off = deps({ server: 'offline' });
    expect(await decideDraft(d, { familyId: FAM, live, ...off })).toBe('hide');
    expect(off.clear).not.toHaveBeenCalled();
    const older = deps({ server: content({ title: 'שם ישן' }) });
    expect(await decideDraft(d, { familyId: FAM, live, ...older })).toBe('hide');
    expect(older.clear).not.toHaveBeenCalled();
  });

  it('an edit that differs from what is shown: offered, unless the server already has exactly it (a save that was confirmed late)', async () => {
    const live = content();
    const mine = content({ title: 'קוגל תפוחי אדמה, גרסת שבת' });
    const dep = deps({ server: content() });
    expect(await decideDraft(draftOf(mine), { familyId: FAM, live, ...dep })).toBe('offer');
    expect(dep.clear).not.toHaveBeenCalled();
    const late = deps({ server: mine });
    expect(await decideDraft(draftOf(mine), { familyId: FAM, live, ...late })).toBe('hide');
    expect(late.clear).toHaveBeenCalledTimes(1);
  });

  it('a new recipe whose save is on the server: cleared, no banner, no duplicate to make', async () => {
    const dep = deps({ server: content() });
    expect(await decideDraft(draftOf(content(), { baseVersion: 0, pendingId: SAVED_ID }), { familyId: FAM, live: null, ...dep })).toBe('hide');
    expect(dep.fetchServer).toHaveBeenCalledWith(SAVED_ID);
    expect(dep.clear).toHaveBeenCalledTimes(1);
  });

  it('a new recipe whose save the server has not confirmed but the device holds (in flight): hidden, kept', async () => {
    const dep = deps({ server: null, cached: true });
    expect(await decideDraft(draftOf(content(), { baseVersion: 0, pendingId: SAVED_ID }), { familyId: FAM, live: null, ...dep })).toBe('hide');
    expect(dep.clear).not.toHaveBeenCalled();
  });

  it('a new recipe whose save is nowhere (refused, or never started): offered as today, also offline', async () => {
    const d = draftOf(content(), { baseVersion: 0, pendingId: SAVED_ID });
    expect(await decideDraft(d, { familyId: FAM, live: null, ...deps({ server: null }) })).toBe('offer');
    expect(await decideDraft(d, { familyId: FAM, live: null, ...deps({ server: 'offline' }) })).toBe('offer');
  });

  it('a new recipe without a saved id: offered when it has content, hidden when it is empty', async () => {
    expect(await decideDraft(draftOf(content(), { baseVersion: 0 }), { familyId: FAM, live: null, ...deps() })).toBe('offer');
    expect(await decideDraft(draftOf(EMPTY_CONTENT, { baseVersion: 0 }), { familyId: FAM, live: null, ...deps() })).toBe('hide');
  });
});

// Fable final review M2: a save in flight keeps its draft under a key of its own (`new.<pendingId>`).
// A new-recipe editor looks at those: the confirmed ones are removed, the ones in flight stay hidden, and the
// one that is nowhere (refused) is offered, never mixed up with what is typed in the editor's own key.
describe('pickPendingOffer', () => {
  const A = 'rPendingA00000000001';
  const B = 'rPendingB00000000002';
  const slotOf = (id: string) => `new.${id}`;
  const reads = (over: { onServer?: string[]; cached?: string[] } = {}) => ({
    fetchServer: vi.fn(async (id: string): Promise<RecipeContent | null> => ((over.onServer ?? []).includes(id) ? content() : null)),
    inLocalCache: vi.fn(async (id: string) => (over.cached ?? []).includes(id)),
    clear: vi.fn(),
  });
  const pend = (id: string, savedAt: number) => ({ slot: slotOf(id), draft: draftOf(content({ title: `קוגל ${id}` }), { baseVersion: 0, pendingId: id, savedAt }) });

  it('offers a draft whose save is nowhere; hides one in flight; removes one the server has', async () => {
    const r = reads({ onServer: [A], cached: [B] });
    const picked = await pickPendingOffer([pend(A, 1), pend(B, 2)], r);
    expect(picked).toBeNull();
    expect(r.clear).toHaveBeenCalledTimes(1);
    expect(r.clear).toHaveBeenCalledWith(slotOf(A), expect.objectContaining({ pendingId: A }));
    const refused = reads();
    expect((await pickPendingOffer([pend(A, 1)], refused))?.slot).toBe(slotOf(A));
    expect(refused.clear).not.toHaveBeenCalled();
  });

  it('with several refused ones, the most recent is offered first', async () => {
    const picked = await pickPendingOffer([pend(A, 1), pend(B, 2)], reads());
    expect(picked?.slot).toBe(slotOf(B));
  });

  it('offline (the server answer fails) with nothing in the cache: offered, not lost', async () => {
    const r = reads();
    r.fetchServer.mockRejectedValue(Object.assign(new Error('offline'), { code: 'unavailable' }));
    expect((await pickPendingOffer([pend(A, 1)], r))?.slot).toBe(slotOf(A));
  });

  it('nothing pending: null', async () => {
    expect(await pickPendingOffer([], reads())).toBeNull();
  });
});

describe('pickPendingOffer, drafts without a save id (F2)', () => {
  const slot = 'new.rPendingA00000000001';
  const reads = () => ({ fetchServer: vi.fn(async () => null), inLocalCache: vi.fn(async () => false), clear: vi.fn() });
  it('offers one with content, as a new recipe\'s draft; hides an empty one', async () => {
    const withContent = { slot, draft: draftOf(content(), { baseVersion: 0 }) };
    expect((await pickPendingOffer([withContent], reads()))?.slot).toBe(slot);
    const empty = { slot, draft: draftOf(EMPTY_CONTENT, { baseVersion: 0 }) };
    expect(await pickPendingOffer([empty], reads())).toBeNull();
  });
});
