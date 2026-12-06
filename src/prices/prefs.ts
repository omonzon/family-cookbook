import { PRICE_LIMITS, cleanText, isChainId, isStoreId } from './contract';

// What the price card remembers on this device, in localStorage only: the city picked from the list and the
// branch picked per chain. The position from "מצא סניפים קרובים" is never stored (the privacy text says so),
// and nothing is ever sent. Every access is in try/catch: without storage the card works, it just forgets.

export const PRICES_PREFS_KEY = 'cookbook.pricesPrefs';

export interface PricesPrefs {
  city: string | null;
  /** chain id -> store id, picked in the city list. */
  stores: Record<string, string>;
}

export const EMPTY_PREFS: PricesPrefs = { city: null, stores: {} };

/** What is stored is read like any outside input: a wrong shape or a bad id is simply ignored. */
export function readPrefs(): PricesPrefs {
  try {
    const raw = window.localStorage.getItem(PRICES_PREFS_KEY);
    if (!raw) return EMPTY_PREFS;
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return EMPTY_PREFS;
    const { city, stores } = v as { city?: unknown; stores?: unknown };
    const picked: Record<string, string> = {};
    if (typeof stores === 'object' && stores !== null && !Array.isArray(stores)) {
      for (const [chain, id] of Object.entries(stores)) if (isChainId(chain) && isStoreId(id)) picked[chain] = id;
    }
    return { city: cleanText(city, PRICE_LIMITS.city) || null, stores: picked };
  } catch {
    return EMPTY_PREFS;
  }
}

export function writePrefs(prefs: PricesPrefs): void {
  try {
    window.localStorage.setItem(PRICES_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Blocked or full storage: the choice just isn't remembered.
  }
}
