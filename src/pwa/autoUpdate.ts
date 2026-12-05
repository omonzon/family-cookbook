import type { Route } from '../router';
import type { BuildInfo } from './version';

// "Update by itself when the book is opened". registerType stays 'prompt' (the new service worker
// never takes over mid-edit); this module only decides WHEN the app may trigger the refresh it
// used to offer on a banner: at the start of a visit, or when the window comes back after a while,
// and never while the person is in the middle of something. Pure, so it is tested without a browser;
// the React side is useAutoUpdate.ts.

/** Away from the window for this long (or more) counts as coming back to the app. */
export const AUTO_UPDATE_MIN_HIDDEN_MS = 60_000;
/** After opening or coming back, a newer version that is found within this time is taken at once. */
export const AUTO_UPDATE_WINDOW_MS = 30_000;
/** The same version is not reloaded for again within this time. */
export const LOOP_GUARD_MS = 30 * 60_000;

export type AutoUpdateTrigger = 'open' | 'resume';
export type AutoUpdateDecision = 'reload' | 'banner' | 'none';

/**
 * Pages with work in them: the editors and the import (a form being filled, or a review of what
 * the AI found), cook mode (timers and the checked ingredients are only in memory), the advisor
 * (its conversation is only in the tab), and the account and family pages (invites, deleting).
 * Other unsaved work is caught by `dirty` (the editors' navigation guard), `interacting` (typing,
 * an open dialog), and the banner stays for all of them.
 */
export const BUSY_ROUTES: ReadonlySet<Route['name']> = new Set<Route['name']>([
  'recipeNew',
  'recipeEdit',
  'layoutEdit',
  'import',
  'cook',
  'advisor',
  'account',
  'family',
  'familyNew',
]);

export interface LoopGuard {
  target: string;
  at: number;
}

export interface AutoUpdateInput {
  /** A newer version is ready: a waiting service worker, or a newer /version.json. */
  available: boolean;
  /** What that version is called for the loop guard (`autoUpdateTarget`). */
  target: string;
  trigger: AutoUpdateTrigger;
  /** How long the window was in the background before it came back (`resume` only). */
  hiddenMs: number;
  route: Route['name'];
  /** A page holds changes that are not saved yet (it has set the navigation guard). */
  dirty: boolean;
  /** A text field has focus, or a dialog or a menu is open. */
  interacting: boolean;
  /** What the last automatic reload remembered. */
  guard: LoopGuard | null;
  now: number;
}

/** "0.17.15+9f3c2ab", or "worker" when only a waiting service worker is known. */
export function autoUpdateTarget(latest: BuildInfo | null): string {
  return latest ? `${latest.version}+${latest.sha}` : 'worker';
}

/** True when this very version was already reloaded for a moment ago (also when the clock went backwards). */
export function loopBlocked(guard: LoopGuard | null, target: string, now: number): boolean {
  return guard !== null && guard.target === target && now - guard.at < LOOP_GUARD_MS;
}

/**
 * - `none`: nothing newer is known.
 * - `reload`: update now (a new visit or a return after a while, nothing in progress, not already tried).
 * - `banner`: a new version exists but the app must not reload by itself: the old prompt stays.
 */
export function decideAutoUpdate(i: AutoUpdateInput): AutoUpdateDecision {
  if (!i.available) return 'none';
  if (i.trigger === 'resume' && i.hiddenMs < AUTO_UPDATE_MIN_HIDDEN_MS) return 'banner';
  if (BUSY_ROUTES.has(i.route) || i.dirty || i.interacting) return 'banner';
  if (loopBlocked(i.guard, i.target, i.now)) return 'banner';
  return 'reload';
}

// ---------------------------------------------------------------------------------------------
// The loop guard lives in sessionStorage: it survives the reload it guards against, and ends with
// the tab. Storage can be missing or throw (private modes): then nothing is remembered, and the
// automatic reload is not done at all.

const GUARD_KEY = 'cookbook.autoUpdate';
const TARGET_RE = /^[A-Za-z0-9.+_-]{1,40}$/;

type GuardStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function parseLoopGuard(raw: string | null): LoopGuard | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    const { target, at } = v as Record<string, unknown>;
    if (typeof target !== 'string' || !TARGET_RE.test(target)) return null;
    if (typeof at !== 'number' || !Number.isFinite(at)) return null;
    return { target, at };
  } catch {
    return null;
  }
}

const sessionStore = (): GuardStorage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
};

export function readLoopGuard(storage: GuardStorage | null = sessionStore()): LoopGuard | null {
  try {
    return storage ? parseLoopGuard(storage.getItem(GUARD_KEY)) : null;
  } catch {
    return null;
  }
}

/** Remembers that the app is about to reload for `target`. False when that could not be stored. */
export function rememberAutoReload(target: string, now: number, storage: GuardStorage | null = sessionStore()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(GUARD_KEY, JSON.stringify({ target, at: now }));
    return true;
  } catch {
    return false;
  }
}
