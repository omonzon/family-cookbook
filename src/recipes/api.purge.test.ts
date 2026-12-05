import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recipe } from '../model/recipe';

// Purging a recipe for good takes its family star ratings with it: in the same batch as the
// recipe (the rules let an editor remove others' ratings only together with the recipe), and any
// that don't fit a batch's 500 writes in a follow-up batch once the recipe is gone.

const FAMILY = 'fS7tArQ2mZ9xLp3Rt8Wv';
const RECIPE_ID = 'rSs3rSi0nMm7Lp5Zx1Vb';

const batches: string[][] = [];
const ref = (path: string) => ({ path });
const fake = vi.hoisted(() => ({
  madeIt: [] as { id: string; imageId: string | null }[],
  comments: [] as { id: string }[],
  ratings: [] as { path: string }[],
}));

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: () => Promise.resolve('') }));
vi.mock('../images/upload', () => ({ destroyImage: () => Promise.resolve() }));
vi.mock('../community/api', () => ({ entriesOf: () => Promise.resolve({ madeIt: fake.madeIt, comments: fake.comments }) }));
vi.mock('../stars/api', () => ({ ratingRefsOf: () => Promise.resolve(fake.ratings) }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    doc: (_db: unknown, ...segments: string[]) => ref(segments.join('/')),
    collection: (_db: unknown, ...segments: string[]) => ref(segments.join('/')),
    writeBatch: () => {
      const ops: string[] = [];
      return {
        delete: (r: { path: string }) => ops.push(r.path),
        commit: () => {
          batches.push(ops);
          return Promise.resolve();
        },
      };
    },
  };
});

const { purgeRecipe } = await import('./api');
const recipe = { id: RECIPE_ID, title: 'מרק עוף של שישי', coverImageId: null, steps: [], originalScanIds: [] } as unknown as Recipe;
const ratingAt = (uid: string) => ref(`families/${FAMILY}/recipes/${RECIPE_ID}/ratings/${uid}`);

beforeEach(() => {
  batches.length = 0;
  fake.madeIt = [];
  fake.comments = [];
  fake.ratings = [];
});

describe('purgeRecipe and star ratings', () => {
  it("deletes the recipe's ratings in the same batch as the recipe", async () => {
    fake.madeIt = [{ id: 'mQ2wE4rT6yU8iO0p', imageId: null }];
    fake.ratings = [ratingAt('uCarol7hNc4Ye2Ub'), ratingAt('uBob9kX93pWv1RdS')];
    await purgeRecipe(FAMILY, recipe);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.[0]).toBe(`families/${FAMILY}/recipes/${RECIPE_ID}`);
    expect(batches[0]).toContain(`families/${FAMILY}/recipes/${RECIPE_ID}/ratings/uCarol7hNc4Ye2Ub`);
    expect(batches[0]).toContain(`families/${FAMILY}/recipes/${RECIPE_ID}/ratings/uBob9kX93pWv1RdS`);
    expect(batches[0]).toContain(`families/${FAMILY}/recipes/${RECIPE_ID}/madeIt/mQ2wE4rT6yU8iO0p`);
  });

  it('ratings that do not fit the first batch follow in their own, none lost', async () => {
    fake.madeIt = Array.from({ length: 240 }, (_, i) => ({ id: `m${String(i).padStart(15, '0')}`, imageId: null }));
    fake.comments = Array.from({ length: 240 }, (_, i) => ({ id: `c${String(i).padStart(15, '0')}` }));
    fake.ratings = Array.from({ length: 30 }, (_, i) => ratingAt(`u${String(i).padStart(15, '0')}`));
    await purgeRecipe(FAMILY, recipe);
    expect(batches[0]).toHaveLength(500);
    expect(batches.flat().filter((p) => p.includes('/ratings/'))).toHaveLength(30);
    expect(batches.every((b) => b.length <= 500)).toBe(true);
  });
});
