import { describe, expect, it, vi } from 'vitest';
import { ImportError } from '../ai/aiError';
import type { BulkRecipe, BulkResponse } from '../model/bulkSchema';
import { EMPTY_PROFILE, type RecipeProfile } from '../model/profile';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe, type RecipeContent } from '../model/recipe';
import { MAX_PAUSES_PER_RECIPE, WAIT_MAX_SEC } from '../recipes/backfillProfiles';
import { bulkValuesOf, toBulkRecipe } from './bulkRequest';
import {
  applyJobs,
  runBulkAnalysis,
  runWrites,
  undoJobs,
  type AnalysisDeps,
  type AnalysisProgress,
  type BulkProposalItem,
  type UndoEntry,
  type WriteDeps,
} from './bulkRunner';

// The loops behind "עדכון כל המתכונים": the analysis (batches, pauses on a busy or out-of-quota AI service
// respecting Retry-After with a cap, stop) and the writes (version check, offline, stop, progress, undo).
// Everything outside is injected, so the order of events is testable.

const C = { shabbat: 'cShabbat7Kq2LmZ0aTq1', soups: 'cSoups9kX93pWv1RdS2' };
const make = (n: number, over: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: `rBulk${String(n).padStart(2, '0')}Qx7Zm4Nb1Vc0L`,
  title: n % 2 ? `מרק עוף של סבתא ${n}` : `עוגת שמרים ${n}`,
  ingredientGroups: [{ id: `gBk${n}Lp2Qx7Z`, title: '', items: [{ id: `iBk${n}Lp2Qx7Z`, qty: 2, unitId: null, name: n % 2 ? 'כרעי עוף' : 'קמח', note: '' }] }],
  steps: [{ id: `sBk${n}Lp2Qx7Z`, text: 'מבשלים עד שמוכן.', timerSec: null, imageId: null }],
  source: MANUAL_SOURCE,
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 4,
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

/** A fake AI: marks every chicken recipe as meat. */
const meatAnswer = (batch: BulkRecipe[]): BulkResponse => ({
  results: batch.filter((r) => r.ingredients.some((i) => i.name.includes('עוף'))).map((r) => ({ recipeId: r.id, changes: { kashrut: 'meat' }, reason: 'יש בו עוף' })),
});

function analysis(recipes: Recipe[], call: AnalysisDeps['call'], over: Partial<AnalysisDeps> = {}) {
  const ctl = new AbortController();
  const progress: AnalysisProgress[] = [];
  const waits: number[] = [];
  const deps: AnalysisDeps = {
    recipes,
    toRequest: (r) => toBulkRecipe(r, []),
    call,
    sleep: async (ms) => {
      waits.push(ms);
    },
    signal: ctl.signal,
    onProgress: (p) => progress.push(p),
    ...over,
  };
  return { deps, ctl, progress, waits };
}

describe('runBulkAnalysis', () => {
  it('sends the live recipes in batches and collects only the proposed changes, with the version the AI saw', async () => {
    const recipes = Array.from({ length: 34 }, (_, i) => make(i));
    const call = vi.fn(async (b: BulkRecipe[]) => meatAnswer(b));
    const { deps, progress } = analysis([...recipes, make(90, { deletedAt: new Date() })], call);
    const r = await runBulkAnalysis(deps);
    expect(call.mock.calls.map((c) => c[0].length)).toEqual([15, 15, 4]);
    expect(r).toMatchObject({ outcome: 'complete', checked: 34, total: 34, failed: 0 });
    expect(r.proposals).toHaveLength(17);
    expect(r.proposals[0]).toEqual({ recipeId: make(1).id, title: make(1).title, baseVersion: 4, changes: { kashrut: 'meat' }, reason: 'יש בו עוף', before: bulkValuesOf(make(1)) });
    expect(progress.map((p) => p.checked)).toEqual([0, 15, 30, 34]);
    expect(progress.every((p) => p.total === 34)).toBe(true);
  });
  it('a busy AI service pauses for its Retry-After, then the same batch is sent again', async () => {
    let n = 0;
    const call = vi.fn(async (b: BulkRecipe[]) => {
      n += 1;
      if (n === 1) throw new ImportError('ai_busy', 503, 'busy', 12);
      if (n === 2) throw new ImportError('rate_limited', 429, 'slow down');
      if (n === 3) throw new ImportError('ai_quota', 429, 'quota', 9999);
      return meatAnswer(b);
    });
    const { deps, waits, progress } = analysis([make(1), make(2)], call);
    const r = await runBulkAnalysis(deps);
    expect(r.outcome).toBe('complete');
    expect(waits).toEqual([12_000, 30_000, WAIT_MAX_SEC * 1000]);
    expect(call).toHaveBeenCalledTimes(4);
    expect(progress.filter((p) => p.waiting).map((p) => p.waiting)).toEqual([
      { reason: 'busy', seconds: 12 },
      { reason: 'busy', seconds: 30 },
      { reason: 'quota', seconds: WAIT_MAX_SEC },
    ]);
    expect(r.proposals).toHaveLength(1);
  });
  it('gives up with "limit" after too many pauses for one batch', async () => {
    const call = vi.fn(async () => {
      throw new ImportError('ai_quota', 429, 'quota', 5);
    });
    const { deps } = analysis([make(1)], call);
    const r = await runBulkAnalysis(deps);
    expect(r.outcome).toBe('limit');
    expect(call).toHaveBeenCalledTimes(MAX_PAUSES_PER_RECIPE + 1);
  });
  it('the daily limit ends the run as "limit", a refused role as "error"; what was found so far is kept', async () => {
    const recipes = Array.from({ length: 20 }, (_, i) => make(i));
    let n = 0;
    const daily = async (b: BulkRecipe[]) => {
      n += 1;
      if (n === 2) throw new ImportError('daily_limit_exceeded', 429, 'daily');
      return meatAnswer(b);
    };
    const a = await runBulkAnalysis(analysis(recipes, daily).deps);
    expect(a).toMatchObject({ outcome: 'limit', checked: 15 });
    expect(a.proposals.length).toBeGreaterThan(0);
    const b = await runBulkAnalysis(
      analysis(recipes, async () => {
        throw new ImportError('forbidden', 403, 'owner only');
      }).deps,
    );
    expect(b.outcome).toBe('error');
    expect((b.error as ImportError).code).toBe('forbidden');
  });
  it('a batch that fails is counted and the run goes on; three in a row stop it', async () => {
    const recipes = Array.from({ length: 75 }, (_, i) => make(i));
    let n = 0;
    const call = async (b: BulkRecipe[]) => {
      n += 1;
      if (n === 1) throw new ImportError('ai_bad_output', 502, 'bad');
      return meatAnswer(b);
    };
    const r = await runBulkAnalysis(analysis(recipes, call).deps);
    expect(r).toMatchObject({ outcome: 'complete', failed: 15, checked: 75 });
    const always = async () => {
      throw new ImportError('upstream', 502, 'x');
    };
    const s = await runBulkAnalysis(analysis(recipes, always).deps);
    expect(s).toMatchObject({ outcome: 'error', failed: 45 });
  });
  it('stop: no further batch is sent, and a pause ends at once', async () => {
    const recipes = Array.from({ length: 40 }, (_, i) => make(i));
    const ctl = new AbortController();
    const call = vi.fn(async (b: BulkRecipe[]) => {
      ctl.abort();
      return meatAnswer(b);
    });
    const r = await runBulkAnalysis(analysis(recipes, call, { signal: ctl.signal }).deps);
    expect(r.outcome).toBe('stopped');
    expect(call).toHaveBeenCalledTimes(1);
    const ctl2 = new AbortController();
    const busy = async () => {
      throw new ImportError('ai_busy', 503, 'busy', 40);
    };
    const r2 = await runBulkAnalysis(analysis(recipes, busy, { signal: ctl2.signal, sleep: async () => ctl2.abort() }).deps);
    expect(r2.outcome).toBe('stopped');
  });
});

// ---- writes ----

function proposal(r: Recipe, changes: BulkProposalItem['changes']): BulkProposalItem {
  return { recipeId: r.id, title: r.title, baseVersion: r.version, changes, reason: 'כי כך', before: bulkValuesOf(r) };
}

function writes(book: Map<string, Recipe>, over: Partial<WriteDeps> = {}) {
  const log: string[] = [];
  const content: RecipeContent[] = [];
  const profiles: (RecipeProfile | null)[] = [];
  const ctl = new AbortController();
  const deps: Omit<WriteDeps, 'jobs'> = {
    latest: (id) => book.get(id),
    online: () => true,
    writeContent: async (r, c) => {
      log.push(`content ${r.id} v${r.version + 1}`);
      content.push(c);
      const now = book.get(r.id) as Recipe;
      book.set(r.id, { ...now, ...c, version: now.version + 1 });
    },
    writeProfile: async (r, p, base) => {
      log.push(`profile ${r.id} v${base + 1}`);
      profiles.push(p);
      const now = book.get(r.id) as Recipe;
      book.set(r.id, { ...now, profile: p, version: base + 1 });
    },
    signal: ctl.signal,
    onProgress: () => {},
    ...over,
  };
  return { deps, log, content, profiles, ctl };
}

describe('runWrites: applying the approved changes', () => {
  it('content fields: a normal save on the newest copy, version + 1, everything else unchanged', async () => {
    const r = make(1, { courseIds: [C.soups], servings: 6 });
    const book = new Map([[r.id, r]]);
    const w = writes(book);
    const res = await runWrites({ ...w.deps, jobs: applyJobs([{ proposal: proposal(r, { kashrut: 'meat', courseIds: [C.soups, C.shabbat] }), fields: ['kashrut', 'courseIds'] }]) });
    expect(res).toMatchObject({ updated: 1, skipped: [], outcome: 'complete', notDone: 0 });
    expect(w.log).toEqual([`content ${r.id} v5`]);
    expect(w.content[0]).toMatchObject({ kashrut: 'meat', courseIds: [C.soups, C.shabbat], servings: 6, title: r.title, ingredientGroups: r.ingredientGroups });
    expect(res.undo).toEqual([{ recipeId: r.id, title: r.title, appliedVersion: 5, content: { kashrut: null, courseIds: [C.soups] } }]);
  });
  it('profile fields: a ratings-only write (never in the full save), each field set by hand (manual)', async () => {
    const before: RecipeProfile = { ...EMPTY_PROFILE, difficulty: 3, spice: 0, manual: ['spice'], basis: 'abc123' };
    const r = make(2, { profile: before });
    const book = new Map([[r.id, r]]);
    const w = writes(book);
    const res = await runWrites({ ...w.deps, jobs: applyJobs([{ proposal: proposal(r, { difficulty: 1, allergens: ['gluten'] }), fields: ['difficulty', 'allergens'] }]) });
    expect(w.log).toEqual([`profile ${r.id} v5`]);
    expect(w.profiles[0]).toEqual({ ...before, difficulty: 1, allergens: ['gluten'], manual: ['spice', 'difficulty', 'allergens'] });
    expect(res.undo).toEqual([{ recipeId: r.id, title: r.title, appliedVersion: 5, content: {}, profile: { before } }]);
  });
  it('both: the full save carries the stored profile, the ratings-only write follows at version + 2', async () => {
    const r = make(3);
    const book = new Map([[r.id, r]]);
    const w = writes(book);
    const res = await runWrites({ ...w.deps, jobs: applyJobs([{ proposal: proposal(r, { kashrut: 'meat', difficulty: 2 }), fields: ['kashrut', 'difficulty'] }]) });
    expect(w.log).toEqual([`content ${r.id} v5`, `profile ${r.id} v6`]);
    expect(w.content[0]?.profile).toBeUndefined();
    expect(w.profiles[0]).toMatchObject({ difficulty: 2, manual: ['difficulty'] });
    expect(res.undo[0]).toMatchObject({ appliedVersion: 6, content: { kashrut: null }, profile: { before: null } });
  });
  it('only the ticked fields are written', async () => {
    const r = make(4);
    const book = new Map([[r.id, r]]);
    const w = writes(book);
    await runWrites({ ...w.deps, jobs: applyJobs([{ proposal: proposal(r, { kashrut: 'meat', prepMin: 20, difficulty: 2 }), fields: ['prepMin'] }]) });
    expect(w.log).toEqual([`content ${r.id} v5`]);
    expect(w.content[0]).toMatchObject({ prepMin: 20, kashrut: null });
    expect(applyJobs([{ proposal: proposal(r, { kashrut: 'meat' }), fields: [] }])).toEqual([]);
  });
  it('a recipe changed meanwhile (another version) is skipped and reported, never overwritten; a deleted one too', async () => {
    const a = make(5);
    const b = make(6);
    const c = make(7);
    const jobs = applyJobs([a, b, c].map((r) => ({ proposal: proposal(r, { kashrut: 'meat' }), fields: ['kashrut' as const] })));
    const book = new Map([
      [a.id, { ...a, version: 5, title: 'שונה בינתיים' }],
      [b.id, { ...b, deletedAt: new Date() }],
      [c.id, c],
    ]);
    const w = writes(book);
    const res = await runWrites({ ...w.deps, jobs });
    expect(res.updated).toBe(1);
    expect(res.skipped).toEqual([
      { recipeId: a.id, title: a.title, why: 'conflict' },
      { recipeId: b.id, title: b.title, why: 'gone' },
    ]);
    expect(w.log).toEqual([`content ${c.id} v5`]);
  });
  it('a save that fails is reported and the rest go on', async () => {
    const a = make(8);
    const b = make(9);
    const book = new Map([
      [a.id, a],
      [b.id, b],
    ]);
    const w = writes(book);
    const failing: WriteDeps['writeContent'] = async (r, c) => {
      if (r.id === a.id) throw Object.assign(new Error('denied'), { code: 'permission-denied' });
      return w.deps.writeContent(r, c);
    };
    const res = await runWrites({ ...w.deps, writeContent: failing, jobs: applyJobs([a, b].map((r) => ({ proposal: proposal(r, { kashrut: 'meat' }), fields: ['kashrut' as const] }))) });
    expect(res.updated).toBe(1);
    expect(res.skipped).toEqual([{ recipeId: a.id, title: a.title, why: 'failed' }]);
    expect(res.undo.map((u) => u.recipeId)).toEqual([b.id]);
  });
  it('offline: nothing more is written and the run says so', async () => {
    const a = make(10);
    const b = make(11);
    const book = new Map([
      [a.id, a],
      [b.id, b],
    ]);
    let online = true;
    const w = writes(book, {
      online: () => online,
      onProgress: (p) => {
        if (p.done === 1) online = false;
      },
    });
    const res = await runWrites({ ...w.deps, jobs: applyJobs([a, b].map((r) => ({ proposal: proposal(r, { kashrut: 'meat' }), fields: ['kashrut' as const] }))) });
    expect(res).toMatchObject({ updated: 1, outcome: 'offline', notDone: 1 });
    expect(w.log).toHaveLength(1);
  });
  it('stop: the recipe being saved finishes, nothing after it starts; progress counts up', async () => {
    const recipes = [make(12), make(13), make(14)];
    const book = new Map(recipes.map((r) => [r.id, r]));
    const progress: number[] = [];
    const w = writes(book);
    const ctl = new AbortController();
    const res = await runWrites({
      ...w.deps,
      signal: ctl.signal,
      onProgress: (p) => {
        progress.push(p.done);
        if (p.done === 1) ctl.abort();
      },
      jobs: applyJobs(recipes.map((r) => ({ proposal: proposal(r, { kashrut: 'meat' }), fields: ['kashrut' as const] }))),
    });
    expect(res).toMatchObject({ updated: 1, outcome: 'stopped', notDone: 2 });
    expect(progress[0]).toBe(0);
  });
  it('the undo copy is handed over after every saved recipe (kept even when the tab closes mid-run)', async () => {
    const recipes = [make(15), make(16)];
    const book = new Map(recipes.map((r) => [r.id, r]));
    const seen: number[] = [];
    const w = writes(book, { onUndo: (u) => seen.push(u.length) });
    await runWrites({ ...w.deps, jobs: applyJobs(recipes.map((r) => ({ proposal: proposal(r, { kashrut: 'meat' }), fields: ['kashrut' as const] }))) });
    expect(seen).toEqual([1, 2]);
  });
});

describe('runWrites: undo', () => {
  it('restores the previous values through the same save paths, the profile whole (also back to none)', async () => {
    const before: RecipeProfile = { ...EMPTY_PROFILE, spice: 2, manual: [], basis: 'zz9' };
    const a = make(17, { kashrut: 'parve', courseIds: [C.soups], profile: before });
    const b = make(18);
    const book = new Map([
      [a.id, a],
      [b.id, b],
    ]);
    const w = writes(book);
    const applied = await runWrites({
      ...w.deps,
      jobs: applyJobs([
        { proposal: proposal(a, { kashrut: 'meat', courseIds: [C.soups, C.shabbat], spice: 0 }), fields: ['kashrut', 'courseIds', 'spice'] },
        { proposal: proposal(b, { difficulty: 2 }), fields: ['difficulty'] },
      ]),
    });
    expect(book.get(a.id)).toMatchObject({ kashrut: 'meat', version: 6 });
    const u = writes(book);
    const undone = await runWrites({ ...u.deps, jobs: undoJobs(applied.undo) });
    expect(undone).toMatchObject({ updated: 2, skipped: [], outcome: 'complete' });
    expect(book.get(a.id)).toMatchObject({ kashrut: 'parve', courseIds: [C.soups], profile: before });
    expect(book.get(b.id)?.profile).toBeNull();
    expect(u.log).toEqual([`content ${a.id} v7`, `profile ${a.id} v8`, `profile ${b.id} v6`]);
    expect(undone.undo).toEqual([]);
  });
  it('a recipe someone changed after the bulk update is not restored (reported as changed)', async () => {
    const a = make(19);
    const book = new Map([[a.id, a]]);
    const w = writes(book);
    const applied = await runWrites({ ...w.deps, jobs: applyJobs([{ proposal: proposal(a, { kashrut: 'meat' }), fields: ['kashrut'] }]) });
    book.set(a.id, { ...(book.get(a.id) as Recipe), version: 9, kashrut: 'dairy' });
    const u = writes(book);
    const undone = await runWrites({ ...u.deps, jobs: undoJobs(applied.undo as UndoEntry[]) });
    expect(undone.skipped).toEqual([{ recipeId: a.id, title: a.title, why: 'conflict' }]);
    expect(book.get(a.id)?.kashrut).toBe('dairy');
  });
});
