import { useCallback, useEffect, useRef, useState } from 'react';
import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { NOTHING_TO_COMPUTE_MESSAGE, RECOMPUTE_CHANGED_MESSAGE, nutritionErrorMessage, runRecompute, type RecomputeDeps, type RecomputeUi } from './recompute';

interface RunState {
  /** The recipe the state belongs to: opening another recipe starts clean. */
  id: string;
  busy: boolean;
  error: string | null;
  done: boolean;
}

/**
 * The state behind the card's "חשב מחדש": one run at a time, a message for what went wrong, and the
 * newest copy of the recipe at the moment the save happens. `undefined` when the person cannot save,
 * so the card shows nothing at all.
 */
export function useRecomputeNutrition({
  enabled,
  online,
  familyId,
  recipe,
  units,
  deps,
}: {
  enabled: boolean;
  online: boolean;
  familyId: string;
  recipe: Recipe;
  units: readonly OptionItem[];
  deps: Pick<RecomputeDeps, 'call' | 'save'>;
}): RecomputeUi | undefined {
  const [state, setState] = useState<RunState | null>(null);
  const latest = useRef(recipe);
  const running = useRef(false);
  useEffect(() => {
    latest.current = recipe;
  });

  const callDep = deps.call;
  const saveDep = deps.save;
  const onRecompute = useCallback(() => {
    if (running.current || !online) return;
    running.current = true;
    const id = recipe.id;
    setState({ id, busy: true, error: null, done: false });
    const finish = (error: string | null, done: boolean) => setState({ id, busy: false, error, done });
    runRecompute({ call: callDep, save: saveDep, latest: () => latest.current }, familyId, recipe, units)
      .then((result) => finish(result === 'changed' ? RECOMPUTE_CHANGED_MESSAGE : result === 'nothing' ? NOTHING_TO_COMPUTE_MESSAGE : null, result === 'saved'))
      .catch((e: unknown) => finish(nutritionErrorMessage(e), false))
      .finally(() => {
        running.current = false;
      });
  }, [online, recipe, familyId, units, callDep, saveDep]);

  if (!enabled) return undefined;
  const mine = state && state.id === recipe.id ? state : null;
  return { online, busy: mine?.busy ?? false, error: mine?.error ?? null, done: mine?.done ?? false, onRecompute };
}
