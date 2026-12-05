import { describe, expect, it } from 'vitest';
import {
  AUTO_UPDATE_MIN_HIDDEN_MS,
  BUSY_ROUTES,
  LOOP_GUARD_MS,
  autoUpdateTarget,
  decideAutoUpdate,
  loopBlocked,
  parseLoopGuard,
  readLoopGuard,
  rememberAutoReload,
  type AutoUpdateInput,
} from './autoUpdate';
import { parseRoute, type Route } from '../router';

// "Update by itself when the book is opened" (PLAN.md §4 item 7, OPEN_QUESTIONS [phase8]): a new
// version is taken at the start of a visit (or after the window was away for a while), never in
// the middle of an edit, and never twice for the same version in a row.

const NOW = 1_800_000_000_000;
const NEW_BUILD = { version: '0.17.15', sha: '9f3c2ab' };

/** A person looking at a recipe, new version known, just opened the app. */
function input(over: Partial<AutoUpdateInput> = {}): AutoUpdateInput {
  return {
    available: true,
    trigger: 'open',
    hiddenMs: 0,
    route: 'recipe',
    dirty: false,
    interacting: false,
    target: autoUpdateTarget(NEW_BUILD),
    guard: null,
    now: NOW,
    ...over,
  };
}

describe('decideAutoUpdate', () => {
  it('does nothing when no newer version is known', () => {
    expect(decideAutoUpdate(input({ available: false }))).toBe('none');
    expect(decideAutoUpdate(input({ available: false, trigger: 'resume', hiddenMs: 10 * 60_000 }))).toBe('none');
  });

  it('reloads on opening the app, on a page where nothing can be lost', () => {
    for (const hash of ['#/', '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T', '#/shopping', '#/planner', '#/book', '#/trash', '#/categories', '#/help', '#/privacy', '#/demo']) {
      expect(decideAutoUpdate(input({ route: parseRoute(hash).name })), hash).toBe('reload');
    }
  });

  it('reloads after the window was in the background for a minute or more', () => {
    expect(decideAutoUpdate(input({ trigger: 'resume', hiddenMs: AUTO_UPDATE_MIN_HIDDEN_MS }))).toBe('reload');
    expect(decideAutoUpdate(input({ trigger: 'resume', hiddenMs: 3 * 60 * 60_000 }))).toBe('reload');
  });

  it('only shows the banner after a short look away (the old behaviour)', () => {
    expect(decideAutoUpdate(input({ trigger: 'resume', hiddenMs: AUTO_UPDATE_MIN_HIDDEN_MS - 1 }))).toBe('banner');
    expect(decideAutoUpdate(input({ trigger: 'resume', hiddenMs: 0 }))).toBe('banner');
  });

  it('keeps the banner while the person is on the editor, import, cook mode or another page with work in it', () => {
    const busy: string[] = [
      '#/recipe/new',
      '#/recipe/new?d=rPendingA00000000001',
      '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/edit',
      '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/layout',
      '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/cook?s=6',
      '#/import',
      '#/advisor',
      '#/account',
      '#/family',
      '#/family/new',
    ];
    for (const hash of busy) {
      const name: Route['name'] = parseRoute(hash).name;
      expect(BUSY_ROUTES.has(name), hash).toBe(true);
      expect(decideAutoUpdate(input({ route: name })), hash).toBe('banner');
    }
  });

  it('keeps the banner while a page holds unsaved changes, whatever the route', () => {
    expect(decideAutoUpdate(input({ route: 'recipe', dirty: true }))).toBe('banner');
    expect(decideAutoUpdate(input({ route: 'home', dirty: true, trigger: 'resume', hiddenMs: 10 * 60_000 }))).toBe('banner');
  });

  it('keeps the banner while the person is typing or a dialog is open', () => {
    expect(decideAutoUpdate(input({ route: 'shopping', interacting: true }))).toBe('banner');
  });

  it('does not reload twice for the same version (the loop guard)', () => {
    const guard = { target: autoUpdateTarget(NEW_BUILD), at: NOW - 5_000 };
    expect(decideAutoUpdate(input({ guard }))).toBe('banner');
    // another, newer version is not held back by the earlier one
    expect(decideAutoUpdate(input({ guard, target: autoUpdateTarget({ version: '0.17.16', sha: 'abcdef1' }) }))).toBe('reload');
  });

  it('a busy page wins over everything else', () => {
    expect(decideAutoUpdate(input({ route: 'recipeEdit', dirty: false, trigger: 'open', guard: null }))).toBe('banner');
  });
});

describe('the loop guard', () => {
  const target = autoUpdateTarget(NEW_BUILD);

  it('blocks the same target for half an hour, then lets it through again', () => {
    expect(loopBlocked({ target, at: NOW - 1_000 }, target, NOW)).toBe(true);
    expect(loopBlocked({ target, at: NOW - LOOP_GUARD_MS + 1 }, target, NOW)).toBe(true);
    expect(loopBlocked({ target, at: NOW - LOOP_GUARD_MS }, target, NOW)).toBe(false);
  });

  it('blocks when the clock went backwards, and ignores other targets and no guard', () => {
    expect(loopBlocked({ target, at: NOW + 60_000 }, target, NOW)).toBe(true);
    expect(loopBlocked({ target: 'other', at: NOW }, target, NOW)).toBe(false);
    expect(loopBlocked(null, target, NOW)).toBe(false);
  });

  it('names the target by version and commit, or "worker" when only a waiting worker is known', () => {
    expect(autoUpdateTarget(NEW_BUILD)).toBe('0.17.15+9f3c2ab');
    expect(autoUpdateTarget(null)).toBe('worker');
  });

  it('reads the stored value strictly', () => {
    expect(parseLoopGuard(JSON.stringify({ target: '0.17.15+9f3c2ab', at: NOW }))).toEqual({ target: '0.17.15+9f3c2ab', at: NOW });
    expect(parseLoopGuard(JSON.stringify({ target: 'worker', at: NOW, extra: 1 }))).toEqual({ target: 'worker', at: NOW });
    for (const bad of [null, '', 'x', '{}', '[]', 'null', '{"target":1,"at":2}', '{"target":"a","at":"b"}', '{"target":"<img src=x>","at":1}', `{"target":"${'a'.repeat(100)}","at":1}`]) {
      expect(parseLoopGuard(bad), String(bad)).toBeNull();
    }
  });

  it('remembers a reload in session storage and survives a storage that throws', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readLoopGuard(storage)).toBeNull();
    expect(rememberAutoReload(target, NOW, storage)).toBe(true);
    expect(readLoopGuard(storage)).toEqual({ target, at: NOW });

    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readLoopGuard(broken)).toBeNull();
    // Without a place to remember it, the reload is not done: a loop could not be told apart from an update.
    expect(rememberAutoReload(target, NOW, broken)).toBe(false);
  });
});
