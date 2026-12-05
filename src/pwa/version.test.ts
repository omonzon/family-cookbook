import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_BUILD, formatVersion, parseBuildInfo, sameBuild, updateMessage } from './version';
import { checkForUpdate, hardRefresh } from './updates';

// Phase 8a item 1 (PLAN.md §13ג): the build's version and commit, the no-cache version.json, and
// an update check that asks the service worker to update but never deletes a cache.

describe('the build version', () => {
  it('comes from package.json and the commit at build time', () => {
    expect(CURRENT_BUILD.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(CURRENT_BUILD.sha).toMatch(/^(?:[0-9a-f]{7}|dev)$/);
  });
  it('is shown as "v1.2.3 · abc1234"', () => {
    expect(formatVersion({ version: '1.2.3', sha: 'abc1234' })).toBe('v1.2.3 · abc1234');
    expect(formatVersion({ version: '0.8.0', sha: 'dev' })).toBe('v0.8.0 · dev');
  });
  it('reads version.json strictly and ignores anything else', () => {
    expect(parseBuildInfo({ version: '0.8.1', sha: '9f3c2ab', builtAt: '2026-11-08T10:00:00Z' })).toEqual({ version: '0.8.1', sha: '9f3c2ab' });
    expect(parseBuildInfo(null)).toBeNull();
    expect(parseBuildInfo('0.8.1')).toBeNull();
    expect(parseBuildInfo({ version: '<img src=x onerror=alert(1)>', sha: '9f3c2ab' })).toBeNull();
    expect(parseBuildInfo({ version: '0.8.1', sha: 'https://evil.example' })).toBeNull();
    expect(parseBuildInfo({ version: '1'.repeat(40) + '.0.0', sha: '9f3c2ab' })).toBeNull();
  });
  it('a different commit with the same number is still a new build', () => {
    expect(sameBuild({ version: '0.8.0', sha: 'abc1234' }, { version: '0.8.0', sha: 'abc1234' })).toBe(true);
    expect(sameBuild({ version: '0.8.0', sha: 'abc1234' }, { version: '0.8.0', sha: 'def5678' })).toBe(false);
    expect(sameBuild({ version: '0.8.0', sha: 'abc1234' }, { version: '0.9.0', sha: 'abc1234' })).toBe(false);
  });
  it('the update prompt names both versions', () => {
    expect(updateMessage({ version: '0.9.0', sha: 'def5678' }, { version: '0.8.0', sha: 'abc1234' })).toBe('גרסה 0.9.0 זמינה (אצלך 0.8.0)');
    // Same number, new commit: the commits tell them apart.
    expect(updateMessage({ version: '0.8.0', sha: 'def5678' }, { version: '0.8.0', sha: 'abc1234' })).toBe('גרסה 0.8.0 · def5678 זמינה (אצלך 0.8.0 · abc1234)');
  });
});

describe('checking for an update', () => {
  afterEach(() => vi.unstubAllGlobals());

  function world(served: unknown, opts: { offline?: boolean } = {}) {
    const update = vi.fn(async () => undefined);
    const del = vi.fn(async () => true);
    vi.stubGlobal('caches', { delete: del, keys: vi.fn(async () => ['workbox-precache-v2', 'recipe-photos']) });
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (opts.offline) throw new TypeError('Failed to fetch');
      expect(url).toBe('/version.json');
      expect(init?.cache).toBe('no-store');
      return new Response(JSON.stringify(served), { headers: { 'Content-Type': 'application/json' } });
    });
    const getRegistration = vi.fn(async () => ({ update }) as unknown as ServiceWorkerRegistration);
    return { update, del, fetchFn, getRegistration };
  }

  it('asks the service worker to update and never deletes a cache', async () => {
    const w = world({ version: '9.9.9', sha: '1234567' });
    const r = await checkForUpdate({ fetch: w.fetchFn as unknown as typeof fetch, getRegistration: w.getRegistration });
    expect(r).toEqual({ status: 'available', latest: { version: '9.9.9', sha: '1234567' } });
    expect(w.update).toHaveBeenCalledTimes(1);
    expect(w.del).not.toHaveBeenCalled();
  });
  it('says so when this is the latest build', async () => {
    const w = world({ ...CURRENT_BUILD });
    const r = await checkForUpdate({ fetch: w.fetchFn as unknown as typeof fetch, getRegistration: w.getRegistration });
    expect(r.status).toBe('current');
    expect(w.del).not.toHaveBeenCalled();
  });
  it('offline or a broken version.json is reported, not thrown', async () => {
    const off = world(null, { offline: true });
    expect((await checkForUpdate({ fetch: off.fetchFn as unknown as typeof fetch, getRegistration: off.getRegistration })).status).toBe('offline');
    const bad = world({ version: 'nope' });
    expect((await checkForUpdate({ fetch: bad.fetchFn as unknown as typeof fetch, getRegistration: bad.getRegistration })).status).toBe('error');
    expect(off.del).not.toHaveBeenCalled();
    expect(bad.del).not.toHaveBeenCalled();
  });
  it('works without a service worker (the e2e and first visits)', async () => {
    const w = world({ version: '9.9.9', sha: '1234567' });
    const r = await checkForUpdate({ fetch: w.fetchFn as unknown as typeof fetch, getRegistration: async () => undefined });
    expect(r.status).toBe('available');
  });

  it('hardRefresh activates waiting service worker, clears non-photo caches, busts document cache, and reloads', async () => {
    const update = vi.fn(async () => undefined);
    const unregister = vi.fn(async () => true);
    const postMessage = vi.fn();
    const del = vi.fn(async () => true);
    const reload = vi.fn();
    vi.stubGlobal('caches', { delete: del, keys: vi.fn(async () => ['workbox-precache-v2', 'recipe-photos']) });
    const fetchFn = vi.fn(async () => new Response('ok'));
    const getRegistration = vi.fn(
      async () => ({ update, unregister, waiting: { postMessage } }) as unknown as ServiceWorkerRegistration,
    );

    await hardRefresh({
      fetch: fetchFn as unknown as typeof fetch,
      getRegistration,
      reload,
    });

    expect(update).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith('workbox-precache-v2');
    expect(del).not.toHaveBeenCalledWith('recipe-photos');
    expect(fetchFn).toHaveBeenCalledWith(expect.any(String), { cache: 'reload' });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
