import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT } from '../model/recipe';
import { EDITOR_DRAFT_PREFIX, clearEditorDrafts, pruneEditorDrafts } from './editorDraftKey';
import { DRAFT_MAX_AGE_MS, clearDraft, clearDraftIf, contentFingerprint, draftKey, formFingerprint, listPendingDrafts, loadDraft, pendingDraftSlot, saveDraft } from './editorDraft';
import { fromForm, toForm, type RecipeForm } from './editorForm';

// Generated ids, as the app makes them (never short literals).
const ALICE = 'uAliceQ7mZ2x9LpR3tWv1';
const BOB = 'uBobK4nY8c5HdF6sGj0M';
const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const OTHER_FAM = 'fZ3pL8wQ1xK6mR9tYv2B';
const RECIPE = 'rKugelUXE2E000000001';
const NOW = Date.UTC(2026, 10, 14, 9, 30);

function realistic(): RecipeForm {
  const f = toForm({
    ...EMPTY_CONTENT,
    title: 'קוגל תפוחי אדמה של סבתא רחל — Potato Kugel',
    story: 'בכל שישי בבוקר. '.repeat(40),
    kashrut: 'parve',
    servings: 10,
    ingredientGroups: [
      { id: 'gKugel1Aa2Bb', title: 'לקוגל', items: [{ id: 'iPota1Cc3Dd4', qty: 1.5, unitId: 'uKgx5Mc3Sd8VjK', name: 'תפוחי אדמה', note: 'מגורדים דק' }] },
    ],
    steps: [{ id: 'sSte1Ee5Ff6G', text: 'מערבבים ואופים 75 דקות.', timerSec: 4500, imageId: null }],
  });
  // What was typed but not yet a number: the form keeps text.
  f.groups[0]?.items.push({ id: 'iHalf9Gg7Hh8', qtyText: '1 1/', unitId: null, name: '', note: '' });
  return f;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('editorDraft', () => {
  it('round-trips a form, with its time and the version it was started from', () => {
    const form = realistic();
    saveDraft(ALICE, FAM, RECIPE, form, 4, NOW);
    expect(loadDraft(ALICE, FAM, RECIPE, NOW + 60_000)).toEqual({ form, savedAt: NOW, baseVersion: 4 });
  });

  it('keeps the key per person, family and recipe (a new recipe has its own)', () => {
    expect(draftKey(ALICE, FAM, RECIPE)).toBe(`cookbook.editorDraft.${ALICE}.${FAM}.${RECIPE}`);
    expect(draftKey(ALICE, FAM, null)).toBe(`cookbook.editorDraft.${ALICE}.${FAM}.new`);
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW);
    expect(loadDraft(ALICE, FAM, null, NOW)).not.toBeNull();
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)).toBeNull();
  });

  it('never offers one person\'s draft to another person, another family or another recipe', () => {
    saveDraft(ALICE, FAM, RECIPE, realistic(), 2, NOW);
    expect(loadDraft(BOB, FAM, RECIPE, NOW)).toBeNull();
    expect(loadDraft(ALICE, OTHER_FAM, RECIPE, NOW)).toBeNull();
    expect(loadDraft(ALICE, FAM, 'rOther0000000000000001', NOW)).toBeNull();
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)).not.toBeNull();
  });

  it('survives empty values and a very long one', () => {
    const empty = toForm(EMPTY_CONTENT);
    saveDraft(ALICE, FAM, null, empty, 0, NOW);
    expect(loadDraft(ALICE, FAM, null, NOW)?.form).toEqual(empty);
    const long = { ...realistic(), story: 'א'.repeat(5000) };
    saveDraft(ALICE, FAM, RECIPE, long, 1, NOW);
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)?.form.story).toHaveLength(5000);
  });

  it('discards (and removes) invalid JSON, a wrong shape and a draft with a different schema', () => {
    const key = draftKey(ALICE, FAM, RECIPE);
    for (const raw of [
      '{not json',
      'null',
      '[]',
      '"text"',
      JSON.stringify({ form: { title: 42 }, savedAt: NOW, baseVersion: 1 }),
      JSON.stringify({ form: realistic(), savedAt: 'yesterday', baseVersion: 1 }),
      JSON.stringify({ form: realistic(), savedAt: NOW }),
      JSON.stringify({ form: { ...realistic(), groups: 'x' }, savedAt: NOW, baseVersion: 1 }),
      JSON.stringify({ form: { ...realistic(), kashrut: 'vegan-ish' }, savedAt: NOW, baseVersion: 1 }),
    ]) {
      localStorage.setItem(key, raw);
      expect(loadDraft(ALICE, FAM, RECIPE, NOW), raw.slice(0, 40)).toBeNull();
      expect(localStorage.getItem(key), `${raw.slice(0, 40)} is removed`).toBeNull();
    }
  });

  it('discards a stored value that is far larger than any recipe', () => {
    const key = draftKey(ALICE, FAM, RECIPE);
    localStorage.setItem(key, JSON.stringify({ form: { ...realistic(), story: 'א'.repeat(900_000) }, savedAt: NOW, baseVersion: 1 }));
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('discards a draft older than 14 days, keeps one just under', () => {
    saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW);
    expect(loadDraft(ALICE, FAM, RECIPE, NOW + DRAFT_MAX_AGE_MS - 1)).not.toBeNull();
    expect(loadDraft(ALICE, FAM, RECIPE, NOW + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(draftKey(ALICE, FAM, RECIPE))).toBeNull();
    expect(DRAFT_MAX_AGE_MS).toBe(14 * 24 * 60 * 60 * 1000);
  });

  it('a clock far in the future is not a draft either', () => {
    saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW + 10 * 24 * 3600_000);
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)).toBeNull();
  });

  it('swallows a full disk or blocked storage on save, and reads nothing when it can\'t read', () => {
    const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    expect(() => saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW)).not.toThrow();
    quota.mockRestore();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)).toBeNull();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => clearDraft(ALICE, FAM, RECIPE)).not.toThrow();
    expect(() => clearEditorDrafts()).not.toThrow();
  });

  it('clearDraft removes only that draft', () => {
    saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW);
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW);
    clearDraft(ALICE, FAM, RECIPE);
    expect(loadDraft(ALICE, FAM, RECIPE, NOW)).toBeNull();
    expect(loadDraft(ALICE, FAM, null, NOW)).not.toBeNull();
  });
});

