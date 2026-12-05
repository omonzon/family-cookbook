import { useEffect, useRef, useState } from 'react';
import { isTextEntry } from '../components/textEntry';
import { hasNavigationGuard, parseRoute } from '../router';
import {
  AUTO_UPDATE_MIN_HIDDEN_MS,
  AUTO_UPDATE_WINDOW_MS,
  autoUpdateTarget,
  decideAutoUpdate,
  readLoopGuard,
  rememberAutoReload,
  type AutoUpdateTrigger,
} from './autoUpdate';
import { hardRefresh, runUpdateCheck, useUpdateState } from './updates';

// Takes a newer version by itself when the app is opened, or when the window comes back after
// being in the background for a minute or more, and the person is not in the middle of something
// (the decision is autoUpdate.ts). Otherwise nothing changes: PwaBanners keeps offering "רענון".
// registerType stays 'prompt', so the new service worker never takes over mid-edit: this hook
// asks for the refresh itself, at a safe moment.

interface Moment {
  trigger: AutoUpdateTrigger;
  hiddenMs: number;
  /** After this the moment is over: a version found later only gets the banner. */
  expiresAt: number;
}

/**
 * A text field with focus (unsent typing), an open dialog, or an open menu or panel (the settings
 * panel, the family menu, the filter: their buttons say `aria-expanded`): not a moment to reload.
 */
function isInteracting(): boolean {
  return isTextEntry(document.activeElement) || document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [aria-expanded="true"]') !== null;
}

export function useAutoUpdate({ needRefresh, updateServiceWorker }: { needRefresh: boolean; updateServiceWorker: (reloadPage?: boolean) => Promise<void> }): void {
  const update = useUpdateState();
  const moment = useRef<Moment | null>(null);
  const [returns, setReturns] = useState(0);

  // The same test PwaBanners uses to show the banner: a waiting worker, or (no worker controls this
  // tab) a newer version.json.
  const latest = update.status === 'available' ? update.latest : null;
  const controlled = typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
  const available = needRefresh || (latest !== null && !controlled);

  // Opening the app: look for a new version now (the focus listener only fires on later visits).
  useEffect(() => {
    moment.current = { trigger: 'open', hiddenMs: 0, expiresAt: Date.now() + AUTO_UPDATE_WINDOW_MS };
    void runUpdateCheck();
  }, []);

  // Coming back after a while in the background.
  useEffect(() => {
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null;
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt === null) return;
      const hiddenMs = Date.now() - hiddenAt;
      hiddenAt = null;
      if (hiddenMs < AUTO_UPDATE_MIN_HIDDEN_MS) return;
      moment.current = { trigger: 'resume', hiddenMs, expiresAt: Date.now() + AUTO_UPDATE_WINDOW_MS };
      setReturns((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  // Whenever something changes (a worker starts waiting, version.json answers, the window is back).
  useEffect(() => {
    const m = moment.current;
    if (!m) return;
    const now = Date.now();
    if (now > m.expiresAt) {
      moment.current = null;
      return;
    }
    if (document.visibilityState !== 'visible') return;
    const target = autoUpdateTarget(latest);
    const decision = decideAutoUpdate({
      available,
      target,
      trigger: m.trigger,
      hiddenMs: m.hiddenMs,
      route: parseRoute(window.location.hash).name,
      dirty: hasNavigationGuard(),
      interacting: isInteracting(),
      guard: readLoopGuard(),
      now,
    });
    if (decision === 'none') return; // nothing newer yet: the check may still answer inside the window
    moment.current = null;
    if (decision !== 'reload') return;
    if (!rememberAutoReload(target, now)) return; // no place to remember it: never risk a loop
    if (needRefresh) void updateServiceWorker(true);
    else void hardRefresh();
  }, [available, needRefresh, latest, returns, updateServiceWorker]);
}
