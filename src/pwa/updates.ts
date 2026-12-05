import { useSyncExternalStore } from 'react';
import { CURRENT_BUILD, parseBuildInfo, sameBuild, type BuildInfo } from './version';

// "Check for an update" (PLAN.md §13ג, Phase 8a item 1). Reads /version.json past every cache and
// asks the service worker registration to look for a new worker. It never deletes a cache: the
// precache and the recipe-photo cache are what make the book work offline (TripAp wiped them).
// The new worker then waits (registerType: 'prompt'), so it never takes over mid-edit. PwaBanners
// offers "refresh", and useAutoUpdate takes it by itself when the app is opened or comes back
// after a while, but never on a page with unsaved work (autoUpdate.ts decides).

export type UpdateStatus = 'idle' | 'checking' | 'current' | 'available' | 'offline' | 'error' | 'updating';
export interface UpdateState {
  status: UpdateStatus;
  latest: BuildInfo | null;
}

export interface UpdateDeps {
  fetch: typeof fetch;
  getRegistration: () => Promise<ServiceWorkerRegistration | undefined>;
  reload?: () => void;
}

const defaultDeps = (): UpdateDeps => ({
  fetch: (...a) => fetch(...a),
  getRegistration: async () => (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : undefined),
  reload: () => window.location.reload(),
});

export async function checkForUpdate(deps: UpdateDeps = defaultDeps()): Promise<{ status: Exclude<UpdateStatus, 'idle' | 'checking' | 'updating'>; latest: BuildInfo | null }> {
  let latest: BuildInfo | null;
  try {
    const res = await deps.fetch('/version.json', { cache: 'no-store' });
    latest = res.ok ? parseBuildInfo(await res.json()) : null;
  } catch {
    return { status: 'offline', latest: null };
  }
  if (!latest) return { status: 'error', latest: null };
  if (sameBuild(latest, CURRENT_BUILD)) return { status: 'current', latest };
  try {
    // Only asks the browser to fetch sw.js again; the new worker waits for the person's "refresh".
    await (await deps.getRegistration())?.update();
  } catch {
    // Offline or no worker yet: the banner still offers a reload.
  }
  return { status: 'available', latest };
}

/**
 * Forces a hard refresh: activates any waiting service worker, clears workbox precaches
 * (preserving offline recipe photos), busts the browser HTTP cache for the document, and reloads.
 */
export async function hardRefresh(deps: UpdateDeps = defaultDeps()): Promise<void> {
  set({ ...state, status: 'updating' });
  try {
    const reg = await deps.getRegistration();
    if (reg) {
      try {
        await reg.update();
      } catch {
        // Ignore network errors during update check.
      }
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      try {
        await reg.unregister();
      } catch {
        // Ignore unregister errors.
      }
    }
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k !== 'recipe-photos')
          .map((k) => caches.delete(k).catch(() => false)),
      );
    }
    const docUrl = typeof window !== 'undefined' ? window.location.pathname || '/' : '/';
    await deps.fetch(docUrl, { cache: 'reload' }).catch(() => undefined);
  } catch {
    // Proceed to reload even if cache/SW cleanup partially failed.
  }
  (deps.reload ?? (() => window.location.reload()))();
}

// ---------------------------------------------------------------------------------------------
// A tiny store shared by the header (version + button) and the banner.

let state: UpdateState = { status: 'idle', latest: null };
const listeners = new Set<() => void>();
function set(next: UpdateState) {
  state = next;
  for (const l of listeners) l();
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

let running: Promise<void> | null = null;
export function runUpdateCheck(): Promise<void> {
  if (running) return running;
  set({ ...state, status: 'checking' });
  running = checkForUpdate()
    .then((r) => set({ status: r.status, latest: r.latest ?? state.latest }))
    .finally(() => {
      running = null;
    });
  return running;
}

let lastAuto = 0;
const nowMs = () => Date.now();
/** Checks again when the person comes back to the app's window (at most once a minute). */
export function watchForUpdates(): () => void {
  const onBack = () => {
    if (document.visibilityState !== 'visible') return;
    const now = nowMs();
    if (now - lastAuto < 60_000) return;
    lastAuto = now;
    void runUpdateCheck();
  };
  window.addEventListener('focus', onBack);
  document.addEventListener('visibilitychange', onBack);
  return () => {
    window.removeEventListener('focus', onBack);
    document.removeEventListener('visibilitychange', onBack);
  };
}