describe('clearEditorDrafts (sign-out, account deletion)', () => {
  it('removes every editor draft on the device, of every person, family and recipe, and nothing else', () => {
    saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW);
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW);
    saveDraft(BOB, OTHER_FAM, RECIPE, realistic(), 3, NOW);
    localStorage.setItem('cookbook.theme', 'dark');
    localStorage.setItem('cookbook.editorDraftish', 'not a draft key');
    clearEditorDrafts();
    expect(Object.keys(localStorage).filter((k) => k.startsWith(EDITOR_DRAFT_PREFIX))).toEqual([]);
    expect(localStorage.getItem('cookbook.theme')).toBe('dark');
    expect(localStorage.getItem('cookbook.editorDraftish')).toBe('not a draft key');
  });
});

describe('formFingerprint', () => {
  it('ignores the generated ids: two fresh empty forms are the same form', () => {
    expect(formFingerprint(toForm(EMPTY_CONTENT))).toBe(formFingerprint(toForm(EMPTY_CONTENT)));
  });
  it('sees every kind of edit', () => {
    const base = realistic();
    const fp = formFingerprint(base);
    const edits: RecipeForm[] = [
      { ...base, title: `${base.title}!` },
      { ...base, servings: '12' },
      { ...base, dietIds: ['oVegan1aaaaa'] },
      { ...base, groups: base.groups.map((g) => ({ ...g, title: 'אחר' })) },
      { ...base, groups: base.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, qtyText: '9' })) })) },
      { ...base, steps: base.steps.map((s) => ({ ...s, timerMin: '5' })) },
      { ...base, coverImageId: `families/${FAM}/cover_x9Kq2LmZ` },
    ];
    for (const e of edits) expect(formFingerprint(e)).not.toBe(fp);
  });
});

