import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_PREFIX, createPricesClient, type ClientDeps } from './client';
import { fixturePath, fixturePriceFile, fixtureStoresFile } from './fixtures';

// The client reads public files: plain GETs, validated, kept for 12 hours on the device, tolerant of
// every failure (the card then just says there is no data). Fetch, storage and the clock are injected.

const BASE = 'https://prices.example.test/data/';
const HOUR = 3_600_000;

class MemoryStorage {
  data = new Map<string, string>();
  fail = false;
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  getItem(k: string) {
    if (this.fail) throw new Error('blocked');
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.fail) throw new Error('quota');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

interface Call {
  url: string;
  init: RequestInit | undefined;
}
function setup(files: Record<string, unknown | (() => Response)> = {}, extra: Partial<ClientDeps> = {}) {
  const calls: Call[] = [];
  const storage = new MemoryStorage();
  let now = 1_800_000_000_000;
  const fetchFn = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const path = url.replace(BASE, '');
    const f = files[path];
    if (typeof f === 'function') return Promise.resolve((f as () => Response)());
    if (f === undefined) return Promise.resolve(new Response('not found', { status: 404 }));
    return Promise.resolve(new Response(typeof f === 'string' ? f : JSON.stringify(f), { status: 200 }));
  });
  const client = createPricesClient({ fetch: fetchFn as unknown as typeof fetch, storage: () => storage, now: () => now, baseUrl: BASE, ...extra });
  return { client, calls, storage, fetchFn, advance: (ms: number) => (now += ms) };
}
const FILES = () => ({ 'stores.json': fixtureStoresFile(), [fixturePath('shufersal', '001')]: fixturePriceFile('shufersal', '001') });

afterEach(() => vi.useRealTimers());

