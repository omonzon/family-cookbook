import { useEffect, useSyncExternalStore } from 'react';

// UX B1 (Fable review): a page that renders its own sticky bottom bar (the recipe editor, which the
// advisor also shows inline while the route is still "advisor") switches the bottom navigation off
// while it is mounted. A counter, so two such pages at once keep it off until both are gone. The
// route list in navItems still decides the pages that never show the bar.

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

/** Call in a page that owns the bottom edge of the screen. `enabled` false: this render has no bar of its own (cook mode with no steps). */
export function useSuppressBottomNav(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    change(1);
    return () => change(-1);
  }, [enabled]);
}

/** True while any page asked for the bar to step aside. */
export function useBottomNavSuppressed(): boolean {
  return useSyncExternalStore(subscribe, () => count > 0, () => false);
}
