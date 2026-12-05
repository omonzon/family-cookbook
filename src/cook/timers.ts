/**
 * Multiple concurrent kitchen timers, persisted so a reload (or a phone that
 * went to sleep) continues correctly. Time is stored as an absolute `endsAt`;
 * nothing ticks in here. Callers pass `now` (ms since epoch) into every call, so
 * the store is deterministic and trivial to test. UI clocks come from `useNow`.
 */

export interface Timer {
  id: string;
  label: string;
  recipeId: string;
  stepId: string | null;
  durationMs: number;
  /** Absolute end time while running (also kept once done); null while paused. */
  endsAt: number | null;
  remainingMs: number;
  state: 'running' | 'paused' | 'done';
}

export interface TimerStartInput {
  label: string;
  recipeId: string;
  stepId: string | null;
  seconds: number;
}

export interface TimerStore {
  /** Timers as they are at `now`: finished ones are marked 'done' with 0 remaining. */
  list(now: number): Timer[];
  /** Returns the new timer id, or '' when refused (bad duration, or 20 timers already live). */
  start(t: TimerStartInput, now: number): string;
  pause(id: string, now: number): void;
  resume(id: string, now: number): void;
  /** Adds time. On a finished timer this restarts it for the added time. */
  add(id: string, seconds: number, now: number): void;
  cancel(id: string): void;
  /** Removes finished timers. `now` defaults to the real clock. */
  clearDone(now?: number): void;
  subscribe(cb: () => void): () => void;
  /** Changes only when stored timers change (not with time): safe for useSyncExternalStore. */
  snapshot(): string;
}

export const MAX_TIMERS = 20;
/** Longest timer accepted: 100 hours. */
export const MAX_TIMER_SECONDS = 100 * 3600;
const STORAGE_VERSION = 1;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export interface TimerStoreOptions {
  newId?: () => string;
}