describe('saveDraft result and clearDraftIf (Fable review F1, F9c)', () => {
  it('says whether the draft reached the device', () => {
    expect(saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW)).toBe(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    expect(saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW)).toBe(false);
  });

  it('clears the draft only when it is still the one that was saved: save A (ack pending), save B, A\'s ack must not clear B', () => {
    const a = { ...realistic(), title: 'מתכון א, מחכה לאישור' };
    const b = { ...realistic(), title: 'מתכון ב, נכתב אחריו' };
    const T_A = NOW;
    const T_B = NOW + 90_000;
    saveDraft(ALICE, FAM, null, a, 0, T_A, 'rPendingA0000000000001');
    saveDraft(ALICE, FAM, null, b, 0, T_B, 'rPendingB0000000000002'); // the same key: every new recipe's draft is ".new"
    clearDraftIf(ALICE, FAM, null, T_A); // the server confirms A
    expect(loadDraft(ALICE, FAM, null, T_B + 1000)?.form.title).toBe('מתכון ב, נכתב אחריו');
    clearDraftIf(ALICE, FAM, null, T_B); // and later B
    expect(loadDraft(ALICE, FAM, null, T_B + 1000)).toBeNull();
  });

  it('clearDraftIf on nothing, on garbage, or with blocked storage does nothing and does not throw', () => {
    expect(() => clearDraftIf(ALICE, FAM, null, NOW)).not.toThrow();
    localStorage.setItem(draftKey(ALICE, FAM, null), '{not json');
    expect(() => clearDraftIf(ALICE, FAM, null, NOW)).not.toThrow();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => clearDraftIf(ALICE, FAM, null, NOW)).not.toThrow();
  });

  it('keeps the id a new recipe was saved under (pendingId), and drops a draft whose id is not an id', () => {
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW, 'rPendingA0000000000001');
    expect(loadDraft(ALICE, FAM, null, NOW)?.pendingId).toBe('rPendingA0000000000001');
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW);
    expect(loadDraft(ALICE, FAM, null, NOW)?.pendingId).toBeUndefined();
    localStorage.setItem(draftKey(ALICE, FAM, null), JSON.stringify({ form: realistic(), savedAt: NOW, baseVersion: 0, pendingId: '../other/doc' }));
    expect(loadDraft(ALICE, FAM, null, NOW)).toBeNull();
  });
});

describe('contentFingerprint (Fable review F2)', () => {
  const content = (f: RecipeForm) => fromForm(f).content;

  it('is the same for a form with a blank trailing row or blank step, and for fresh ids', () => {
    const base = realistic(); // ends with a half-typed row "1 1/" with no name: not content
    const withBlank = { ...base, groups: base.groups.map((g) => ({ ...g, items: [...g.items, { id: 'iBlank1Aa2Bb3', qtyText: '', unitId: null, name: '', note: '' }] })) };
    expect(contentFingerprint(content(withBlank))).toBe(contentFingerprint(content(base)));
    expect(contentFingerprint(content(toForm(EMPTY_CONTENT)))).toBe(contentFingerprint(content(toForm(EMPTY_CONTENT))));
    const reId = { ...base, groups: base.groups.map((g) => ({ ...g, id: 'gOther1Xx2Yy3', items: g.items.map((i, n) => ({ ...i, id: `iNew${n}Aa1Bb2Cc3D` })) })) };
    expect(contentFingerprint(content(reId))).toBe(contentFingerprint(content(base)));
  });

  it('sees a real change: title, a quantity, a unit, the order of steps, a photo', () => {
    const base = realistic();
    const fp = contentFingerprint(content(base));
    const first = base.groups[0]?.items[0];
    const edits: RecipeForm[] = [
      { ...base, title: `${base.title}!` },
      { ...base, groups: base.groups.map((g) => ({ ...g, items: g.items.map((i) => (i.id === first?.id ? { ...i, qtyText: '2' } : i)) })) },
      { ...base, groups: base.groups.map((g) => ({ ...g, items: g.items.map((i) => (i.id === first?.id ? { ...i, unitId: 'uOtherUnit1Aa2B' } : i)) })) },
      { ...base, steps: [...base.steps, { id: 'sSecond1Aa2Bb', text: 'מגישים חם', timerMin: '', imageId: null }] },
      { ...base, coverImageId: `families/${FAM}/cover_x9Kq2LmZ` },
    ];
    for (const e of edits) expect(contentFingerprint(content(e))).not.toBe(fp);
  });
});

