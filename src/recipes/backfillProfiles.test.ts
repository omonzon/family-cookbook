import { describe, expect, it, vi } from 'vitest';
import { ImportError } from '../ai/aiError';
import { EMPTY_PROFILE, profileBasis } from '../model/profile';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import {
  MAX_FAILURES_IN_A_ROW,
  MAX_PAUSES_PER_RECIPE,
  WAIT_MAX_SEC,
  needsRatings,
  runBackfill,
  type BackfillDeps,
  type BackfillProgress,
} from './backfillProfiles';

const make = (n: number, over: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: `rBk${String(n).padStart(2, '0')}Qx7Zm4Nb1Vc0Lp2`,
  title: `מתכון משפחתי מספר ${n}`,
  servings: 4,
  ingredientGroups: [{ id: `gBk${n}Lp2Qx7Z`, title: '', items: [{ id: `iBk${n}Lp2Qx7Z`, qty: 2, unitId: null, name: `רכיב מספר ${n}`, note: '' }] }],
  steps: [{ id: `sBk${n}Lp2Qx7Z`, text: `מבשלים את מספר ${n} עד שמוכן.`, timerSec: null, imageId: null }],
  source: MANUAL_SOURCE,
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 2,
  schemaVersion: 2,
  createdAt: null,
  updatedAt: null,
  deletedAt: null,
  deletedBy: null,
  layout: null,
  parentRecipeId: null,
  versionLabel: '',
  createdAtRaw: null,
  ...over,
});
const rated = (r: Recipe): Recipe => ({ ...r, profile: { ...EMPTY_PROFILE, difficulty: 2, basis: profileBasis(r) } });

describe('needsRatings', () => {
  it('a live recipe with no profile, or an out-of-date one, with something to rate', () => {
    const r = make(1);
    expect(needsRatings(r)).toBe(true);
    expect(needsRatings(rated(r))).toBe(false);
    expect(needsRatings({ ...rated(r), servings: 12 })).toBe(true);
    // Rated by hand only (basis null): never "out of date", so nothing to redo.
    expect(needsRatings({ ...r, profile: { ...EMPTY_PROFILE, difficulty: 1 }, servings: 12 })).toBe(false);
  });
  it('not the trash, and not a recipe with nothing to rate', () => {
    expect(needsRatings(make(2, { deletedAt: new Date() }))).toBe(false);
    expect(needsRatings(make(3, { ingredientGroups: [], steps: [] }))).toBe(false);
    expect(needsRatings(make(4, { ingredientGroups: [{ id: 'g', title: '', items: [{ id: 'i', qty: null, unitId: null, name: '  ', note: '' }] }], steps: [{ id: 's', text: ' ', timerSec: null, imageId: null }] }))).toBe(false);
  });
});

/** A book where `rate` marks a recipe as rated in `book`, like the live list does after a save. */
function setup(initial: Recipe[], rate?: (r: Recipe, n: number) => Promise<'saved' | 'changed' | 'nothing'>) {
  const book = new Map(initial.map((r) => [r.id, r]));
  const progress: BackfillProgress[] = [];
  const waits: number[] = [];
  const ctl = new AbortController();
  let calls = 0;
  const deps: BackfillDeps = {
    recipes: initial,
    latest: (id) => book.get(id),
    rate: async (r) => {
      calls += 1;
      const out = rate ? await rate(r, calls) : 'saved';
      if (out === 'saved') book.set(r.id, rated(r));
      return out;
    },
    sleep: async (ms) => void waits.push(ms),
    signal: ctl.signal,
    onProgress: (p) => progress.push(p),
  };
  return { deps, book, progress, waits, ctl, calls: () => calls };
}

