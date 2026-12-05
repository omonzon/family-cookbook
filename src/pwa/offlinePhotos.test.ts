import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageUrl } from '../images/cloudinary';
import { parseRecipe, type Recipe } from '../model/recipe';

function makeRecipe(id: string, overrides: Partial<Recipe> = {}): Recipe {
  return {
    ...parseRecipe(id, { title: `מתכון ${id}`, coverImageId: `families/f1/${id}` }),
    createdAt: null,
    updatedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

describe('offlinePhotos', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('requestPersistentStorage', () => {
    it('returns false when navigator.storage.persist is unavailable', async () => {
      vi.stubGlobal('navigator', {});
      const { requestPersistentStorage } = await import('./offlinePhotos');
      await expect(requestPersistentStorage()).resolves.toBe(false);
    });

    it('calls navigator.storage.persist at most once per session and returns its result', async () => {
      const persist = vi.fn(async function (this: unknown) {
        expect(this).toBe(storage);
        return true;
      });
      const storage = { persist };
      vi.stubGlobal('navigator', { storage });

      const { requestPersistentStorage } = await import('./offlinePhotos');
      await expect(requestPersistentStorage()).resolves.toBe(true);
      await expect(requestPersistentStorage()).resolves.toBe(true);
      expect(persist).toHaveBeenCalledTimes(1);
    });

    it('returns false without throwing when persist rejects', async () => {
      const persist = vi.fn().mockRejectedValue(new Error('denied'));
      vi.stubGlobal('navigator', { storage: { persist } });

      const { requestPersistentStorage } = await import('./offlinePhotos');
      await expect(requestPersistentStorage()).resolves.toBe(false);
    });
  });

  describe('prefetchFavoritePhotos', () => {
    it('does nothing when cloudName is null, favorites are empty, or offline', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response());
      vi.stubGlobal('fetch', fetchMock);
      vi.stubGlobal('navigator', { onLine: true });

      const { prefetchFavoritePhotos } = await import('./offlinePhotos');
      const recipes = [makeRecipe('r1')];

      prefetchFavoritePhotos(recipes, ['r1'], null);
      prefetchFavoritePhotos(recipes, [], 'demo-cookbook');
      vi.stubGlobal('navigator', { onLine: false });
      prefetchFavoritePhotos(recipes, ['r1'], 'demo-cookbook');

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('prefetches only non-deleted favorite recipes with valid coverImageId using CORS', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response());
      vi.stubGlobal('fetch', fetchMock);
      vi.stubGlobal('navigator', { onLine: true });

      const { prefetchFavoritePhotos } = await import('./offlinePhotos');
      const recipes = [
        makeRecipe('fav1'),
        makeRecipe('fav-deleted', { deletedAt: new Date() }),
        makeRecipe('fav-no-img', { coverImageId: null }),
        makeRecipe('fav-bad-img', { coverImageId: '../evil' }),
        makeRecipe('not-fav'),
      ];

      prefetchFavoritePhotos(recipes, ['fav1', 'fav-deleted', 'fav-no-img', 'fav-bad-img'], 'demo-cookbook');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        imageUrl('demo-cookbook', 'families/f1/fav1', { width: 640, aspect: [4, 3] }),
        { mode: 'cors', credentials: 'omit' },
      );

      // Calling again in the same session does not re-fetch already prefetched URLs.
      prefetchFavoritePhotos(recipes, ['fav1'], 'demo-cookbook');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('retries a failed prefetch on subsequent calls and caps at 20 recipes', async () => {
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValue(new Response());
      vi.stubGlobal('fetch', fetchMock);
      vi.stubGlobal('navigator', { onLine: true });

      const { prefetchFavoritePhotos } = await import('./offlinePhotos');
      const r1 = [makeRecipe('r1')];
      prefetchFavoritePhotos(r1, ['r1'], 'demo-cookbook');
      await new Promise((r) => setTimeout(r, 0));

      prefetchFavoritePhotos(r1, ['r1'], 'demo-cookbook');
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const many = Array.from({ length: 25 }, (_, i) => makeRecipe(`m${i + 1}`));
      fetchMock.mockClear();
      prefetchFavoritePhotos(
        many,
        many.map((r) => r.id),
        'demo-cookbook',
      );
      expect(fetchMock).toHaveBeenCalledTimes(20);
    });
  });
});
