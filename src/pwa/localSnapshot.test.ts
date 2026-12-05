import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCachedOptions,
  clearLocalSnapshots,
  flushCachedRecipes,
  readCachedComments,
  readCachedFamilies,
  readCachedFavorites,
  readCachedMadeIt,
  readCachedMemberships,
  readCachedOptions,
  readCachedProfile,
  readCachedRecipes,
  writeCachedComments,
  writeCachedFamily,
  writeCachedFavorites,
  writeCachedMadeIt,
  writeCachedMemberships,
  writeCachedOptions,
  writeCachedProfile,
  writeCachedRecipes,
} from './localSnapshot';
import { parseRecipe } from '../model/recipe';

describe('localSnapshot cache', () => {
  beforeEach(() => {
    clearLocalSnapshots();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores and reads user profile, memberships, and families', () => {
    writeCachedProfile('u1', { theme: 'dark', textScale: 100, lastFamilyId: 'f1', legalVersion: '2026-11' });
    expect(readCachedProfile('u1')).toEqual({ theme: 'dark', textScale: 100, lastFamilyId: 'f1', legalVersion: '2026-11' });

    writeCachedMemberships('u1', [
      { uid: 'u1', familyId: 'f1', role: 'owner', displayName: 'אמא', email: 'ima@example.com' },
    ]);
    expect(readCachedMemberships('u1')).toHaveLength(1);
    expect(readCachedMemberships('u1')?.[0]?.familyId).toBe('f1');

    writeCachedFamily({ id: 'f1', name: 'משפחת כהן', ownerUid: 'u1', kitniyotOnPassover: true });
    expect(readCachedFamilies(['f1'])).toEqual([
      { id: 'f1', name: 'משפחת כהן', ownerUid: 'u1', kitniyotOnPassover: true },
    ]);
    expect(readCachedFamilies(['f1', 'missing'])).toBeNull();
  });

  it('stores, reads, and clears option lists', () => {
    const dummy = {
      unit: [{ id: 'g', label: 'גרם', normLabel: 'גרם', order: 10, systemKey: 'g', archived: false }],
      course: [],
      mainIngredient: [],
      cuisine: [],
      diet: [],
      occasion: [],
      equipment: [],
      aisle: [],
      meal: [],
    };
    writeCachedOptions('f1', dummy);
    expect(readCachedOptions('f1')).toEqual(dummy);
    // 1113b: a snapshot from before the "meal" list is ignored, so the lists are read (and seeded) again.
    const older: Partial<typeof dummy> = { ...dummy };
    delete older.meal;
    writeCachedOptions('f1', older as typeof dummy);
    expect(readCachedOptions('f1')).toBeNull();
    clearCachedOptions('f1');
    expect(readCachedOptions('f1')).toBeNull();
  });

  it('revives Date fields when reading cached recipes, madeIt, and comments', () => {
    const now = new Date('2026-11-08T20:00:00.000Z');
    const recipe = {
      ...parseRecipe('r1', { title: 'מרק עדשים', fromPerson: 'סבתא', servings: 4, prepMinutes: 15, cookMinutes: 40, kashrut: 'parve' }),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    writeCachedRecipes('f1', [recipe]);
    const loaded = readCachedRecipes('f1');
    expect(loaded).toHaveLength(1);
    expect(loaded?.[0]?.updatedAt).toBeInstanceOf(Date);
    expect(loaded?.[0]?.updatedAt?.toISOString()).toBe(now.toISOString());
    expect(loaded?.[0]?.deletedAt).toBeNull();

    writeCachedFavorites('f1', 'u1', ['r1']);
    expect(readCachedFavorites('f1', 'u1')).toEqual(['r1']);

    writeCachedMadeIt('f1', 'r1', [
      { id: 'm1', uid: 'u1', displayName: 'אמא', date: '2026-11-08', note: 'יצא מעולה', imageId: null, createdAt: now },
    ]);
    const made = readCachedMadeIt('f1', 'r1');
    expect(made?.[0]?.createdAt).toBeInstanceOf(Date);

    writeCachedComments('f1', 'r1', [
      { id: 'c1', uid: 'u1', displayName: 'אמא', text: 'טעים מאוד', createdAt: now, editedAt: null },
    ]);
    const comments = readCachedComments('f1', 'r1');
    expect(comments?.[0]?.createdAt).toBeInstanceOf(Date);
    expect(comments?.[0]?.editedAt).toBeNull();
  });

  it('clearLocalSnapshots removes only snapshot keys and preserves user preferences', () => {
    localStorage.setItem('cookbook.theme', 'dark');
    writeCachedProfile('u1', { theme: 'dark' });
    writeCachedFavorites('f1', 'u1', ['r1']);

    clearLocalSnapshots();

    expect(readCachedProfile('u1')).toBeNull();
    expect(readCachedFavorites('f1', 'u1')).toBeNull();
    expect(localStorage.getItem('cookbook.theme')).toBe('dark');
  });

  it('serves rapid recipe writes immediately from memory, debounces localStorage writes, flushes, and cleans up on clearLocalSnapshots', () => {
    vi.useFakeTimers();
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const r1 = parseRecipe('r1', { title: 'מרק עדשים' });
    const r2 = parseRecipe('r2', { title: 'קציצות ירק' });
    const r3 = parseRecipe('r3', { title: 'עוגת תפוזים' });

    // First write persists to localStorage immediately
    writeCachedRecipes('f1', [r1]);
    expect(readCachedRecipes('f1')?.map((r) => r.id)).toEqual(['r1']);
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    // Rapid subsequent writes update in-memory cache immediately without hitting localStorage yet
    writeCachedRecipes('f1', [r1, r2]);
    writeCachedRecipes('f1', [r1, r2, r3]);
    expect(readCachedRecipes('f1')?.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    // Advancing past the 300ms debounce writes the latest batch once
    vi.advanceTimersByTime(300);
    expect(setItemSpy).toHaveBeenCalledTimes(2);
    const stored = JSON.parse(localStorage.getItem('cookbook.snap.v1:recipes:f1') ?? '[]') as Array<{ id: string }>;
    expect(stored.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);

    // flushCachedRecipes writes pending debounced updates immediately
    writeCachedRecipes('f1', [r3]);
    expect(setItemSpy).toHaveBeenCalledTimes(2);
    flushCachedRecipes();
    expect(setItemSpy).toHaveBeenCalledTimes(3);
    const flushed = JSON.parse(localStorage.getItem('cookbook.snap.v1:recipes:f1') ?? '[]') as Array<{ id: string }>;
    expect(flushed.map((r) => r.id)).toEqual(['r3']);

    // clearLocalSnapshots clears memory and cancels pending debounced writes
    writeCachedRecipes('f1', [r1, r2]);
    clearLocalSnapshots();
    vi.advanceTimersByTime(500);
    expect(readCachedRecipes('f1')).toBeNull();
    expect(localStorage.getItem('cookbook.snap.v1:recipes:f1')).toBeNull();

    setItemSpy.mockRestore();
  });
});

