import { describe, expect, it, vi } from 'vitest';
import { createTimerStore, formatRemaining, type TimerStore } from './timers';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
  };
}

function idGen() {
  let n = 0;
  return () => `tmr_${++n}`;
}

const T0 = 1_700_000_000_000;
const spec = { label: '40 דק׳', recipeId: 'rcp_Xk3Qz9', stepId: 'stp_a1B2c3' as string | null, seconds: 2400 };

function makeStore(storage = fakeStorage()) {
  const store = createTimerStore(storage, 'cookbook.timers', { newId: idGen() });
  return { store, storage };
}

describe('formatRemaining', () => {
  it.each([
    [245_000, '4:05'],
    [3_723_000, '1:02:03'],
    [0, '0:00'],
    [-5000, '0:00'],
    [59_000, '0:59'],
    [60_000, '1:00'],
    [600_000, '10:00'],
    [3_600_000, '1:00:00'],
    [100 * 3_600_000, '100:00:00'],
    [1, '0:01'], // partial seconds round up so a live timer never shows 0:00
    [999, '0:01'],
    [1001, '0:02'],
    [Number.NaN, '0:00'],
    [Number.POSITIVE_INFINITY, '0:00'],
  ])('%d ms -> %s', (ms, text) => {
    expect(formatRemaining(ms)).toBe(text);
  });
});

describe('timer store: lifecycle', () => {
  it('starts empty', () => {
    expect(makeStore().store.list(T0)).toEqual([]);
  });

  it('start creates a running timer with an absolute endsAt', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    expect(id).toBe('tmr_1');
    expect(store.list(T0)).toEqual([
      {
        id,
        label: '40 דק׳',
        recipeId: 'rcp_Xk3Qz9',
        stepId: 'stp_a1B2c3',
        durationMs: 2_400_000,
        endsAt: T0 + 2_400_000,
        remainingMs: 2_400_000,
        state: 'running',
      },
    ]);
  });

  it('remaining counts down with now and turns done at zero', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    expect(store.list(T0 + 1_000_000)[0]).toMatchObject({ id, state: 'running', remainingMs: 1_400_000 });
    expect(store.list(T0 + 2_399_999)[0]).toMatchObject({ state: 'running', remainingMs: 1 });
    expect(store.list(T0 + 2_400_000)[0]).toMatchObject({ state: 'done', remainingMs: 0 });
    expect(store.list(T0 + 9_999_999_999)[0]).toMatchObject({ state: 'done', remainingMs: 0 });
  });

  it('allows a stepless timer', () => {
    const { store } = makeStore();
    store.start({ ...spec, stepId: null }, T0);
    expect(store.list(T0)[0]?.stepId).toBeNull();
  });

  it('pause freezes the remaining time and resume continues from it', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    store.pause(id, T0 + 400_000);
    expect(store.list(T0 + 400_000)[0]).toMatchObject({ state: 'paused', endsAt: null, remainingMs: 2_000_000 });
    // time passing while paused changes nothing
    expect(store.list(T0 + 99_000_000)[0]).toMatchObject({ state: 'paused', remainingMs: 2_000_000 });
    store.resume(id, T0 + 1_000_000);
    expect(store.list(T0 + 1_000_000)[0]).toMatchObject({
      state: 'running',
      endsAt: T0 + 3_000_000,
      remainingMs: 2_000_000,
    });
  });

  it('pause on a timer that already finished does not resurrect it', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    store.pause(id, T0 + 5_000_000);
    expect(store.list(T0 + 5_000_000)[0]).toMatchObject({ state: 'done', remainingMs: 0 });
  });

  it('resume on a running or unknown timer is a no-op', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    store.resume(id, T0 + 1000);
    store.resume('nope', T0);
    expect(store.list(T0 + 1000)[0]).toMatchObject({ state: 'running', endsAt: T0 + 2_400_000 });
  });

  it('add extends a running timer', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    store.add(id, 60, T0 + 1000);
    expect(store.list(T0 + 1000)[0]).toMatchObject({
      endsAt: T0 + 2_460_000,
      remainingMs: 2_459_000,
      durationMs: 2_460_000,
    });
  });

  it('add extends a paused timer', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    store.pause(id, T0 + 400_000);
    store.add(id, 120, T0 + 500_000);
    expect(store.list(T0 + 500_000)[0]).toMatchObject({ state: 'paused', remainingMs: 2_120_000, durationMs: 2_520_000 });
  });

  it('add on a finished timer restarts it for the added time', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    const later = T0 + 3_000_000;
    store.add(id, 60, later);
    expect(store.list(later)[0]).toMatchObject({
      state: 'running',
      endsAt: later + 60_000,
      remainingMs: 60_000,
      durationMs: 60_000,
    });
  });

  it('add ignores non-positive or non-finite seconds', () => {
    const { store } = makeStore();
    const id = store.start(spec, T0);
    store.add(id, 0, T0);
    store.add(id, -30, T0);
    store.add(id, Number.NaN, T0);
    expect(store.list(T0)[0]?.endsAt).toBe(T0 + 2_400_000);
  });

  it('cancel removes one timer', () => {
    const { store } = makeStore();
    const a = store.start(spec, T0);
    const b = store.start({ ...spec, label: 'שעה', seconds: 3600 }, T0);
    store.cancel(a);
    expect(store.list(T0).map((t) => t.id)).toEqual([b]);
    store.cancel('missing');
    expect(store.list(T0)).toHaveLength(1);
  });

  it('keeps several concurrent timers independent', () => {
    const { store } = makeStore();
    const a = store.start({ ...spec, seconds: 60 }, T0);
    const b = store.start({ ...spec, label: 'שעה', seconds: 3600 }, T0);
    const at = T0 + 90_000;
    const [ta, tb] = store.list(at);
    expect(ta).toMatchObject({ id: a, state: 'done' });
    expect(tb).toMatchObject({ id: b, state: 'running', remainingMs: 3_510_000 });
  });

  it('clearDone drops finished timers only', () => {
    const { store } = makeStore();
    store.start({ ...spec, seconds: 60 }, T0);
    const slow = store.start({ ...spec, seconds: 3600 }, T0);
    const paused = store.start({ ...spec, seconds: 30 }, T0);
    store.pause(paused, T0 + 1000);
    store.clearDone(T0 + 120_000);
    expect(store.list(T0 + 120_000).map((t) => t.id)).toEqual([slow, paused]);
  });

  it('clearDone defaults to the real clock', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(T0);
      const { store } = makeStore();
      store.start({ ...spec, seconds: 10 }, T0 - 60_000);
      store.clearDone();
      expect(store.list(T0)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects empty or absurd durations', () => {
    const { store } = makeStore();
    expect(store.start({ ...spec, seconds: 0 }, T0)).toBe('');
    expect(store.start({ ...spec, seconds: -5 }, T0)).toBe('');
    expect(store.start({ ...spec, seconds: Number.NaN }, T0)).toBe('');
    expect(store.start({ ...spec, seconds: 1e9 }, T0)).toBe('');
    expect(store.list(T0)).toEqual([]);
  });

  it('works with long and RTL labels', () => {
    const { store } = makeStore();
    const label = 'כ'.repeat(5000);
    store.start({ ...spec, label }, T0);
    expect(store.list(T0)[0]?.label.length).toBeGreaterThan(0);
  });
});

