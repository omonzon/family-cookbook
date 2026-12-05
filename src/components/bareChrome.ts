import { useLayoutEffect, useSyncExternalStore } from 'react';

// Fable final review L5: cook mode owns the whole screen (no app header, footer or page padding), but only
// while the cook page itself is on the screen. The route alone is not enough: the cook route also shows a
// loading state, a missing recipe, a data error and the consent gate, and those need the normal chrome.
// A counter, like suppressBottomNav, so a remount (a new key) never leaves the chrome off.

let count = 0;
const listeners = new Set<() => void>();

function change(delta: number): void {
  count += delta;
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Call in the page that draws its own full-screen layout (cook mode). */
export function useBareChrome(): void {
  // A layout effect: the header is gone before the first paint of the cook page, not a frame after it.
  useLayoutEffect(() => {
    change(1);
    return () => change(-1);
  }, []);
}

/** True while such a page is mounted. */
export function useBareChromeActive(): boolean {
  return useSyncExternalStore(subscribe, () => count > 0, () => false);
}
