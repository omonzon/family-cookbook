import { describe, expect, it, vi } from 'vitest';
import { at } from './test-helpers';
import { createWakeLock } from './wakeLock';

function fakeSentinel() {
  const listeners = new Set<() => void>();
  const sentinel = {
    released: false,
    release: vi.fn(() => {
      sentinel.released = true;
      for (const l of listeners) l();
      return Promise.resolve();
    }),
    addEventListener: (_t: string, l: () => void) => {
      listeners.add(l);
    },
    removeEventListener: (_t: string, l: () => void) => {
      listeners.delete(l);
    },
    /** What a browser does when the tab is hidden. */
    systemRelease() {
      sentinel.released = true;
      for (const l of listeners) l();
    },
  };
  return sentinel;
}

function fakeEnv(opts: { supported?: boolean; reject?: unknown } = {}) {
  const sentinels: ReturnType<typeof fakeSentinel>[] = [];
  const docListeners = new Map<string, Set<() => void>>();
  const doc = {
    visibilityState: 'visible' as 'visible' | 'hidden',
    addEventListener: (t: string, l: () => void) => {
      const set = docListeners.get(t) ?? new Set<() => void>();
      set.add(l);
      docListeners.set(t, set);
    },
    removeEventListener: (t: string, l: () => void) => {
      docListeners.get(t)?.delete(l);
    },
  };
  const request = vi.fn((type: string) => {
    expect(type).toBe('screen');
    if (opts.reject !== undefined) return Promise.reject(opts.reject);
    const s = fakeSentinel();
    sentinels.push(s);
    return Promise.resolve(s);
  });
  const nav = opts.supported === false ? {} : { wakeLock: { request } };
  return {
    env: { navigator: nav, document: doc },
    request,
    sentinels,
    doc,
    fireVisibility(v: 'visible' | 'hidden') {
      doc.visibilityState = v;
      for (const l of docListeners.get('visibilitychange') ?? []) l();
    },
    listenerCount: () => docListeners.get('visibilitychange')?.size ?? 0,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('createWakeLock', () => {
  it('starts idle', () => {
    expect(createWakeLock(fakeEnv().env).state).toBe('inactive');
  });

  it('requests a screen lock and reports active', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await expect(lock.request()).resolves.toBe('active');
    expect(lock.state).toBe('active');
    expect(f.request).toHaveBeenCalledTimes(1);
  });

  it('a second request while active does not request again', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    await expect(lock.request()).resolves.toBe('active');
    expect(f.request).toHaveBeenCalledTimes(1);
  });

  it('concurrent requests share one underlying request', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    const [a, b] = await Promise.all([lock.request(), lock.request()]);
    expect([a, b]).toEqual(['active', 'active']);
    expect(f.request).toHaveBeenCalledTimes(1);
  });

  it('reports unsupported when the API is missing', async () => {
    const f = fakeEnv({ supported: false });
    const lock = createWakeLock(f.env);
    await expect(lock.request()).resolves.toBe('unsupported');
    expect(lock.state).toBe('unsupported');
    expect(() => lock.release()).not.toThrow();
  });

  it('reports denied when the browser rejects', async () => {
    const err = Object.assign(new Error('low battery'), { name: 'NotAllowedError' });
    const f = fakeEnv({ reject: err });
    const lock = createWakeLock(f.env);
    await expect(lock.request()).resolves.toBe('denied');
    expect(lock.state).toBe('denied');
  });

  it('release releases the sentinel and goes idle', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    lock.release();
    expect(at(f.sentinels, 0).release).toHaveBeenCalledTimes(1);
    expect(lock.state).toBe('inactive');
    lock.release(); // idempotent
    expect(at(f.sentinels, 0).release).toHaveBeenCalledTimes(1);
  });

  it('re-acquires when the tab becomes visible again while wanted', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    // the browser drops the lock when the tab is hidden
    f.fireVisibility('hidden');
    at(f.sentinels, 0).systemRelease();
    expect(lock.state).toBe('inactive');
    expect(f.request).toHaveBeenCalledTimes(1);

    f.fireVisibility('visible');
    await flush();
    expect(f.request).toHaveBeenCalledTimes(2);
    expect(lock.state).toBe('active');
  });

  it('does not re-acquire while hidden', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    at(f.sentinels, 0).systemRelease();
    f.fireVisibility('hidden');
    await flush();
    expect(f.request).toHaveBeenCalledTimes(1);
  });

  it('does not re-acquire after release()', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    lock.release();
    f.fireVisibility('visible');
    await flush();
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(f.listenerCount()).toBe(0);
  });

  it('does not stack visibility listeners across request/release cycles', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    await lock.request();
    expect(f.listenerCount()).toBe(1);
    lock.release();
    await lock.request();
    expect(f.listenerCount()).toBe(1);
    lock.release();
    expect(f.listenerCount()).toBe(0);
  });

  it('a lock granted after release() was called is released immediately', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    const p = lock.request();
    lock.release();
    await p;
    expect(at(f.sentinels, 0).release).toHaveBeenCalledTimes(1);
    expect(lock.state).toBe('inactive');
  });

  it('a failed re-acquire after visibility change reports denied and does not throw', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    at(f.sentinels, 0).systemRelease();
    f.request.mockImplementationOnce(() => Promise.reject(new Error('nope')));
    f.fireVisibility('visible');
    await flush();
    expect(lock.state).toBe('denied');
  });

  it('survives a sentinel.release() that throws', async () => {
    const f = fakeEnv();
    const lock = createWakeLock(f.env);
    await lock.request();
    at(f.sentinels, 0).release.mockImplementation(() => {
      throw new Error('x');
    });
    expect(() => lock.release()).not.toThrow();
    expect(lock.state).toBe('inactive');
  });

  it('falls back to the global navigator and document', async () => {
    const f = fakeEnv();
    vi.stubGlobal('navigator', f.env.navigator);
    try {
      const lock = createWakeLock();
      await expect(lock.request()).resolves.toBe('active');
      lock.release();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
