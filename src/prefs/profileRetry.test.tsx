import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// useProfileSync re-attaches the users/{uid} listener after an error: backoff 2.5 s -> 60 s,
// reset on success, and not at all after errors a retry cannot fix (a removed or signed-out
// account). The shell keeps the cached profile either way.

type Listener = { next: (snap: unknown) => void; error: (e: unknown) => void; stopped: boolean };
const listeners: Listener[] = [];
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    doc: () => ({ path: 'users/u' }),
    onSnapshot: (_ref: unknown, next: Listener['next'], error: Listener['error']) => {
      const l: Listener = { next, error, stopped: false };
      listeners.push(l);
      return () => {
        l.stopped = true;
      };
    },
  };
});
const publishProfile = vi.fn();
vi.mock('./profileStore', () => ({ publishProfile: (...a: unknown[]) => publishProfile(...a) }));

const { useProfileSync } = await import('./profile');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UID = 'uNewbie000000000000000000001';
const err = (code: string) => ({ code, name: 'FirebaseError', message: code });
const profileSnap = (theme: string) => ({ data: () => ({ theme }) });

function Probe({ uid }: { uid: string | null }) {
  useProfileSync(uid);
  return null;
}

let root: Root;
beforeEach(() => {
  localStorage.clear();
  listeners.length = 0;
  publishProfile.mockClear();
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useProfileSync retry policy', () => {
  it('transient errors re-attach with growing delays, capped at 60 s', () => {
    act(() => root.render(createElement(Probe, { uid: UID })));
    const waits = [2500, 5000, 10_000, 20_000, 40_000, 60_000, 60_000];
    waits.forEach((wait, i) => {
      act(() => listeners[i]?.error(err('unavailable')));
      expect(listeners[i]?.stopped).toBe(true);
      act(() => vi.advanceTimersByTime(wait - 1));
      expect(listeners).toHaveLength(i + 1);
      act(() => vi.advanceTimersByTime(1));
      expect(listeners).toHaveLength(i + 2);
    });
  });

  it('permission-denied is not retried, and the cached profile stays on screen', () => {
    act(() => root.render(createElement(Probe, { uid: UID })));
    act(() => listeners[0]?.error(err('permission-denied')));
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(listeners).toHaveLength(1);
    expect(publishProfile).toHaveBeenCalledWith(UID, {});
  });

  it('unauthenticated, invalid-argument and not-found are not retried', () => {
    for (const code of ['unauthenticated', 'invalid-argument', 'not-found']) {
      listeners.length = 0;
      act(() => root.render(createElement(Probe, { uid: null })));
      act(() => root.render(createElement(Probe, { uid: `${UID}-${code}` })));
      act(() => listeners[0]?.error(err(code)));
      act(() => vi.advanceTimersByTime(5 * 60_000));
      expect(listeners).toHaveLength(1);
    }
  });

  it('a success resets the backoff to 2.5 s', () => {
    act(() => root.render(createElement(Probe, { uid: UID })));
    act(() => listeners[0]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(2500));
    act(() => listeners[1]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(5000));
    expect(listeners).toHaveLength(3);
    act(() => listeners[2]?.next(profileSnap('dark')));
    act(() => listeners[2]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(2500));
    expect(listeners).toHaveLength(4);
  });

  it('signing out cancels a pending retry', () => {
    act(() => root.render(createElement(Probe, { uid: UID })));
    act(() => listeners[0]?.error(err('unavailable')));
    act(() => root.render(createElement(Probe, { uid: null })));
    act(() => vi.advanceTimersByTime(60_000));
    expect(listeners).toHaveLength(1);
  });
});
