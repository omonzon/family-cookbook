import { INGREDIENTS } from '../model/ingredients';

// The price files the app reads in the browser (schema 1; the pipeline repository documents the same
// shapes in DATA_CONTRACT.md). They come from a public host, so nothing here trusts them: every field
// is checked by hand, numbers must be finite and in a sane range, strings are cleaned and capped, ids
// that go into a URL must match a strict pattern, and item ids must exist in the app's own dictionary
// (src/model/ingredients.ts). A file with a wrong envelope is rejected whole (null). A single bad
// entry inside a good file is dropped, so one odd product (or an id the app does not know yet) never
// hides the whole store; the item then simply has no price.

export const SCHEMA = 1;

export const PRICE_LIMITS = {
  /** Largest file text read, in characters (a real file is 10-30 KB). */
  fileChars: 400_000,
  chains: 30,
  stores: 5000,
  items: 3000,
  chainName: 40,
  storeName: 80,
  city: 60,
  address: 100,
  itemName: 120,
  updated: 40,
  /** ILS for one pack, or for one kg or litre when weighted. */
  maxPrice: 5000,
  maxUnitPrice: 20_000,
  /** Pack size in g, ml or pieces. */
  maxSize: 50_000,
} as const;

export interface Chain {
  id: string;
  name: string;
}

export interface Store {
  chain: string;
  id: string;
  name: string;
  city: string;
  address: string;
  /** WGS84, both or neither. A store without them is reachable only through its city. */
  lat: number | null;
  lng: number | null;
}

export interface StoresFile {
  updated: string;
  chains: Chain[];
  stores: Store[];
}

export type PriceUnit = 'kg' | 'l' | 'each';
export type SizeUnit = 'g' | 'ml' | 'each';

export interface PriceItem {
  /** The product's name on the shelf (display only, never an instruction). */
  name: string;
  price: number;
  unit: PriceUnit;
  unitPrice: number;
  size: number | null;
  sizeUnit: SizeUnit | null;
  weighted: boolean;
}

export interface PriceFile {
  chain: string;
  store: string;
  updated: string;
  items: Record<string, PriceItem>;
}

/** The dictionary ids the app knows (src/model/ingredients.ts). */
const DICTIONARY_IDS: ReadonlySet<string> = new Set(INGREDIENTS.map((e) => e.id));

