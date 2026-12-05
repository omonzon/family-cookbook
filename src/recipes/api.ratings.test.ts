import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, type RecipeContent } from '../model/recipe';
import type { RecipeProfile } from '../model/profile';

// Ratings are written apart from the rest (the rules' budget): a create never carries the profile or the
// nutrition extras; they follow at once as a ratings-only update. Firestore's writes are faked here.

const setDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());
const updateDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: () => Promise.resolve('') }));
vi.mock('../images/upload', () => ({ destroyImage: () => Promise.resolve() }));
vi.mock('../community/api', () => ({ entriesOf: () => Promise.resolve({ madeIt: [], comments: [] }) }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    doc: () => ({ id: 'rShakshuka00000000001', path: 'families/f/recipes/rShakshuka00000000001' }),
    collection: () => ({ path: 'families/f/recipes' }),
    setDoc: (ref: unknown, d: Record<string, unknown>) => setDoc(ref, d),
    updateDoc: (ref: unknown, d: Record<string, unknown>) => updateDoc(ref, d),
  };
});

const { saveRecipeRatings, saveRecipeWithRatings, startCreateRecipe } = await import('./api');
const { parseRecipe } = await import('../model/recipe');

const FAMILY = 'fAvraham000000000001';
const user = { uid: 'uSavta0000000000000000000001' } as User;
const profile: RecipeProfile = {
  difficulty: 1,
  kidsCanHelp: false,
  waitMin: 0,
  spice: 2,
  freezable: false,
  allergens: ['eggs'],
  equipment: [],
  clarity: { score: 4, fixes: ['לא צוין כמה שמן.'] },
  manual: [],
  basis: 'k3x9q2m7a1',
};
const nutrition8 = { calories: 900, proteinG: 50, carbsG: 40, fatG: 55, ingredientsFingerprint: 'ביצים:-:6', source: 'ai' as const };
const content: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'שקשוקה חריפה של דודה מזל',
  servings: 4,
  ingredientGroups: [{ id: 'gShk8Lp2Qx7Z', title: '', items: [{ id: 'iShk8Lp2Qx7Z', qty: 6, unitId: null, name: 'ביצים', note: '' }] }],
  steps: [{ id: 'sShk8Lp2Qx7Z', text: 'שוברים את הביצים לתוך הרוטב.', timerSec: null, imageId: null }],
};

beforeEach(() => {
  setDoc.mockClear();
  updateDoc.mockClear();
});

describe('startCreateRecipe with ratings', () => {
  it('a recipe without ratings is one write, as before', async () => {
    await startCreateRecipe(user, FAMILY, { ...content, nutrition: nutrition8 }).done;
    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).not.toHaveBeenCalled();
  });
  it('the create carries neither profile nor extras; a ratings-only write (version 2) follows at once', async () => {
    const created = startCreateRecipe(user, FAMILY, { ...content, nutrition: { ...nutrition8, sugarG: 20, sodiumMg: 1800 }, profile });
    // Both writes are queued synchronously: the local cache shows the recipe with its ratings straight away.
    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).toHaveBeenCalledTimes(1);
    await created.done;
    const create = setDoc.mock.calls[0]?.[1] ?? {};
    expect('profile' in create).toBe(false);
    expect(create.nutrition).toEqual(nutrition8);
    expect(create.version).toBe(1);
    const follow = updateDoc.mock.calls[0]?.[1] ?? {};
    expect(Object.keys(follow).sort()).toEqual(['nutrition', 'profile', 'updatedAt', 'updatedBy', 'version']);
    expect(follow).toMatchObject({ profile, nutrition: { ...nutrition8, sugarG: 20, sodiumMg: 1800 }, version: 2, updatedBy: user.uid });
  });
  it('a refused ratings write never fails the create (the recipe is saved, only without its ratings)', async () => {
    updateDoc.mockImplementationOnce(() => Promise.reject(new Error('permission-denied')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(startCreateRecipe(user, FAMILY, { ...content, profile }).done).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('a refused create still fails', async () => {
    setDoc.mockImplementationOnce(() => Promise.reject(new Error('permission-denied')));
    await expect(startCreateRecipe(user, FAMILY, { ...content, profile }).done).rejects.toThrow('permission-denied');
  });
});

describe('saveRecipeRatings', () => {
  it('writes only the ratings, one version up, by me', async () => {
    const stored = parseRecipe('rShakshuka00000000001', {
      ...content,
      source: MANUAL_SOURCE,
      createdBy: user.uid,
      createdAt: new Timestamp(1_794_566_142, 0),
      version: 3,
      schemaVersion: 2,
      deletedAt: null,
      deletedBy: null,
    });
    await saveRecipeRatings(user, FAMILY, stored, { profile: { ...profile, spice: 0, manual: ['spice'] } }, stored.version);
    expect(setDoc).not.toHaveBeenCalled();
    const w = updateDoc.mock.calls[0]?.[1] ?? {};
    expect(Object.keys(w).sort()).toEqual(['profile', 'updatedAt', 'updatedBy', 'version']);
    expect(w).toMatchObject({ version: 4, updatedBy: user.uid, profile: { spice: 0, manual: ['spice'] } });
  });
});

describe('saveRecipeWithRatings (the editor saving a saved recipe)', () => {
  const stored = () =>
    parseRecipe('rShakshuka00000000001', {
      ...content,
      profile,
      source: MANUAL_SOURCE,
      createdBy: user.uid,
      createdAt: new Timestamp(1_794_566_142, 0),
      version: 3,
      schemaVersion: 2,
      deletedAt: null,
      deletedBy: null,
    });

  it('a changed profile never rides in the full save: it follows as a ratings-only write, version + 2', async () => {
    const existing = stored();
    const edited = { ...profile, difficulty: 3 as const, manual: ['difficulty' as const] };
    await saveRecipeWithRatings(user, FAMILY, existing, { ...content, title: 'שקשוקה חריפה מאוד', profile: edited }, existing.version);
    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).toHaveBeenCalledTimes(1);
    const full = setDoc.mock.calls[0]?.[1] ?? {};
    expect(full.title).toBe('שקשוקה חריפה מאוד');
    expect(full.profile).toEqual(profile);
    expect(full.version).toBe(4);
    const follow = updateDoc.mock.calls[0]?.[1] ?? {};
    expect(Object.keys(follow).sort()).toEqual(['profile', 'updatedAt', 'updatedBy', 'version']);
    expect(follow).toMatchObject({ version: 5, profile: { difficulty: 3, manual: ['difficulty'] } });
  });

  it('an unchanged profile is one full write, as before', async () => {
    const existing = stored();
    await saveRecipeWithRatings(user, FAMILY, existing, { ...content, profile: { ...profile } }, existing.version);
    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).not.toHaveBeenCalled();
    expect(setDoc.mock.calls[0]?.[1]?.version).toBe(4);
  });

  it('a refused ratings write fails the save, so the person is told (the draft stays)', async () => {
    updateDoc.mockImplementationOnce(() => Promise.reject(new Error('permission-denied')));
    const existing = stored();
    await expect(saveRecipeWithRatings(user, FAMILY, existing, { ...content, profile: { ...profile, spice: 0, manual: ['spice'] } }, existing.version)).rejects.toThrow('permission-denied');
  });
});
