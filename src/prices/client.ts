import { PRICES_BASE_URL, PRICES_TIMEOUT_MS, PRICES_TTL_MS } from './config';
import { PRICE_LIMITS, isChainId, isStoreId, parseJsonText, parsePriceFile, parseStoresFile, type PriceFile, type StoresFile } from './contract';

// Reads the public price files in the browser. Plain GETs with no custom headers (so no preflight), no
// cookies, no referrer, and nothing about the person in the URL: every visitor asks for the same files.
// Each file is validated by src/prices/contract.ts. A good file is kept for the session in memory and on
// the device in localStorage for 12 hours (a stale copy is still used when the network fails). Every
// storage access is in try/catch: the card works without storage.

export type LoadFailure = 'network' | 'timeout' | 'http' | 'invalid';

export type Loaded<T> = { ok: true; data: T; updated: string; /** Came from this device, not the network. */ cached: boolean; stale: boolean } | { ok: false; reason: LoadFailure };

export interface PricesClient {
  loadStores(): Promise<Loaded<StoresFile>>;
  loadPrices(chain: string, store: string): Promise<Loaded<PriceFile>>;
}

export interface ClientDeps {
  fetch: typeof fetch;
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> | null;
  now: () => number;
  baseUrl: string;
  timeoutMs: number;
  ttlMs: number;
}

export const CACHE_PREFIX = 'cookbook.prices.v1:';

interface CacheRecord {
  fetchedAt: number;
  updated: string;
  text: string;
}

function defaultStorage(): ReturnType<ClientDeps['storage']> {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readRecord(deps: ClientDeps, path: string): CacheRecord | null {
  try {
    const raw = deps.storage()?.getItem(CACHE_PREFIX + path);
    if (!raw) return null;
    const rec = JSON.parse(raw) as Partial<CacheRecord> | null;
    if (!rec || typeof rec.fetchedAt !== 'number' || typeof rec.updated !== 'string' || typeof rec.text !== 'string') return null;
    return { fetchedAt: rec.fetchedAt, updated: rec.updated, text: rec.text };
  } catch {
    return null;
  }
}

function writeRecord(deps: ClientDeps, path: string, rec: CacheRecord): void {
  const body = JSON.stringify(rec);
  try {
    deps.storage()?.setItem(CACHE_PREFIX + path, body);
  } catch {
    // Quota or blocked storage: drop our older copies once and try again; if it still fails, go without.
    try {
      const store = deps.storage();
      if (!store) return;
      const ours: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k?.startsWith(CACHE_PREFIX)) ours.push(k);
      }
      for (const k of ours) store.removeItem(k);
      store.setItem(CACHE_PREFIX + path, body);
    } catch {
      // Not remembered.
    }
  }
}

export function createPricesClient(given: Partial<ClientDeps> = {}): PricesClient {
  const deps: ClientDeps = {
    fetch: (...args) => globalThis.fetch(...args),
    storage: defaultStorage,
    now: () => Date.now(),
    baseUrl: PRICES_BASE_URL,
    timeoutMs: PRICES_TIMEOUT_MS,
    ttlMs: PRICES_TTL_MS,
    ...given,
  };
  const session = new Map<string, Promise<Loaded<unknown>>>();

  async function fromNetwork<T>(path: string, parse: (raw: unknown) => (T & { updated: string }) | null): Promise<Loaded<T> | { ok: false; reason: LoadFailure }> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, deps.timeoutMs);
    try {
      const res = await deps.fetch(deps.baseUrl + path, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'default' });
      if (!res.ok) return { ok: false, reason: 'http' };
      const length = Number(res.headers?.get?.('content-length') ?? 0);
      if (Number.isFinite(length) && length > PRICE_LIMITS.fileChars) return { ok: false, reason: 'invalid' };
      const text = await res.text();
      const data = parse(parseJsonText(text));
      if (!data) return { ok: false, reason: 'invalid' };
      const previous = readRecord(deps, path);
      if (!previous || previous.updated !== data.updated || previous.text !== text) writeRecord(deps, path, { fetchedAt: deps.now(), updated: data.updated, text });
      else writeRecord(deps, path, { ...previous, fetchedAt: deps.now() });
      return { ok: true, data, updated: data.updated, cached: false, stale: false };
    } catch {
      return { ok: false, reason: timedOut ? 'timeout' : 'network' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function load<T>(path: string, parse: (raw: unknown) => (T & { updated: string }) | null): Promise<Loaded<T>> {
    const rec = readRecord(deps, path);
    const kept = rec ? parse(parseJsonText(rec.text)) : null; // a stored copy is validated again: storage is not trusted either
    const age = rec ? deps.now() - rec.fetchedAt : Infinity;
    if (kept && age >= 0 && age < deps.ttlMs) return { ok: true, data: kept, updated: kept.updated, cached: true, stale: false };
    const fresh = await fromNetwork(path, parse);
    if (fresh.ok) return fresh;
    if (kept) return { ok: true, data: kept, updated: kept.updated, cached: true, stale: true };
    return fresh;
  }

  /** One request per file per session; a failure is not remembered, so opening the card again retries. */
  function once<T>(path: string, parse: (raw: unknown) => (T & { updated: string }) | null): Promise<Loaded<T>> {
    const have = session.get(path);
    if (have) return have as Promise<Loaded<T>>;
    const p = load(path, parse).then((r) => {
      if (!r.ok) session.delete(path);
      return r;
    });
    session.set(path, p);
    return p;
  }

  return {
    loadStores: () => once<StoresFile>('stores.json', parseStoresFile),
    loadPrices: (chain, store) => {
      if (!isChainId(chain) || !isStoreId(store)) return Promise.resolve({ ok: false, reason: 'invalid' });
      return once<PriceFile>(`prices/${chain}/${store}.json`, (raw) => parsePriceFile(raw, { chain, store }));
    },
  };
}

/** The client the app uses. */
export const pricesClient: PricesClient = createPricesClient();