function defaultNewId(): string {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return `tmr_${uuid}`;
  } catch {
    // fall through to the random id
  }
  return `tmr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Validates one stored entry; returns null when it is malformed. */
function readTimer(raw: unknown): Timer | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const { id, label, recipeId, stepId, durationMs, endsAt, remainingMs, state } = r;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof label !== 'string' || typeof recipeId !== 'string') return null;
  if (stepId !== null && typeof stepId !== 'string') return null;
  if (!isFiniteNumber(durationMs) || durationMs < 0) return null;
  if (state !== 'running' && state !== 'paused' && state !== 'done') return null;
  if (state === 'running') {
    if (!isFiniteNumber(endsAt) || !isFiniteNumber(remainingMs)) return null;
    return { id, label, recipeId, stepId, durationMs, endsAt, remainingMs, state };
  }
  if (!isFiniteNumber(remainingMs) || remainingMs < 0) return null;
  if (endsAt !== null && !isFiniteNumber(endsAt)) return null;
  return {
    id,
    label,
    recipeId,
    stepId,
    durationMs,
    endsAt: state === 'paused' ? null : endsAt,
    remainingMs: state === 'done' ? 0 : remainingMs,
    state,
  };
}

function load(storage: StorageLike | null, key: string): Timer[] {
  if (!storage) return [];
  try {
    const text = storage.getItem(key);
    if (!text) return [];
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) return [];
    const obj = parsed as { v?: unknown; timers?: unknown };
    if (obj.v !== STORAGE_VERSION || !Array.isArray(obj.timers)) return [];
    const seen = new Set<string>();
    const out: Timer[] = [];
    for (const entry of obj.timers as unknown[]) {
      const t = readTimer(entry);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
      if (out.length >= MAX_TIMERS) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** The timer as it is at `now` (does not mutate). */
function derive(t: Timer, now: number): Timer {
  if (t.state === 'running') {
    const endsAt = t.endsAt ?? now;
    if (endsAt <= now) return { ...t, endsAt, state: 'done', remainingMs: 0 };
    return { ...t, remainingMs: endsAt - now };
  }
  if (t.state === 'done') return { ...t, remainingMs: 0 };
  return t;
}

export function createTimerStore(
  storage: StorageLike | null,
  key = 'cookbook.timers',
  options: TimerStoreOptions = {},
): TimerStore {
  const newId = options.newId ?? defaultNewId;
  let timers: Timer[] = load(storage, key);
  let snap = JSON.stringify(timers);
  const listeners = new Set<() => void>();

  const commit = (next: Timer[]) => {
    timers = next;
    snap = JSON.stringify(timers);
    if (storage) {
      try {
        storage.setItem(key, JSON.stringify({ v: STORAGE_VERSION, timers }));
      } catch {
        // private mode / quota: keep working in memory
      }
    }
    for (const cb of [...listeners]) {
      try {
        cb();
      } catch {
        // a broken subscriber must not break the others
      }
    }
  };

  const replace = (id: string, fn: (t: Timer) => Timer | null) => {
    const i = timers.findIndex((t) => t.id === id);
    const current = timers[i];
    if (current === undefined) return;
    const updated = fn(current);
    if (updated === null) return;
    const next = timers.slice();
    next[i] = updated;
    commit(next);
  };

  const validSeconds = (s: number) => Number.isFinite(s) && s > 0 && s <= MAX_TIMER_SECONDS;

  return {
    list(now) {
      return timers.map((t) => derive(t, now));
    },

    start(input, now) {
      if (!validSeconds(input.seconds)) return '';
      let base = timers;
      if (base.length >= MAX_TIMERS) {
        // Make room by dropping the oldest finished timers; never drop a live one.
        const live = base.filter((t) => derive(t, now).state !== 'done');
        const finished = base.length - live.length;
        if (finished === 0) return '';
        const dropCount = base.length - MAX_TIMERS + 1;
        const toDrop = new Set(
          base
            .filter((t) => derive(t, now).state === 'done')
            .slice(0, dropCount)
            .map((t) => t.id),
        );
        base = base.filter((t) => !toDrop.has(t.id));
        if (base.length >= MAX_TIMERS) return '';
      }
      const durationMs = Math.round(input.seconds * 1000);
      let id = newId();
      while (base.some((t) => t.id === id)) id = newId();
      const timer: Timer = {
        id,
        label: input.label,
        recipeId: input.recipeId,
        stepId: input.stepId,
        durationMs,
        endsAt: now + durationMs,
        remainingMs: durationMs,
        state: 'running',
      };
      commit([...base, timer]);
      return id;
    },

    pause(id, now) {
      replace(id, (t) => {
        const d = derive(t, now);
        if (d.state !== 'running') return null;
        return { ...t, state: 'paused', endsAt: null, remainingMs: d.remainingMs };
      });
    },

    resume(id, now) {
      replace(id, (t) => {
        if (t.state !== 'paused') return null;
        return { ...t, state: 'running', endsAt: now + t.remainingMs };
      });
    },

    add(id, seconds, now) {
      if (!validSeconds(seconds)) return;
      const ms = Math.round(seconds * 1000);
      replace(id, (t) => {
        const d = derive(t, now);
        if (d.state === 'done') {
          return { ...t, state: 'running', durationMs: ms, endsAt: now + ms, remainingMs: ms };
        }
        if (d.state === 'paused') {
          return { ...t, durationMs: t.durationMs + ms, remainingMs: t.remainingMs + ms };
        }
        return { ...t, durationMs: t.durationMs + ms, endsAt: (t.endsAt ?? now) + ms };
      });
    },

    cancel(id) {
      if (!timers.some((t) => t.id === id)) return;
      commit(timers.filter((t) => t.id !== id));
    },

    clearDone(now = Date.now()) {
      const next = timers.filter((t) => derive(t, now).state !== 'done');
      if (next.length !== timers.length) commit(next);
    },

    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    snapshot() {
      return snap;
    },
  };
}

/** "4:05", "1:02:03". Partial seconds round up so a live timer never shows 0:00. */
export function formatRemaining(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s < 10 ? `0${s}` : String(s);
  if (h > 0) return `${h}:${m < 10 ? `0${m}` : m}:${ss}`;
  return `${m}:${ss}`;
}
