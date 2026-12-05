import { isProfileField, type BulkChanges, type BulkContentField, type BulkField, type BulkRecipe, type BulkResponse, type BulkValues } from '../model/bulkSchema';
import { setProfileField, type ProfileField, type RecipeProfile } from '../model/profile';
import { contentOf, type Recipe, type RecipeContent } from '../model/recipe';
import { MAX_FAILURES_IN_A_ROW, MAX_PAUSES_PER_RECIPE, isStopError, pauseReasonOf, pauseSecondsOf } from '../recipes/backfillProfiles';
import { planBatches } from './bulkRequest';
import { ImportError } from '../ai/aiError';

// "עדכון כל המתכונים": the two loops behind the screen, pure (the call, the saves, the clock and the progress are
// injected). The analysis asks the AI batch by batch and collects proposals; it writes nothing. The writes run
// only after the owner approved them, one recipe at a time on its newest copy, and only when that copy is still
// the version the AI saw (anything else is skipped and reported, never overwritten). Content fields go in a
// normal save (version + 1); profile fields only ever in a ratings-only write (src/recipes/api.ts →
// saveRecipeRatings: a changed profile must never ride in a full save, the rules' budget). Every saved recipe
// leaves an undo entry with its previous values, which the same loop can write back.

/** One recipe's proposed changes, as the review screen shows them. */
export interface BulkProposalItem {
  recipeId: string;
  title: string;
  /** The version the AI saw: the changes are applied only while the recipe is still at it. */
  baseVersion: number;
  changes: BulkChanges;
  reason: string;
  /** The values the AI saw (the review's "ישן"). */
  before: BulkValues;
}

// ---- the analysis ----

export interface AnalysisProgress {
  /** Recipes in the batches dealt with so far (answered or failed). */
  checked: number;
  total: number;
  /** Set while paused for the AI service: why, and for how many seconds. */
  waiting: { reason: 'busy' | 'quota'; seconds: number } | null;
}

export interface AnalysisResult {
  proposals: BulkProposalItem[];
  checked: number;
  total: number;
  /** Recipes in batches the AI could not answer. */
  failed: number;
  /** complete: every batch dealt with. stopped: the person stopped it. limit: the daily or waiting limit. error: it cannot go on. */
  outcome: 'complete' | 'stopped' | 'limit' | 'error';
  error?: unknown;
}

