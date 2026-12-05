import { useCallback, useEffect, useRef, useState } from 'react';
import type { OptionItem } from '../model/options';
import type { RecipeProfile } from '../model/profile';
import type { Recipe } from '../model/recipe';
import { runProfileRecompute, type ProfileRecomputeDeps } from './profileRecompute';
import { nutritionErrorMessage, type RecomputeUi } from './recompute';

export const PROFILE_CHANGED_MESSAGE = 'המתכון השתנה בזמן החישוב, אז המדדים לא נשמרו. אפשר ללחוץ שוב.';
export const PROFILE_NOTHING_MESSAGE = 'אין במתכון רכיבים או שלבים עם טקסט, אז אין ממה לחשב מדדים.';

interface RunState {
  /** The recipe the state belongs to: opening another recipe starts clean. */
  id: string;
  busy: boolean;
  error: string | null;
  done: boolean;
}

/**
 * The state behind the ratings' "חשב מדדים": the same pattern as useRecomputeNutrition (one run at a time,
 * a Hebrew message for what went wrong, the newest copy of the recipe when the save happens). `undefined`
 * when the person cannot save, so the page shows no control at all.
 */
export function useRecomputeProfile({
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
  deps: Pick<ProfileRecomputeDeps, 'call' | 'save'>;
}): RecomputeUi | undefined {
  const [state, setState] = useState<RunState | null>(null);
  const latest = useRef(recipe);
  const running = useRef(false);
  useEffect(() => {
    latest.current = recipe;
  });

  const callDep = deps.call;
  const saveDep = deps.save as (r: Recipe, p: RecipeProfile) => Promise<void>;
  const onRecompute = useCallback(() => {
    if (running.current || !online) return;
    running.current = true;
    const id = recipe.id;
    setState({ id, busy: true, error: null, done: false });
    const finish = (error: string | null, done: boolean) => setState({ id, busy: false, error, done });
    runProfileRecompute({ call: callDep, save: saveDep, latest: () => latest.current }, familyId, recipe, units)
      .then((result) => finish(result === 'changed' ? PROFILE_CHANGED_MESSAGE : result === 'nothing' ? PROFILE_NOTHING_MESSAGE : null, result === 'saved'))
      .catch((e: unknown) => finish(nutritionErrorMessage(e), false))
      .finally(() => {
        running.current = false;
      });
  }, [online, recipe, familyId, units, callDep, saveDep]);

  if (!enabled) return undefined;
  const mine = state && state.id === recipe.id ? state : null;
  return { online, busy: mine?.busy ?? false, error: mine?.error ?? null, done: mine?.done ?? false, onRecompute };
}
