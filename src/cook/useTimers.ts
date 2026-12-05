import { useMemo, useSyncExternalStore } from 'react';
import type { Timer, TimerStore } from './timers';

export interface Clock {
  subscribe(cb: () => void): () => void;
  getSnapshot(): number;
}

/**
 * A ticking clock as an external store. `getSnapshot` returns the same number
 * until the next tick, as useSyncExternalStore requires. It also re-reads the
 * time when the tab becomes visible again, because phones throttle intervals
 * in the background.
 */
export function createClock(intervalMs: number): Clock {
  let now = Date.now();
  return {
    subscribe(cb) {
      now = Date.now();
      const tick = () => {
        now = Date.now();
        cb();
      };
      const id = setInterval(tick, Math.max(50, intervalMs));
      const onVisible = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') tick();
      };
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
      return () => {
        clearInterval(id);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      };
    },
    getSnapshot() {
      return now;
    },
  };
}

/** Current time in ms, refreshed every `intervalMs` (default 1 s). */
export function useNow(intervalMs = 1000): number {
  const clock = useMemo(() => createClock(intervalMs), [intervalMs]);
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
}

/** The store's timers as of `nowMs`; re-renders when the store changes or `nowMs` does. */
export function useTimers(store: TimerStore, nowMs: number): Timer[] {
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  // `version` is the store's change marker: list() must be re-read when it changes.
  return useMemo(() => (version === '' ? [] : store.list(nowMs)), [store, version, nowMs]);
}