export interface AnalysisDeps {
  /** The book's recipes; the trash is left out here. */
  recipes: readonly Recipe[];
  toRequest: (r: Recipe) => BulkRecipe;
  /** One call (requestBulk with the instruction and the option lists). Rejects with the Worker's ImportError. */
  call: (batch: BulkRecipe[]) => Promise<BulkResponse>;
  /** Waits ms; resolves early when the signal aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  onProgress: (p: AnalysisProgress) => void;
  maxRecipes?: number;
  maxBytes?: number;
}

export async function runBulkAnalysis(deps: AnalysisDeps): Promise<AnalysisResult> {
  const live = deps.recipes.filter((r) => !r.deletedAt);
  const byId = new Map(live.map((r) => [r.id, r]));
  const batches = planBatches(live.map(deps.toRequest), deps.maxRecipes, deps.maxBytes);
  const result: AnalysisResult = { proposals: [], checked: 0, total: live.length, failed: 0, outcome: 'complete' };
  const report = (waiting: AnalysisProgress['waiting'] = null) => deps.onProgress({ checked: result.checked, total: result.total, waiting });
  const stopped = () => ({ ...result, outcome: 'stopped' as const });
  let failuresInARow = 0;
  report();

  for (const batch of batches) {
    if (deps.signal.aborted) return stopped();
    let pauses = 0;
    for (;;) {
      try {
        const answer = await deps.call(batch);
        for (const p of answer.results) {
          const r = byId.get(p.recipeId);
          const sent = batch.find((b) => b.id === p.recipeId);
          if (!r || !sent) continue;
          result.proposals.push({ recipeId: r.id, title: r.title, baseVersion: r.version, changes: p.changes, reason: p.reason, before: sent.current });
        }
        failuresInARow = 0;
        break;
      } catch (e) {
        if (deps.signal.aborted) return stopped();
        const reason = pauseReasonOf(e);
        if (reason) {
          pauses += 1;
          if (pauses > MAX_PAUSES_PER_RECIPE) return { ...result, outcome: 'limit', error: e };
          const seconds = pauseSecondsOf(e, reason);
          report({ reason, seconds });
          await deps.sleep(seconds * 1000, deps.signal);
          if (deps.signal.aborted) return stopped();
          continue;
        }
        if (isStopError(e)) return { ...result, outcome: e instanceof ImportError && e.code === 'daily_limit_exceeded' ? 'limit' : 'error', error: e };
        result.failed += batch.length;
        failuresInARow += 1;
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          result.checked += batch.length;
          return { ...result, outcome: 'error', error: e };
        }
        break;
      }
    }
    result.checked += batch.length;
    report();
    if (deps.signal.aborted) return stopped();
  }
  return result;
}

// ---- the writes (apply, and undo) ----

/** The previous values of one saved recipe, to write back with "ביטול השינויים האחרונים". */
export interface UndoEntry {
  recipeId: string;
  title: string;
  /** The version the bulk update left: undo only while the recipe is still at it. */
  appliedVersion: number;
  /** Content fields that changed, with their previous values. */
  content: Partial<Pick<BulkValues, BulkContentField>>;
  /** Set when the profile changed: the whole previous profile (null = the recipe had none). */
  profile?: { before: RecipeProfile | null };
}

export interface WritePlan {
  /** The full content of a normal save (the stored profile unchanged inside it), or null for none. */
  content: RecipeContent | null;
  /** A ratings-only write after it; undefined = the profile stays. */
  profile?: RecipeProfile | null;
  /** What to remember for undo (none when this IS the undo). */
  undo?: Omit<UndoEntry, 'appliedVersion'>;
}

export interface WriteJob {
  recipeId: string;
  title: string;
  /** Written only while the newest copy is at this version. */
  expectedVersion: number;
  plan: (r: Recipe) => WritePlan;
}

export interface WriteProgress {
  done: number;
  total: number;
  current: string | null;
}

export interface WriteSkip {
  recipeId: string;
  title: string;
  /** conflict: changed meanwhile. gone: deleted or moved to the trash. failed: the save was refused or failed. */
  why: 'conflict' | 'gone' | 'failed';
}

export interface WriteResult {
  updated: number;
  skipped: WriteSkip[];
  /** Jobs not reached (stopped or offline). */
  notDone: number;
  outcome: 'complete' | 'stopped' | 'offline';
  undo: UndoEntry[];
}

export interface WriteDeps {
  jobs: readonly WriteJob[];
  /** The freshest copy, or undefined when it is gone. */
  latest: (id: string) => Recipe | undefined;
  online: () => boolean;
  /** A normal save of the whole content (src/recipes/api.ts → saveRecipe with the recipe's version). */
  writeContent: (r: Recipe, content: RecipeContent) => Promise<void>;
  /** A ratings-only write (saveRecipeRatings) at baseVersion + 1. */
  writeProfile: (r: Recipe, profile: RecipeProfile | null, baseVersion: number) => Promise<void>;
  signal: AbortSignal;
  onProgress: (p: WriteProgress) => void;
  /** The undo copy so far, after every saved recipe (the screen keeps it in sessionStorage). */
  onUndo?: (entries: UndoEntry[]) => void;
}

function pick<T extends object>(o: T, keys: readonly string[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) if (Object.hasOwn(o, k)) (out as Record<string, unknown>)[k] = (o as Record<string, unknown>)[k];
  return out;
}

/** What applying these changes to the newest copy writes, and what undo would write back. Pure. */
export function planApply(r: Recipe, changes: BulkChanges): WritePlan {
  const fields = Object.keys(changes) as BulkField[];
  const contentFields = fields.filter((f) => !isProfileField(f));
  const profileFields = fields.filter(isProfileField);
  const content = contentFields.length ? { ...contentOf(r), ...pick(changes, contentFields) } : null;
  let profile: RecipeProfile | undefined;
  if (profileFields.length) {
    profile = r.profile ?? undefined;
    for (const f of profileFields) profile = setProfileField(profile, f as ProfileField, changes[f] as never);
  }
  const previous = contentOf(r) as unknown as Record<string, unknown>;
  const undo: WritePlan['undo'] = {
    recipeId: r.id,
    title: r.title,
    content: pick(previous, contentFields) as UndoEntry['content'],
    ...(profile ? { profile: { before: r.profile ?? null } } : {}),
  };
  return { content, ...(profile ? { profile } : {}), undo };
}

/** Undo: the previous content values over the newest copy, and the previous profile whole. Pure. */
export function planUndo(r: Recipe, e: UndoEntry): WritePlan {
  const content = Object.keys(e.content).length ? { ...contentOf(r), ...e.content } : null;
  return { content, ...(e.profile ? { profile: e.profile.before } : {}) };
}

/** The approved changes as jobs: only the ticked fields of each recipe; recipes with none ticked are left out. */
export function applyJobs(items: readonly { proposal: BulkProposalItem; fields: readonly BulkField[] }[]): WriteJob[] {
  return items.flatMap(({ proposal: p, fields }) => {
    const changes = pick(p.changes, fields.filter((f) => Object.hasOwn(p.changes, f))) as BulkChanges;
    if (Object.keys(changes).length === 0) return [];
    return [{ recipeId: p.recipeId, title: p.title, expectedVersion: p.baseVersion, plan: (r: Recipe) => planApply(r, changes) }];
  });
}

export function undoJobs(entries: readonly UndoEntry[]): WriteJob[] {
  return entries.map((e) => ({ recipeId: e.recipeId, title: e.title, expectedVersion: e.appliedVersion, plan: (r: Recipe) => planUndo(r, e) }));
}

/**
 * One recipe after the other: stop and offline are checked before each one (a save that has started is
 * awaited, never abandoned half-way), the version before writing, and a failure skips that recipe only.
 */
export async function runWrites(deps: WriteDeps): Promise<WriteResult> {
  const res: WriteResult = { updated: 0, skipped: [], notDone: 0, outcome: 'complete', undo: [] };
  const total = deps.jobs.length;
  let done = 0;
  deps.onProgress({ done, total, current: null });
  for (const job of deps.jobs) {
    if (deps.signal.aborted || !deps.online()) {
      res.outcome = deps.signal.aborted ? 'stopped' : 'offline';
      res.notDone = total - done;
      return res;
    }
    deps.onProgress({ done, total, current: job.title });
    const r = deps.latest(job.recipeId);
    if (!r || r.deletedAt) res.skipped.push({ recipeId: job.recipeId, title: job.title, why: 'gone' });
    else if (r.version !== job.expectedVersion) res.skipped.push({ recipeId: job.recipeId, title: job.title, why: 'conflict' });
    else {
      const plan = job.plan(r);
      let version = r.version;
      let contentSaved = false;
      try {
        if (plan.content) {
          await deps.writeContent(r, plan.content);
          version += 1;
          contentSaved = true;
        }
        if (plan.profile !== undefined) {
          await deps.writeProfile(r, plan.profile, version);
          version += 1;
        }
        res.updated += 1;
        if (plan.undo) res.undo.push({ ...plan.undo, appliedVersion: version });
      } catch {
        res.skipped.push({ recipeId: job.recipeId, title: job.title, why: 'failed' });
        // The content landed but the ratings did not: undo can still put the content back.
        if (contentSaved && plan.undo) res.undo.push({ recipeId: plan.undo.recipeId, title: plan.undo.title, content: plan.undo.content, appliedVersion: version });
      }
      if (plan.undo) deps.onUndo?.([...res.undo]);
    }
    done += 1;
    deps.onProgress({ done, total, current: null });
  }
  return res;
}
