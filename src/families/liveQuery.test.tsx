import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ui-1113: the local snapshot copy is only a stand-in until Firestore answers. Once the listener
// has delivered data, a later listener error must keep that (newer) data rather than fall back to
// the snapshot, which can be older (a localStorage write that failed, another tab, an old visit).

type Listener = { next: (snap: unknown) => void; error: (e: unknown) => void };
const listeners: Listener[] = [];
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../auth/service', () => ({ normalizeEmail: (e: string) => e.trim().toLowerCase() }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    onSnapshot: (_q: unknown, _opts: unknown, next: Listener['next'], error: Listener['error']) => {
      listeners.push({ next, error });
      return () => {};
    },
  };
});
const { useLiveQuery } = await import('./hooks');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Row {
  id: string;
  title: string;
}
const snapshotOf = (rows: Row[]) => ({
  docs: rows.map((r) => ({ id: r.id, data: () => ({ title: r.title }), ref: { path: `families/f/recipes/${r.id}` }, metadata: { hasPendingWrites: false } })),
});

let host: HTMLDivElement;
let root: Root;
let seen: string[] = [];
beforeEach(() => {
  listeners.length = 0;
  seen = [];
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

function Probe({ cached }: { cached: Row[] }) {
  const live = useLiveQuery<Row>(
    'fAvraham000000000001',
    () => ({}) as never,
    (id, d) => ({ id, title: String(d.title) }),
    false,
    { initial: () => cached, onData: () => {} },
  );
  seen.push(live.status === 'ready' ? live.data.map((r) => r.title).join('|') : live.status);
  return null;
}

describe('useLiveQuery with a local snapshot', () => {
  it('starts from the snapshot, then shows what Firestore says', () => {
    act(() => root.render(createElement(Probe, { cached: [{ id: 'r1', title: 'קובה סלק של סבתא' }] })));
    expect(seen.at(-1)).toBe('קובה סלק של סבתא');
    act(() => listeners[0]?.next(snapshotOf([{ id: 'r1', title: 'קובה סלק של סבתא נעימה' }])));
    expect(seen.at(-1)).toBe('קובה סלק של סבתא נעימה');
  });

  it('a listener error after live data keeps the live data, never the older snapshot', () => {
    act(() => root.render(createElement(Probe, { cached: [{ id: 'r1', title: 'קובה סלק של סבתא' }] })));
    act(() => listeners[0]?.next(snapshotOf([{ id: 'r1', title: 'קובה סלק של סבתא נעימה' }])));
    act(() => listeners[0]?.error({ code: 'unavailable', name: 'FirebaseError', message: 'offline' }));
    expect(seen.at(-1)).toBe('קובה סלק של סבתא נעימה');
  });

  it('a listener error before any live data falls back to the snapshot', () => {
    act(() => root.render(createElement(Probe, { cached: [{ id: 'r1', title: 'מרק עוף' }] })));
    act(() => listeners[0]?.error({ code: 'resource-exhausted', name: 'FirebaseError', message: 'quota' }));
    expect(seen.at(-1)).toBe('מרק עוף');
  });
});

// Retry policy: backoff 2.5 s -> 60 s (jittered), none after errors a retry cannot fix, and the
// backoff starts over after a success or when the key (the open book) changes.
describe('useLiveQuery retry policy', () => {
  const err = (code: string) => ({ code, name: 'FirebaseError', message: code });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function ProbeKey({ k }: { k: string | null }) {
    useLiveQuery<Row>(k, () => ({}) as never, (id, d) => ({ id, title: String(d.title) }));
    return null;
  }

  it('transient errors retry with growing delays, capped at 60 s', () => {
    act(() => root.render(createElement(ProbeKey, { k: 'fAvraham000000000001' })));
    expect(listeners).toHaveLength(1);
    const waits = [2500, 5000, 10_000, 20_000, 40_000, 60_000, 60_000];
    waits.forEach((wait, i) => {
      act(() => listeners[i]?.error(err('unavailable')));
      act(() => vi.advanceTimersByTime(wait - 1));
      expect(listeners).toHaveLength(i + 1); // not yet
      act(() => vi.advanceTimersByTime(1));
      expect(listeners).toHaveLength(i + 2);
    });
  });

  it('permission-denied (removed from the book) is never retried', () => {
    act(() => root.render(createElement(ProbeKey, { k: 'fAvraham000000000001' })));
    act(() => listeners[0]?.error(err('permission-denied')));
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(listeners).toHaveLength(1);
  });

  it('unauthenticated, invalid-argument and not-found are not retried either', () => {
    for (const code of ['unauthenticated', 'invalid-argument', 'not-found']) {
      listeners.length = 0;
      act(() => root.render(createElement(ProbeKey, { k: `fKey${code}` })));
      act(() => listeners[0]?.error(err(code)));
      act(() => vi.advanceTimersByTime(5 * 60_000));
      expect(listeners).toHaveLength(1);
    }
  });

  it('a success resets the backoff to 2.5 s', () => {
    act(() => root.render(createElement(ProbeKey, { k: 'fAvraham000000000001' })));
    act(() => listeners[0]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(2500));
    act(() => listeners[1]?.error(err('deadline-exceeded')));
    act(() => vi.advanceTimersByTime(5000));
    expect(listeners).toHaveLength(3);
    act(() => listeners[2]?.next(snapshotOf([{ id: 'r1', title: 'מרק עוף' }])));
    act(() => listeners[2]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(2500));
    expect(listeners).toHaveLength(4);
  });

  it('switching book resubscribes at once, drops the old timer and starts the backoff over', () => {
    act(() => root.render(createElement(ProbeKey, { k: 'fOldBook000000000001' })));
    act(() => listeners[0]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(2500));
    act(() => listeners[1]?.error(err('unavailable'))); // second failure: next wait would be 5 s
    act(() => root.render(createElement(ProbeKey, { k: 'fNewBook000000000002' })));
    expect(listeners).toHaveLength(3); // new book, subscribed right away
    act(() => vi.advanceTimersByTime(60_000));
    expect(listeners).toHaveLength(3); // the old book's timer did not fire
    act(() => listeners[2]?.error(err('unavailable')));
    act(() => vi.advanceTimersByTime(2500)); // first delay again, not 5 s
    expect(listeners).toHaveLength(4);
  });

  it('switching back to a book that was refused starts a fresh subscription', () => {
    act(() => root.render(createElement(ProbeKey, { k: 'fBookA0000000000001' })));
    act(() => listeners[0]?.error(err('permission-denied')));
    act(() => root.render(createElement(ProbeKey, { k: 'fBookB0000000000002' })));
    act(() => root.render(createElement(ProbeKey, { k: 'fBookA0000000000001' })));
    expect(listeners).toHaveLength(3);
  });

  it('an error with no code (network) is retried', () => {
    act(() => root.render(createElement(ProbeKey, { k: 'fAvraham000000000001' })));
    act(() => listeners[0]?.error(new TypeError('Failed to fetch')));
    act(() => vi.advanceTimersByTime(2500));
    expect(listeners).toHaveLength(2);
  });
});
