import { useSyncExternalStore } from 'react';

// UX C3: one small store for the bars at the bottom of the screen ("המתכון עבר לסל המחזור" with an
// undo, "השמירה נכשלה…" with a way back). A module-level store, so a bar outlives the page that
// raised it: the editor navigates away the moment it starts saving, and its error must still show.

export interface ToastAction {
  label: string;
  /** A link (the error bar's way back to the editor) ... */
  href?: string;
  /** ... or a button (undo). Choosing either closes the bar. */
  onClick?: () => void;
}

export interface ToastInput {
  message: string;
  tone?: 'info' | 'error';
  /** How long it stays, in ms; null = until it is closed (errors). Default 8000. */
  durationMs?: number | null;
  action?: ToastAction;
  /** A bar with the same key replaces the earlier one (and restarts its time). */
  key?: string;
  /**
   * `toastEpoch()` as it was when the action that raises this bar began. A late answer (a refused write,
   * a restore) that arrives after a sign-out is for a person who is gone: the bar is dropped, not shown to the next one.
   */
  epoch?: number;
}

export interface Toast {
  id: string;
  key: string | null;
  message: string;
  tone: 'info' | 'error';
  durationMs: number | null;
  action: ToastAction | null;
}

const DEFAULT_MS = 8000;
const MAX_TOASTS = 3;

let toasts: readonly Toast[] = [];
let counter = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function publish(next: readonly Toast[]): void {
  toasts = next;
  for (const cb of listeners) cb();
}

function stopTimer(id: string): void {
  const t = timers.get(id);
  if (t !== undefined) clearTimeout(t);
  timers.delete(id);
}

function startTimer(t: Toast): void {
  stopTimer(t.id);
  if (t.durationMs === null) return;
  timers.set(t.id, setTimeout(() => dismissToast(t.id), t.durationMs));
}

/** Changes whenever the bars are cleared for a new person (`resetToasts`). */
let epoch = 0;
export function toastEpoch(): number {
  return epoch;
}

/** Returns the new bar's id, or '' when it was raised for an earlier epoch (see `ToastInput.epoch`) and so not shown. */
export function showToast(input: ToastInput): string {
  if (input.epoch !== undefined && input.epoch !== epoch) return '';
  counter += 1;
  const toast: Toast = {
    id: `toast-${counter}`,
    key: input.key ?? null,
    message: input.message,
    tone: input.tone ?? 'info',
    durationMs: input.durationMs === undefined ? DEFAULT_MS : input.durationMs,
    action: input.action ?? null,
  };
  let next = toasts.filter((t) => {
    const replaced = toast.key !== null && t.key === toast.key;
    if (replaced) stopTimer(t.id);
    return !replaced;
  });
  next = [...next, toast];
  // At most three: the oldest transient bar goes first, then the oldest error; never the bar that is arriving.
  while (next.length > MAX_TOASTS) {
    const drop = next.find((t) => t !== toast && t.durationMs !== null) ?? next.find((t) => t !== toast);
    if (!drop) break;
    stopTimer(drop.id);
    next = next.filter((t) => t !== drop);
  }
  publish(next);
  startTimer(toast);
  return toast.id;
}

export function dismissToast(id: string): void {
  stopTimer(id);
  if (toasts.some((t) => t.id === id)) publish(toasts.filter((t) => t.id !== id));
}

/** Hover or focus: the bar stays as long as it is being used. */
export function pauseToast(id: string): void {
  stopTimer(id);
}

/** Pointer and focus gone: the full time starts again. */
export function resumeToast(id: string): void {
  const t = toasts.find((x) => x.id === id);
  if (t) startTimer(t);
}

export function toastSnapshot(): readonly Toast[] {
  return toasts;
}

/** Closes every bar for good (sign-out, account deletion, another person signing in) and starts a new epoch; also for tests. */
export function resetToasts(): void {
  epoch += 1;
  for (const id of [...timers.keys()]) stopTimer(id);
  publish([]);
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useToasts(): readonly Toast[] {
  return useSyncExternalStore(subscribe, toastSnapshot, toastSnapshot);
}