describe('timer store: the 20 timer limit', () => {
  it('refuses a 21st live timer', () => {
    const { store } = makeStore();
    for (let i = 0; i < 20; i++) expect(store.start(spec, T0)).not.toBe('');
    expect(store.start(spec, T0)).toBe('');
    expect(store.list(T0)).toHaveLength(20);
  });

  it('makes room by dropping the oldest finished timers', () => {
    const { store } = makeStore();
    const first = store.start({ ...spec, seconds: 1 }, T0);
    for (let i = 0; i < 19; i++) store.start(spec, T0);
    const later = T0 + 5000;
    const id = store.start(spec, later);
    expect(id).not.toBe('');
    const ids = store.list(later).map((t) => t.id);
    expect(ids).toHaveLength(20);
    expect(ids).not.toContain(first);
    expect(ids).toContain(id);
  });

  it('caps what is loaded from storage', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      id: `x${i}`,
      label: 'a',
      recipeId: 'r',
      stepId: null,
      durationMs: 1000,
      endsAt: T0 + 1000,
      remainingMs: 1000,
      state: 'running',
    }));
    const storage = fakeStorage({ 'cookbook.timers': JSON.stringify({ v: 1, timers: many }) });
    expect(createTimerStore(storage).list(T0)).toHaveLength(20);
  });
});

