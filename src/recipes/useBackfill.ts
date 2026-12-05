import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Recipe } from '../model/recipe';
import { needsRatings, runBackfill, type BackfillProgress, type BackfillResult } from './backfillProfiles';

/** Waits `ms`, or less when the signal aborts. */
export function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

export type BackfillState =
  | { phase: 'idle' }
  | { phase: 'running'; progress: BackfillProgress; stopping: boolean }
  | { phase: 'finished'; result: BackfillResult };

/**
 * The state behind "חישוב מדדים לכל המתכונים": how many recipes need ratings now, the running loop's
 * progress, and start / stop / close. One run at a time; leaving the page stops it (nobody watches it).
 */
export function useBackfill({
  recipes,
  rate,
  sleep = sleepUnlessAborted,
}: {
  recipes: readonly Recipe[];
  /** Rates and saves one recipe on its newest copy (`latest`). */
  rate: (recipe: Recipe, latest: () => Recipe) => Promise<'saved' | 'changed' | 'nothing'>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}) {
  const todo = useMemo(() => recipes.filter(needsRatings).length, [recipes]);
  const [state, setState] = useState<BackfillState>({ phase: 'idle' });
  const list = useRef(recipes);
  const control = useRef<AbortController | null>(null);
  useEffect(() => {
    list.current = recipes;
  });
  useEffect(
    () => () => {
      control.current?.abort();
    },
    [],
  );

  const rateDep = rate;
  const start = useCallback(() => {
    if (control.current) return;
    const ctl = new AbortController();
    control.current = ctl;
    setState({ phase: 'running', progress: { done: 0, total: list.current.filter(needsRatings).length, current: null, waiting: null }, stopping: false });
    void runBackfill({
      recipes: list.current,
      latest: (id) => list.current.find((r) => r.id === id && !r.deletedAt),
      rate: (r) =>
        rateDep(r, () => {
          // Gone from the list (deleted) while the AI worked: "changed", so nothing is saved.
          return list.current.find((x) => x.id === r.id) ?? { ...r, deletedAt: new Date() };
        }),
      sleep,
      signal: ctl.signal,
      onProgress: (progress) => {
        if (!ctl.signal.aborted) setState((s) => (s.phase === 'running' ? { ...s, progress } : s));
      },
    })
      .then((result) => setState({ phase: 'finished', result }))
      .catch((error: unknown) => setState({ phase: 'finished', result: { total: 0, saved: 0, skipped: 0, failed: 0, outcome: 'error', error } }))
      .finally(() => {
        if (control.current === ctl) control.current = null;
      });
  }, [rateDep, sleep]);

  const stop = useCallback(() => {
    control.current?.abort();
    setState((s) => (s.phase === 'running' ? { ...s, stopping: true } : s));
  }, []);
  const close = useCallback(() => setState({ phase: 'idle' }), []);
  return { todo, state, start, stop, close };
}
