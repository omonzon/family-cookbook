/**
 * Keeps the screen on while cooking (Screen Wake Lock API).
 *
 * The browser drops the lock when the tab is hidden, so while the lock is still
 * wanted we take it again as soon as the page is visible. Unsupported browsers
 * and rejected requests (low battery, no permission) are reported, never thrown.
 */

export type WakeLockResult = 'active' | 'unsupported' | 'denied';
export type WakeLockState = 'inactive' | WakeLockResult;

interface SentinelLike {
  release(): Promise<void> | void;
  addEventListener?(type: 'release', listener: () => void): void;
  removeEventListener?(type: 'release', listener: () => void): void;
}

interface NavigatorLike {
  wakeLock?: { request(type: 'screen'): Promise<SentinelLike> };
}

interface DocumentLike {
  visibilityState?: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface WakeLockEnv {
  navigator?: NavigatorLike;
  document?: DocumentLike;
}

export interface WakeLock {
  /** Wants the lock: acquires it now and keeps re-acquiring until `release()`. */
  request(): Promise<WakeLockResult>;
  release(): void;
  readonly state: WakeLockState;
}

export function createWakeLock(env: WakeLockEnv = {}): WakeLock {
  const getNav = (): NavigatorLike | undefined =>
    env.navigator ?? (typeof navigator === 'undefined' ? undefined : (navigator as unknown as NavigatorLike));
  const getDoc = (): DocumentLike | undefined =>
    env.document ?? (typeof document === 'undefined' ? undefined : (document as unknown as DocumentLike));

  let state: WakeLockState = 'inactive';
  let wanted = false;
  let sentinel: SentinelLike | null = null;
  let pending: Promise<WakeLockResult> | null = null;
  let listening: DocumentLike | null = null;

  const onRelease = () => {
    // The browser took the lock away (tab hidden, battery saver...).
    sentinel = null;
    if (state === 'active') state = 'inactive';
  };

  const safeRelease = (s: SentinelLike) => {
    try {
      s.removeEventListener?.('release', onRelease);
      const r = s.release();
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => undefined);
    } catch {
      // already released or broken: nothing to do
    }
  };

  const acquire = (): Promise<WakeLockResult> => {
    if (sentinel) return Promise.resolve('active');
    if (pending) return pending;
    const lock = getNav()?.wakeLock;
    if (!lock || typeof lock.request !== 'function') {
      state = 'unsupported';
      return Promise.resolve('unsupported');
    }
    let p: Promise<SentinelLike>;
    try {
      p = lock.request('screen');
    } catch {
      state = 'denied';
      return Promise.resolve('denied');
    }
    const attempt: Promise<WakeLockResult> = p.then(
      (s): WakeLockResult => {
        pending = null;
        if (!wanted) {
          // release() was called while the request was in flight
          safeRelease(s);
          state = 'inactive';
          return 'denied';
        }
        sentinel = s;
        s.addEventListener?.('release', onRelease);
        state = 'active';
        return 'active';
      },
      (): WakeLockResult => {
        pending = null;
        state = 'denied';
        return 'denied';
      },
    );
    pending = attempt;
    return attempt;
  };

  const onVisibility = () => {
    const doc = getDoc();
    if (wanted && !sentinel && doc?.visibilityState === 'visible') void acquire();
  };

  return {
    request() {
      wanted = true;
      const doc = getDoc();
      if (doc && listening !== doc) {
        listening?.removeEventListener('visibilitychange', onVisibility);
        doc.addEventListener('visibilitychange', onVisibility);
        listening = doc;
      }
      return acquire();
    },

    release() {
      wanted = false;
      if (listening) {
        listening.removeEventListener('visibilitychange', onVisibility);
        listening = null;
      }
      if (sentinel) {
        const s = sentinel;
        sentinel = null;
        safeRelease(s);
      }
      if (state !== 'unsupported') state = 'inactive';
    },

    get state() {
      return state;
    },
  };
}
