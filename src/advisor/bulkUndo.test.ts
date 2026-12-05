import { describe, expect, it } from 'vitest';
import { EMPTY_PROFILE } from '../model/profile';
import { clearUndo, loadUndo, saveUndo } from './bulkUndo';
import type { UndoEntry } from './bulkRunner';
import { clearAllBulkUndo } from './bulkUndoKey';

// The undo copy of the last bulk update lives in this tab (sessionStorage), so "ביטול השינויים האחרונים" still
// works after a reload. What comes back is checked like any other stored data: only the whitelisted fields.

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const ENTRIES: UndoEntry[] = [
  { recipeId: 'rChamin7Kq2LmZ0aTq01', title: 'חמין של סבתא', appliedVersion: 5, content: { kashrut: null, courseIds: ['cSoups9kX93pWv1RdS2'] } },
  { recipeId: 'rCake7hNc4Ye2UbQ5603', title: 'עוגת שמרים', appliedVersion: 3, content: {}, profile: { before: { ...EMPTY_PROFILE, difficulty: 2, manual: ['difficulty'] } } },
  { recipeId: 'rSoup9kX93pWv1RdSz02', title: 'מרק עוף', appliedVersion: 2, content: { prepMin: null }, profile: { before: null } },
];

function memory(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe('bulk undo storage', () => {
  it('round-trips per family', () => {
    const s = memory();
    saveUndo(FAM, ENTRIES, s);
    expect(loadUndo(FAM, s)).toEqual(ENTRIES);
    expect(loadUndo('fOtherBook7Qx2Lm9Rt8', s)).toEqual([]);
    clearUndo(FAM, s);
    expect(loadUndo(FAM, s)).toEqual([]);
  });
  it('an empty list removes the copy', () => {
    const s = memory();
    saveUndo(FAM, ENTRIES, s);
    saveUndo(FAM, [], s);
    expect(s.length).toBe(0);
  });
  it('tampered or broken data: bad entries and fields outside the whitelist are dropped', () => {
    const s = memory();
    s.setItem(
      `cookbook.bulkUndo.${FAM}`,
      JSON.stringify({
        v: 1,
        entries: [
          ENTRIES[0],
          { ...ENTRIES[0], recipeId: '../x' },
          { ...ENTRIES[0], content: { title: 'נפרץ', story: 'x', kashrut: 'halal' } },
          { ...ENTRIES[0], appliedVersion: 'x' },
          { ...ENTRIES[1], profile: { before: 'x' } },
          null,
        ],
      }),
    );
    expect(loadUndo(FAM, s)).toEqual([ENTRIES[0]]);
    s.setItem(`cookbook.bulkUndo.${FAM}`, '{not json');
    expect(loadUndo(FAM, s)).toEqual([]);
  });
  it('sign-out removes the copy of every family, and nothing else', () => {
    const s = memory();
    saveUndo(FAM, ENTRIES, s);
    saveUndo('fOtherBook7Qx2Lm9Rt8', ENTRIES, s);
    s.setItem('cookbook.advisor.fA7kQ2mZ9xLp3Rt8Wv1N', '[]');
    clearAllBulkUndo(s);
    expect(loadUndo(FAM, s)).toEqual([]);
    expect(loadUndo('fOtherBook7Qx2Lm9Rt8', s)).toEqual([]);
    expect(s.length).toBe(1);
  });
  it('a storage that throws (private mode, full) never breaks the screen', () => {
    const broken = {
      ...memory(),
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as Storage;
    expect(() => saveUndo(FAM, ENTRIES, broken)).not.toThrow();
    expect(loadUndo(FAM, broken)).toEqual([]);
    expect(() => clearUndo(FAM, broken)).not.toThrow();
  });
});