describe('pruneEditorDrafts (Fable review F4)', () => {
  const key = (n: number) => `${EDITOR_DRAFT_PREFIX}${ALICE}.${FAM}.rOld${n}0000000000000`;
  it('removes drafts that are missing a time, invalid, not JSON, or older than 14 days; keeps the rest and every other key', () => {
    localStorage.setItem(key(1), JSON.stringify({ form: {}, savedAt: NOW - 15 * 24 * 3600_000, baseVersion: 1 })); // old
    localStorage.setItem(key(2), JSON.stringify({ form: {}, baseVersion: 1 })); // no time
    localStorage.setItem(key(3), JSON.stringify({ form: {}, savedAt: 'yesterday' })); // bad time
    localStorage.setItem(key(4), '{not json');
    localStorage.setItem(key(5), 'null');
    localStorage.setItem(key(6), JSON.stringify({ form: {}, savedAt: NOW - 2 * 24 * 3600_000, baseVersion: 1 })); // fresh
    localStorage.setItem('cookbook.theme', 'dark');
    pruneEditorDrafts(NOW);
    expect(Object.keys(localStorage).filter((k) => k.startsWith(EDITOR_DRAFT_PREFIX))).toEqual([key(6)]);
    expect(localStorage.getItem('cookbook.theme')).toBe('dark');
  });
  it('blocked storage is fine', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    localStorage.setItem(key(1), '{not json');
    expect(() => pruneEditorDrafts(NOW)).not.toThrow();
  });
});