describe('loading', () => {
  it('reads stores.json and a store file with plain, credential-free GETs and nothing personal in the URL', async () => {
    const { client, calls } = setup(FILES());
    const stores = await client.loadStores();
    expect(stores.ok && stores.data.stores.length).toBe(6);
    const prices = await client.loadPrices('shufersal', '001');
    expect(prices.ok && Object.keys(prices.data.items).length).toBe(13);
    expect(prices.ok && prices.updated).toBe('2026-12-06T03:00:00Z');
    expect(calls.map((c) => c.url)).toEqual([`${BASE}stores.json`, `${BASE}prices/shufersal/001.json`]);
    for (const c of calls) {
      expect(c.init?.credentials).toBe('omit');
      expect(c.init?.referrerPolicy).toBe('no-referrer');
      expect(c.init?.headers).toBeUndefined();
      expect(new URL(c.url).search).toBe('');
    }
  });

  it('asks the network once per file per session, even for two callers at once', async () => {
    const { client, fetchFn } = setup(FILES());
    await Promise.all([client.loadStores(), client.loadStores()]);
    await client.loadStores();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('does not fetch for an id that is not a plain id', async () => {
    const { client, fetchFn } = setup(FILES());
    for (const [c, s] of [['../x', '001'], ['shufersal', '../001'], ['shufersal', '1/2'], ['', '1'], ['שופרסל', '1']] as const) {
      expect(await client.loadPrices(c, s)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('failures are quiet and are not remembered', () => {
  it.each([
    ['404', {}, 'http'],
    ['500', { 'stores.json': () => new Response('x', { status: 500 }) }, 'http'],
    ['not JSON', { 'stores.json': '<html>GitHub Pages</html>' }, 'invalid'],
    ['the wrong schema', { 'stores.json': { ...fixtureStoresFile(), schema: 9 } }, 'invalid'],
    ['an empty body', { 'stores.json': '' }, 'invalid'],
    ['an oversize body', { 'stores.json': 'x'.repeat(500_000) }, 'invalid'],
    ['an oversize content-length', { 'stores.json': () => new Response('{}', { status: 200, headers: { 'content-length': '9000000' } }) }, 'invalid'],
  ] as const)('%s', async (_name, files, reason) => {
    const { client } = setup(files as Record<string, unknown>);
    expect(await client.loadStores()).toEqual({ ok: false, reason });
  });

  it('a network error is "network", and a retry after it asks again', async () => {
    const { client, fetchFn } = setup(FILES());
    fetchFn.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await client.loadStores()).toEqual({ ok: false, reason: 'network' });
    expect((await client.loadStores()).ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('a file under another store than the one asked for is invalid', async () => {
    const { client } = setup({ [fixturePath('shufersal', '001')]: fixturePriceFile('shufersal', '412') });
    expect(await client.loadPrices('shufersal', '001')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('gives up after the timeout (8 s by default) and aborts the request', async () => {
    vi.useFakeTimers();
    const { client, fetchFn } = setup(FILES());
    fetchFn.mockImplementationOnce((_url, init) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))));
    const pending = client.loadStores();
    await vi.advanceTimersByTimeAsync(7999);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await pending).toEqual({ ok: false, reason: 'timeout' });
  });
});

describe('the copy on the device', () => {
  it('is used for 12 hours without asking the network, then refreshed', async () => {
    const t = setup(FILES());
    await t.client.loadStores();
    expect(t.storage.data.has(`${CACHE_PREFIX}stores.json`)).toBe(true);
    // A new session (new client, same storage): a fresh copy is used.
    const second = createPricesClient({ fetch: t.fetchFn as unknown as typeof fetch, storage: () => t.storage, now: () => 1_800_000_000_000 + 11 * HOUR, baseUrl: BASE });
    const hit = await second.loadStores();
    expect(hit).toMatchObject({ ok: true, cached: true, stale: false, updated: '2026-12-06T04:10:00Z' });
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    const third = createPricesClient({ fetch: t.fetchFn as unknown as typeof fetch, storage: () => t.storage, now: () => 1_800_000_000_000 + 12 * HOUR + 1, baseUrl: BASE });
    expect(await third.loadStores()).toMatchObject({ ok: true, cached: false });
    expect(t.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('an expired copy is still used when the network is down, marked stale', async () => {
    const t = setup(FILES());
    await t.client.loadStores();
    const later = createPricesClient({ fetch: (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch, storage: () => t.storage, now: () => 1_800_000_000_000 + 40 * HOUR, baseUrl: BASE });
    expect(await later.loadStores()).toMatchObject({ ok: true, cached: true, stale: true });
  });

  it('a damaged or tampered copy is ignored and the network is asked', async () => {
    const t = setup(FILES());
    t.storage.data.set(`${CACHE_PREFIX}stores.json`, JSON.stringify({ fetchedAt: 1_800_000_000_000, updated: 'x', text: '{"schema":1,"updated":"2026-12-06T04:10:00Z","chains":"evil","stores":[]}' }));
    expect(await t.client.loadStores()).toMatchObject({ ok: true, cached: false });
    t.storage.data.set(`${CACHE_PREFIX}stores.json`, 'not json at all');
    const again = createPricesClient({ fetch: t.fetchFn as unknown as typeof fetch, storage: () => t.storage, now: () => 1_800_000_000_000, baseUrl: BASE });
    expect(await again.loadStores()).toMatchObject({ ok: true, cached: false });
  });

  it('works with storage that throws, or none at all', async () => {
    const t = setup(FILES());
    t.storage.fail = true;
    expect((await t.client.loadStores()).ok).toBe(true);
    const none = setup(FILES(), { storage: () => null });
    expect((await none.client.loadStores()).ok).toBe(true);
    const throwing = setup(FILES(), {
      storage: () => {
        throw new Error('SecurityError');
      },
    });
    expect((await throwing.client.loadStores()).ok).toBe(true);
  });

  it('on a full storage it clears its own older copies and keeps nothing else', async () => {
    const t = setup(FILES());
    t.storage.data.set('cookbook.orderChain', 'shufersal');
    t.storage.data.set(`${CACHE_PREFIX}prices/old/1.json`, 'x');
    let first = true;
    const realSet = t.storage.setItem.bind(t.storage);
    t.storage.setItem = (k: string, v: string) => {
      if (first) {
        first = false;
        throw new Error('QuotaExceededError');
      }
      realSet(k, v);
    };
    await t.client.loadStores();
    expect(t.storage.data.has(`${CACHE_PREFIX}stores.json`)).toBe(true);
    expect(t.storage.data.has(`${CACHE_PREFIX}prices/old/1.json`)).toBe(false);
    expect(t.storage.data.get('cookbook.orderChain')).toBe('shufersal');
  });
});

beforeEach(() => vi.useRealTimers());
