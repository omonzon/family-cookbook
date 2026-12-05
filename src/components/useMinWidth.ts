import { useSyncExternalStore } from 'react';

/**
 * Whether the window is at least `query` wide (a CSS length such as '40rem', like Tailwind's `sm`).
 * Used where a component has to pick something CSS cannot, e.g. the aspect an image is requested at.
 * One listener per query, shared by every component using it (a list of tiles).
 */
const stores = new Map<string, { subscribe: (cb: () => void) => () => void; get: () => boolean }>();

function storeFor(length: string) {
  let store = stores.get(length);
  if (!store) {
    const query = `(min-width: ${length})`;
    store = {
      subscribe(cb) {
        if (typeof window.matchMedia !== 'function') return () => {};
        const mql = window.matchMedia(query);
        mql.addEventListener('change', cb);
        return () => mql.removeEventListener('change', cb);
      },
      get: () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    };
    stores.set(length, store);
  }
  return store;
}

export function useMinWidth(length: string): boolean {
  const store = storeFor(length);
  return useSyncExternalStore(store.subscribe, store.get, () => true);
}