describe('runBackfill', () => {
  it('rates each recipe that needs it, in order, and reports N of M', async () => {
    const recipes = [make(1), rated(make(2)), make(3), make(4)];
    const s = setup(recipes);
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ total: 3, saved: 3, skipped: 0, failed: 0, outcome: 'complete' });
    expect(s.calls()).toBe(3);
    expect(s.progress[0]).toMatchObject({ done: 0, total: 3, current: null });
    expect(s.progress.at(-1)).toMatchObject({ done: 3, total: 3, current: null });
    expect(s.progress.filter((p) => p.current).map((p) => p.current)).toEqual([recipes[0]?.title, recipes[2]?.title, recipes[3]?.title]);
  });

  it('is resumable: a second run over the saved results rates nothing', async () => {
    const s = setup([make(1), make(2)]);
    await runBackfill(s.deps);
    const again = await runBackfill({ ...s.deps, recipes: [...s.book.values()] });
    expect(again).toMatchObject({ total: 0, saved: 0, outcome: 'complete' });
    expect(s.calls()).toBe(2);
  });

  it('a recipe rated by someone else while it ran is skipped, not rated twice', async () => {
    const s = setup([make(1), make(2)], async (_r, n) => {
      // While the first is being rated, a colleague rates the second one.
      if (n === 1) s.book.set(s.deps.recipes[1]?.id ?? '', rated(s.deps.recipes[1] as Recipe));
      return 'saved';
    });
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ saved: 1, skipped: 1 });
    expect(s.calls()).toBe(1);
  });

  it('a recipe deleted meanwhile, or edited while the AI worked, is skipped (the next run picks it up)', async () => {
    const s = setup([make(1), make(2), make(3)], async (r) => (r.title.endsWith('2') ? 'changed' : 'saved'));
    s.book.delete(s.deps.recipes[2]?.id ?? '');
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ saved: 1, skipped: 2, failed: 0, outcome: 'complete' });
  });

  it('stops when the person stops it, between recipes, and says so', async () => {
    const s = setup([make(1), make(2), make(3)], async (_r, n) => {
      if (n === 1) s.ctl.abort();
      return 'saved';
    });
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ saved: 1, outcome: 'stopped' });
    expect(s.calls()).toBe(1);
  });

  it('stopping while paused ends the pause at once', async () => {
    const s = setup([make(1)], async () => Promise.reject(new ImportError('ai_busy', 503, 'busy')));
    s.deps.sleep = async () => s.ctl.abort();
    const res = await runBackfill(s.deps);
    expect(res.outcome).toBe('stopped');
    expect(s.calls()).toBe(1);
  });

  it('a busy AI pauses (the default wait), then the same recipe is tried again', async () => {
    const s = setup([make(1), make(2)], async (_r, n) => (n === 1 ? Promise.reject(new ImportError('ai_busy', 503, 'busy')) : 'saved'));
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ saved: 2, failed: 0, outcome: 'complete' });
    expect(s.waits).toEqual([30_000]);
    expect(s.progress.some((p) => p.waiting?.reason === 'busy' && p.waiting.seconds === 30)).toBe(true);
  });

  it('respects Retry-After (and caps it); a spent quota waits longer by default', async () => {
    const s = setup([make(1)], async (_r, n) => {
      if (n === 1) return Promise.reject(new ImportError('ai_quota', 429, 'q', 45));
      if (n === 2) return Promise.reject(new ImportError('ai_quota', 429, 'q', 99_999));
      if (n === 3) return Promise.reject(new ImportError('ai_quota', 429, 'q'));
      return 'saved';
    });
    await runBackfill(s.deps);
    expect(s.waits).toEqual([45_000, WAIT_MAX_SEC * 1000, 60_000]);
  });

  it('gives up after too many pauses for one recipe (the quota is gone for the day)', async () => {
    const err = new ImportError('ai_quota', 429, 'q', 10);
    const s = setup([make(1), make(2)], () => Promise.reject(err));
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ saved: 0, outcome: 'limit', error: err });
    expect(s.waits).toHaveLength(MAX_PAUSES_PER_RECIPE);
    expect(s.calls()).toBe(MAX_PAUSES_PER_RECIPE + 1);
  });

  it("the app's own daily limit stops at once, with its error", async () => {
    const err = new ImportError('daily_limit_exceeded', 429, 'daily');
    const s = setup([make(1), make(2)], () => Promise.reject(err));
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ outcome: 'limit', error: err });
    expect(s.calls()).toBe(1);
    expect(s.waits).toEqual([]);
  });

  it('a person without access (forbidden) or without a network stops the run', async () => {
    for (const code of ['forbidden', 'network', 'unauthenticated']) {
      const s = setup([make(1), make(2)], () => Promise.reject(new ImportError(code, 403, 'x')));
      const res = await runBackfill(s.deps);
      expect(res.outcome, code).toBe('error');
      expect(s.calls(), code).toBe(1);
    }
  });

  it('one recipe the AI cannot answer for is counted failed and the run goes on', async () => {
    const s = setup([make(1), make(2), make(3)], async (r) => (r.title.endsWith('2') ? Promise.reject(new ImportError('ai_bad_output', 502, 'bad')) : 'saved'));
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ saved: 2, failed: 1, outcome: 'complete' });
  });

  it(`${MAX_FAILURES_IN_A_ROW} failures in a row stop the run (a refused save is not going to get better)`, async () => {
    const denied = Object.assign(new Error('denied'), { code: 'permission-denied' });
    const s = setup([make(1), make(2), make(3), make(4), make(5)], () => Promise.reject(denied));
    const res = await runBackfill(s.deps);
    expect(res).toMatchObject({ failed: MAX_FAILURES_IN_A_ROW, outcome: 'error', error: denied });
    expect(s.calls()).toBe(MAX_FAILURES_IN_A_ROW);
  });

  it('a success in between resets the failures in a row', async () => {
    const s = setup([make(1), make(2), make(3), make(4), make(5), make(6)], async (_r, n) => (n % 3 === 0 ? 'saved' : Promise.reject(new Error('x'))));
    const res = await runBackfill(s.deps);
    expect(res.outcome).toBe('complete');
    expect(res).toMatchObject({ saved: 2, failed: 4 });
  });

  it('an empty book (or one all rated) finishes at once without a call', async () => {
    const rate = vi.fn();
    const res = await runBackfill({ ...setup([]).deps, rate });
    expect(res).toMatchObject({ total: 0, outcome: 'complete' });
    expect(rate).not.toHaveBeenCalled();
  });
});