/** Chain ids are lower-case ASCII; they are part of a file path. */
const CHAIN_ID_RE = /^[a-z][a-z0-9]{1,19}$/;
/** A store id is the chain's own number (leading zeros kept); it is part of a file path. */
const STORE_ID_RE = /^[0-9A-Za-z]{1,12}$/;
/** Control, zero-width and bidi-override characters: never wanted in text taken from a public file. */
const UNWANTED_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const PAIRED_SIZE_UNIT: Record<PriceUnit, SizeUnit> = { kg: 'g', l: 'ml', each: 'each' };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Cleaned display text capped at `max` characters; '' when it is not a string or nothing is left. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(UNWANTED_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

function finiteIn(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > min && v <= max;
}

/** A well-formed ISO-ish date string, or null. */
function cleanUpdated(v: unknown): string | null {
  if (typeof v !== 'string' || v.length === 0 || v.length > PRICE_LIMITS.updated) return null;
  return Number.isFinite(Date.parse(v)) ? v : null;
}

export const isChainId = (v: unknown): v is string => typeof v === 'string' && CHAIN_ID_RE.test(v);
export const isStoreId = (v: unknown): v is string => typeof v === 'string' && STORE_ID_RE.test(v);

/** Dictionary ids only: the keys of a price file are matched with Object.hasOwn, never with `in`. */
export const isDictionaryId = (id: string): boolean => DICTIONARY_IDS.has(id);

/** Parses file text: null when it is too long, not JSON, or empty. */
export function parseJsonText(text: unknown): unknown {
  if (typeof text !== 'string' || text.length === 0 || text.length > PRICE_LIMITS.fileChars) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function parseChain(v: unknown): Chain | null {
  if (!isRecord(v) || !isChainId(v.id)) return null;
  const name = cleanText(v.name, PRICE_LIMITS.chainName);
  return name ? { id: v.id, name } : null;
}

function parseStore(v: unknown, chains: ReadonlySet<string>): Store | null {
  if (!isRecord(v) || v.online === true) return null;
  if (!isChainId(v.chain) || !chains.has(v.chain) || !isStoreId(v.id)) return null;
  const name = cleanText(v.name, PRICE_LIMITS.storeName);
  const city = cleanText(v.city, PRICE_LIMITS.city);
  if (!name || !city) return null;
  const located = typeof v.lat === 'number' && typeof v.lng === 'number' && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Math.abs(v.lat) <= 90 && Math.abs(v.lng) <= 180;
  return {
    chain: v.chain,
    id: v.id,
    name,
    city,
    address: cleanText(v.address, PRICE_LIMITS.address),
    lat: located ? (v.lat as number) : null,
    lng: located ? (v.lng as number) : null,
  };
}

/** stores.json, or null when the file is not a schema-1 stores file. */
export function parseStoresFile(raw: unknown): StoresFile | null {
  if (!isRecord(raw) || raw.schema !== SCHEMA) return null;
  const updated = cleanUpdated(raw.updated);
  if (!updated || !Array.isArray(raw.chains) || !Array.isArray(raw.stores)) return null;
  if (raw.chains.length > PRICE_LIMITS.chains || raw.stores.length > PRICE_LIMITS.stores) return null;
  const chains: Chain[] = [];
  for (const c of raw.chains) {
    const chain = parseChain(c);
    if (chain && !chains.some((x) => x.id === chain.id)) chains.push(chain);
  }
  const chainIds = new Set(chains.map((c) => c.id));
  const stores: Store[] = [];
  const seen = new Set<string>();
  for (const s of raw.stores) {
    const store = parseStore(s, chainIds);
    if (!store || seen.has(`${store.chain}/${store.id}`)) continue;
    seen.add(`${store.chain}/${store.id}`);
    stores.push(store);
  }
  return { updated, chains, stores };
}

function parseItem(v: unknown): PriceItem | null {
  if (!isRecord(v)) return null;
  const name = cleanText(v.name, PRICE_LIMITS.itemName);
  const { unit } = v;
  if (!name || (unit !== 'kg' && unit !== 'l' && unit !== 'each')) return null;
  if (!finiteIn(v.price, 0, PRICE_LIMITS.maxPrice) || !finiteIn(v.unitPrice, 0, PRICE_LIMITS.maxUnitPrice)) return null;
  const weighted = v.weighted === true;
  let size: number | null = null;
  let sizeUnit: SizeUnit | null = null;
  if (!weighted && v.size !== undefined) {
    if (!finiteIn(v.size, 0, PRICE_LIMITS.maxSize) || v.sizeUnit !== PAIRED_SIZE_UNIT[unit]) return null;
    size = v.size;
    sizeUnit = PAIRED_SIZE_UNIT[unit];
  }
  return { name, price: v.price, unit, unitPrice: v.unitPrice, size, sizeUnit, weighted };
}

/**
 * One store's price file, or null when the envelope is wrong. `want` pins the file to the chain and
 * store that were asked for, so a file served under the wrong path is never used for another store.
 */
export function parsePriceFile(raw: unknown, want?: { chain: string; store: string }): PriceFile | null {
  if (!isRecord(raw) || raw.schema !== SCHEMA || !isChainId(raw.chain) || !isStoreId(raw.store)) return null;
  if (want && (raw.chain !== want.chain || raw.store !== want.store)) return null;
  const updated = cleanUpdated(raw.updated);
  if (!updated || !isRecord(raw.items)) return null;
  const entries = Object.entries(raw.items);
  if (entries.length > PRICE_LIMITS.items) return null;
  const items: Record<string, PriceItem> = {};
  for (const [id, value] of entries) {
    if (!isDictionaryId(id)) continue;
    const item = parseItem(value);
    if (item) items[id] = item;
  }
  return { chain: raw.chain, store: raw.store, updated, items };
}
