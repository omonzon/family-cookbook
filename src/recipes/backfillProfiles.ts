import { ImportError } from '../ai/aiError';
import { isProfileStale } from '../model/profile';
import type { Recipe } from '../model/recipe';

// "חישוב מדדים לכל המתכונים": the AI rates the recipes that have no ratings yet (or whose ratings are out of
// date), one after the other. A pure loop: the call, the clock and the progress are injected, so the order of
// events is testable. It is resumable by construction: it only ever picks recipes that still need ratings (as
// they are now), so a second run skips everything the first one did (or anyone else did meanwhile). It never
// deletes or migrates anything: the only write is each recipe's ratings (saved by the injected `rate`).

type Rateable = Pick<Recipe, 'deletedAt' | 'profile' | 'ingredientGroups' | 'steps' | 'servings'>;

/** Something to rate: a named ingredient or a step with text. */
export const hasRatableContent = (r: Pick<Recipe, 'ingredientGroups' | 'steps'>): boolean =>
  r.ingredientGroups.some((g) => g.items.some((i) => i.name.trim() !== '')) || r.steps.some((s) => s.text.trim() !== '');

/** A live recipe with no ratings, or ratings made for other ingredients, steps or servings, and something to rate. */
export const needsRatings = (r: Rateable): boolean => !r.deletedAt && (!r.profile || isProfileStale(r)) && hasRatableContent(r);

export interface BackfillProgress {
  /** Recipes dealt with so far (rated, skipped as already fine, or failed). */
  done: number;
  total: number;
  /** The recipe being rated now, or null between recipes. */
  current: string | null;
  /** Set while paused for the AI service: why, and for how many seconds. */
  waiting: { reason: 'busy' | 'quota'; seconds: number } | null;
}

export interface BackfillResult {
  total: number;
  /** Rated and saved. */
  saved: number;
  /** Not rated: already fine by the time its turn came, gone, edited while the AI worked, or nothing to rate. */
  skipped: number;
  /** The AI or the save failed for these (they are picked up again by the next run). */
  failed: number;
  /** complete: every recipe dealt with. stopped: the person stopped it. limit: the daily or waiting limit was reached. error: it cannot go on. */
  outcome: 'complete' | 'stopped' | 'limit' | 'error';
  /** Why it ended early (limit, error). */
  error?: unknown;
}

export interface BackfillDeps {
  /** The recipes to consider (the live list; only those needing ratings are rated). */
  recipes: readonly Recipe[];
  /** The freshest copy of one recipe, or undefined when it is gone. */
  latest: (id: string) => Recipe | undefined;
  /** Rates and saves one recipe (runProfileRecompute). Rejects with the Worker's or Firestore's error. */
  rate: (recipe: Recipe) => Promise<'saved' | 'changed' | 'nothing'>;
  /** Waits ms; resolves early when the signal aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  onProgress: (p: BackfillProgress) => void;
}

/** How long to pause when the AI service says busy or out of quota and does not say for how long. */
export const WAIT_DEFAULT_SEC = { busy: 30, quota: 60 } as const;
/** Never wait longer than this for one pause, whatever Retry-After says. */
export const WAIT_MAX_SEC = 300;
/** After this many pauses for one recipe the run gives up (the free quota is probably gone for the day). */
export const MAX_PAUSES_PER_RECIPE = 6;
/** This many recipes failing in a row means something is wrong that waiting will not fix. */
export const MAX_FAILURES_IN_A_ROW = 3;

/** Codes that mean "later": pause, then try the same recipe again. */
const PAUSE_CODES: Record<string, 'busy' | 'quota'> = { ai_busy: 'busy', rate_limited: 'busy', ai_quota: 'quota' };
/** Codes after which every further recipe would fail the same way. */
const STOP_CODES = new Set(['daily_limit_exceeded', 'forbidden', 'unauthenticated', 'email_unverified', 'network', 'ai_key_rejected', 'ai_model_unavailable', 'ai_unavailable']);

/** Shared with other AI runners ("עדכון כל המתכונים"): why to pause for this error, or null when it is not a "later". */
export const pauseReasonOf = (e: unknown): 'busy' | 'quota' | null => (e instanceof ImportError ? (PAUSE_CODES[e.code] ?? null) : null);
/** How long to pause: the service's Retry-After when it gave one, else the default, within 1 s .. WAIT_MAX_SEC. */
export const pauseSecondsOf = (e: unknown, reason: 'busy' | 'quota'): number =>
  Math.min(WAIT_MAX_SEC, Math.max(1, Math.ceil(e instanceof ImportError && e.retryAfterSec ? e.retryAfterSec : WAIT_DEFAULT_SEC[reason])));
/** An error after which every further call would fail the same way. */
export const isStopError = (e: unknown): boolean => e instanceof ImportError && STOP_CODES.has(e.code);

export async function runBackfill(deps: BackfillDeps): Promise<BackfillResult> {
  const todo = deps.recipes.filter(needsRatings);
  const result: BackfillResult = { total: todo.length, saved: 0, skipped: 0, failed: 0, outcome: 'complete' };
  let done = 0;
  let failuresInARow = 0;
  const report = (current: string | null, waiting: BackfillProgress['waiting'] = null) => deps.onProgress({ done, total: todo.length, current, waiting });
  report(null);

  for (const first of todo) {
    if (deps.signal.aborted) return { ...result, outcome: 'stopped' };
    let pauses = 0;
    for (;;) {
      const recipe = deps.latest(first.id);
      if (!recipe || !needsRatings(recipe)) {
        result.skipped += 1;
        break;
      }
      report(recipe.title);
      try {
        const outcome = await deps.rate(recipe);
        if (outcome === 'saved') result.saved += 1;
        else result.skipped += 1;
        failuresInARow = 0;
        break;
      } catch (e) {
        if (deps.signal.aborted) return { ...result, outcome: 'stopped' };
        const reason = e instanceof ImportError ? PAUSE_CODES[e.code] : undefined;
        if (reason) {
          pauses += 1;
          if (pauses > MAX_PAUSES_PER_RECIPE) return { ...result, outcome: 'limit', error: e };
          const seconds = Math.min(WAIT_MAX_SEC, Math.max(1, Math.ceil(e instanceof ImportError && e.retryAfterSec ? e.retryAfterSec : WAIT_DEFAULT_SEC[reason])));
          report(recipe.title, { reason, seconds });
          await deps.sleep(seconds * 1000, deps.signal);
          if (deps.signal.aborted) return { ...result, outcome: 'stopped' };
          continue;
        }
        if (e instanceof ImportError && STOP_CODES.has(e.code)) return { ...result, outcome: e.code === 'daily_limit_exceeded' ? 'limit' : 'error', error: e };
        result.failed += 1;
        failuresInARow += 1;
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) return { ...result, outcome: 'error', error: e };
        break;
      }
    }
    done += 1;
    report(null);
  }
  return result;
}
