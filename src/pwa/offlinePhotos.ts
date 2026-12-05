import { imageUrl, isValidPublicId } from '../images/cloudinary';
import type { Recipe } from '../model/recipe';

const MAX_PREFETCH_FAVORITES = 20;

let persistPromise: Promise<boolean> | null = null;
const prefetchedUrls = new Set<string>();

/**
 * Asks the browser for persistent storage at most once per session so cached photos and
 * IndexedDB snapshots are less likely to be evicted under storage pressure.
 */
export function requestPersistentStorage(): Promise<boolean> {
  if (persistPromise) return persistPromise;
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  const persist = storage?.persist;
  if (typeof persist !== 'function') {
    persistPromise = Promise.resolve(false);
    return persistPromise;
  }
  persistPromise = Promise.resolve()
    .then(() => persist.call(storage))
    .then((granted) => Boolean(granted))
    .catch(() => false);
  return persistPromise;
}

/**
 * Triggers low-priority background CORS fetches for up to 20 favorite recipes' cover photos
 * so the Service Worker's `recipe-photos` runtime cache stores them for offline use.
 */
export function prefetchFavoritePhotos(
  recipes: readonly Recipe[],
  favoriteIds: readonly string[],
  cloudName: string | null,
): void {
  if (!cloudName || favoriteIds.length === 0 || typeof fetch !== 'function') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const favSet = new Set(favoriteIds);
  let matched = 0;

  for (const r of recipes) {
    if (matched >= MAX_PREFETCH_FAVORITES) break;
    if (r.deletedAt || !favSet.has(r.id) || !r.coverImageId || !isValidPublicId(r.coverImageId)) continue;
    matched += 1;

    let url: string;
    try {
      url = imageUrl(cloudName, r.coverImageId, { width: 640, aspect: [4, 3] });
    } catch {
      continue;
    }
    if (prefetchedUrls.has(url)) continue;

    prefetchedUrls.add(url);
    Promise.resolve(fetch(url, { mode: 'cors', credentials: 'omit' })).catch(() => {
      prefetchedUrls.delete(url);
    });
  }
}