// Fable final review M2: a recipe being saved keeps its draft under `new.<pendingId>`, so a second new recipe
// (key `new`) can neither overwrite it nor be offered in its place.
describe('pending drafts (key new.<pendingId>)', () => {
  const A = 'rPendingA00000000001';
  const B = 'rPendingB00000000002';

  it('has a key of its own, distinct from the new-recipe key and from other pending saves', () => {
    expect(pendingDraftSlot(A)).toBe(`new.${A}`);
    expect(draftKey(ALICE, FAM, pendingDraftSlot(A))).toBe(`${EDITOR_DRAFT_PREFIX}${ALICE}.${FAM}.new.${A}`);
    expect(draftKey(ALICE, FAM, pendingDraftSlot(A))).not.toBe(draftKey(ALICE, FAM, null));
    expect(draftKey(ALICE, FAM, pendingDraftSlot(A))).not.toBe(draftKey(ALICE, FAM, pendingDraftSlot(B)));
  });

  it('saving the new-recipe draft never touches a pending one, and each loads on its own', () => {
    const a = realistic();
    const b = { ...realistic(), title: 'עוגת שוקולד של דודה שרה' };
    saveDraft(ALICE, FAM, pendingDraftSlot(A), a, 0, NOW, A);
    saveDraft(ALICE, FAM, null, b, 0, NOW + 1000);
    expect(loadDraft(ALICE, FAM, pendingDraftSlot(A), NOW + 1000)?.form.title).toBe(a.title);
    expect(loadDraft(ALICE, FAM, pendingDraftSlot(A), NOW + 1000)?.pendingId).toBe(A);
    expect(loadDraft(ALICE, FAM, null, NOW + 1000)?.form.title).toBe(b.title);
    clearDraftIf(ALICE, FAM, null, NOW + 1000);
    expect(loadDraft(ALICE, FAM, pendingDraftSlot(A), NOW + 1000)).not.toBeNull();
    clearDraftIf(ALICE, FAM, pendingDraftSlot(A), NOW);
    expect(loadDraft(ALICE, FAM, pendingDraftSlot(A), NOW + 1000)).toBeNull();
  });

  it('listPendingDrafts finds only this person\'s and this family\'s pending drafts, valid ones, newest data intact', () => {
    saveDraft(ALICE, FAM, pendingDraftSlot(A), realistic(), 0, NOW, A);
    saveDraft(ALICE, FAM, pendingDraftSlot(B), realistic(), 0, NOW + 5, B);
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW); // the new-recipe key is not a pending one
    saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW); // nor an existing recipe's
    saveDraft(ALICE, OTHER_FAM, pendingDraftSlot(A), realistic(), 0, NOW, A);
    saveDraft(BOB, FAM, pendingDraftSlot(A), realistic(), 0, NOW, A);
    localStorage.setItem(draftKey(ALICE, FAM, 'new.rJunk0000000000000001'), '{not json');
    const found = listPendingDrafts(ALICE, FAM, NOW + 10);
    expect(found.map((p) => p.slot).sort()).toEqual([pendingDraftSlot(A), pendingDraftSlot(B)].sort());
    expect(found.every((p) => p.draft.pendingId !== undefined)).toBe(true);
  });

  it('is removed by clearEditorDrafts (sign-out, account deletion) and by the 14-day housekeeping', () => {
    saveDraft(ALICE, FAM, pendingDraftSlot(A), realistic(), 0, NOW, A);
    saveDraft(ALICE, FAM, pendingDraftSlot(B), realistic(), 0, NOW - 15 * 24 * 3600_000, B);
    pruneEditorDrafts(NOW);
    expect(Object.keys(localStorage).filter((k) => k.startsWith(EDITOR_DRAFT_PREFIX))).toEqual([draftKey(ALICE, FAM, pendingDraftSlot(A))]);
    clearEditorDrafts();
    expect(Object.keys(localStorage).filter((k) => k.startsWith(EDITOR_DRAFT_PREFIX))).toEqual([]);
  });
});

// Fable fix-release review F2: a draft typed in a `?d=` editor after "מחיקת הטיוטה" stays under `new.<id>` and is
// saved without a pendingId: it must still be found (and not stranded).
describe('pending-slot drafts without a pendingId (F2)', () => {
  const A = 'rPendingA00000000001';
  it('listPendingDrafts finds a draft in a new.<id> key whether or not it carries a save id', () => {
    saveDraft(ALICE, FAM, pendingDraftSlot(A), realistic(), 0, NOW); // autosaved after "discard": no pendingId
    const found = listPendingDrafts(ALICE, FAM, NOW + 10);
    expect(found.map((p) => p.slot)).toEqual([pendingDraftSlot(A)]);
    expect(found[0]?.draft.pendingId).toBeUndefined();
  });
  it('still skips the shared new-recipe key, an existing recipe\'s, and invalid values', () => {
    saveDraft(ALICE, FAM, null, realistic(), 0, NOW);
    saveDraft(ALICE, FAM, RECIPE, realistic(), 1, NOW);
    localStorage.setItem(draftKey(ALICE, FAM, 'new.rJunk0000000000000001'), '{not json');
    expect(listPendingDrafts(ALICE, FAM, NOW + 10)).toEqual([]);
  });
});