describe('timer store: persistence', () => {
  it('writes to storage under the key on every change', () => {
    const { store, storage } = makeStore();
    expect(storage.data.size).toBe(0);
    store.start(spec, T0);
    expect(storage.data.has('cookbook.timers')).toBe(true);
  });

  it('a reload (new store, same storage) continues with absolute time', () => {
    const storage = fakeStorage();
    const a = createTimerStore(storage, 'cookbook.timers', { newId: idGen() });
    const id = a.start(spec, T0);
    const paused = a.start({ ...spec, seconds: 600 }, T0);
    a.pause(paused, T0 + 100_000);

    const b = createTimerStore(storage);
    const at = T0 + 1_000_000; // "the page was closed for a while"
    const list = b.list(at);
    expect(list.find((t) => t.id === id)).toMatchObject({ state: 'running', remainingMs: 1_400_000 });
    expect(list.find((t) => t.id === paused)).toMatchObject({ state: 'paused', remainingMs: 500_000 });
    expect(b.list(T0 + 3_000_000).find((t) => t.id === id)).toMatchObject({ state: 'done', remainingMs: 0 });
  });

  it('uses a custom key', () => {
    const storage = fakeStorage();
    createTimerStore(storage, 'other.key', { newId: idGen() }).start(spec, T0);
    expect([...storage.data.keys()]).toEqual(['other.key']);
  });

  it.each([
    ['not json', '{{{'],
    ['json null', 'null'],
    ['a number', '42'],
    ['wrong shape', JSON.stringify({ v: 1, timers: 'nope' })],
    ['empty string', ''],
    ['unknown version', JSON.stringify({ v: 99, timers: [] })],
  ])('corrupt storage (%s) gives an empty list', (_name, raw) => {
    const storage = fakeStorage({ 'cookbook.timers': raw });
    const store = createTimerStore(storage);
    expect(store.list(T0)).toEqual([]);
    // and the store still works afterwards
    expect(store.start(spec, T0)).not.toBe('');
  });

  it('drops malformed entries but keeps valid ones', () => {
    const good = {
      id: 'ok',
      label: 'שעה',
      recipeId: 'r1',
      stepId: null,
      durationMs: 3_600_000,
      endsAt: T0 + 3_600_000,
      remainingMs: 3_600_000,
      state: 'running',
    };
    const bad = [
      { ...good, id: 5 },
      { ...good, id: 'b2', state: 'exploded' },
      { ...good, id: 'b3', durationMs: 'x' },
      { ...good, id: 'b4', endsAt: 'soon' },
      { ...good, id: 'b5', state: 'running', endsAt: null },
      { ...good, id: 'b6', remainingMs: Number.NaN },
      null,
      'str',
      { ...good }, // duplicate id of the good one
    ];
    const storage = fakeStorage({ 'cookbook.timers': JSON.stringify({ v: 1, timers: [good, ...bad] }) });
    expect(createTimerStore(storage).list(T0).map((t) => t.id)).toEqual(['ok']);
  });

  it('works with no storage at all', () => {
    const store = createTimerStore(null);
    const id = store.start(spec, T0);
    expect(store.list(T0)).toHaveLength(1);
    store.cancel(id);
    expect(store.list(T0)).toEqual([]);
  });

  it('survives storage that throws on read and write (private mode, quota)', () => {
    const storage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const store = createTimerStore(storage);
    expect(store.list(T0)).toEqual([]);
    expect(() => store.start(spec, T0)).not.toThrow();
    expect(store.list(T0)).toHaveLength(1);
  });
});

describe('timer store: subscribe and snapshot', () => {
  function counter(store: TimerStore) {
    const cb = vi.fn();
    const off = store.subscribe(cb);
    return { cb, off };
  }

  it('notifies on every mutation and not on reads', () => {
    const { store } = makeStore();
    const { cb } = counter(store);
    const id = store.start(spec, T0);
    expect(cb).toHaveBeenCalledTimes(1);
    store.list(T0 + 1000);
    expect(cb).toHaveBeenCalledTimes(1);
    store.pause(id, T0 + 1000);
    store.resume(id, T0 + 2000);
    store.add(id, 10, T0 + 3000);
    store.cancel(id);
    expect(cb).toHaveBeenCalledTimes(5);
  });

  it('does not notify for no-ops', () => {
    const { store } = makeStore();
    const { cb } = counter(store);
    store.cancel('nope');
    store.pause('nope', T0);
    store.resume('nope', T0);
    store.add('nope', 5, T0);
    store.clearDone(T0);
    expect(cb).not.toHaveBeenCalled();
  });

  it('unsubscribe stops notifications', () => {
    const { store } = makeStore();
    const { cb, off } = counter(store);
    off();
    off();
    store.start(spec, T0);
    expect(cb).not.toHaveBeenCalled();
  });

  it('snapshot is a stable string until something changes', () => {
    const { store } = makeStore();
    const s0 = store.snapshot();
    expect(typeof s0).toBe('string');
    expect(store.snapshot()).toBe(s0);
    expect(store.snapshot()).toBe(s0);
    const id = store.start(spec, T0);
    const s1 = store.snapshot();
    expect(s1).not.toBe(s0);
    expect(store.snapshot()).toBe(s1);
    store.list(T0 + 12345);
    expect(store.snapshot()).toBe(s1);
    store.cancel(id);
    expect(store.snapshot()).not.toBe(s1);
  });

  it('one bad subscriber does not stop the others', () => {
    const { store } = makeStore();
    const good = vi.fn();
    store.subscribe(() => {
      throw new Error('boom');
    });
    store.subscribe(good);
    expect(() => store.start(spec, T0)).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
  });
});
