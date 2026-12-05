import type { AiRecipe } from '../model/importSchema';

// IMPORT_PLAN F7: a book scan takes minutes, so each finished window's answer is kept on the device and a
// reload (or a closed tab) does not lose it. Text only: the recipes the AI returned, never a page image.
// Keyed by the file (name, size, date) and the person, so another file or another person never sees it;
// entries go after 7 days, and the whole database goes at sign-out, on account deletion and when another
// person takes over the device (src/auth/deviceData.ts). Nothing here ever throws: a browser without
// IndexedDB (private mode) simply cannot resume.

export const BOOK_DB = 'cookbook-import-book';
const STORE = 'windows';
const BY_FINGERPRINT = 'by-fingerprint';
export const BOOK_STORE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredWindow {
  /** `fingerprintOf(file, uid)`. */
  fingerprint: string;
  /** The window's first and last book page. */
  start: number;
  end: number;
  /** The book's page count. */
  total: number;
  /** The range of the book this scan was told to read (the page-range fields of the cost screen). */
  range: { from: number; to: number };
  savedAt: number;
  /** What the AI returned for the window (validated again when it is loaded). */
  recipes: AiRecipe[];
}

/** Which scan a window belongs to: the file and the person. */
export function fingerprintOf(file: { name: string; size: number; lastModified: number }, uid: string): string {
  return `${file.name}|${file.size}|${file.lastModified}|${uid}`;
}

/** A copy that holds only text and numbers: a Blob, a function or anything else that is not plain data is left out. */
function textOnly(v: unknown): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (Array.isArray(v)) return v.map((x) => textOnly(x)).filter((x) => x !== undefined);
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const clean = textOnly(x);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A stored record as a window, or null when it is not one (a wrong shape is never offered). */
function readWindow(v: unknown): StoredWindow | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  const range = r.range as Record<string, unknown> | null | undefined;
  if (typeof r.fingerprint !== 'string' || !isNum(r.start) || !isNum(r.end) || !isNum(r.total) || !isNum(r.savedAt) || !Array.isArray(r.recipes)) return null;
  if (typeof range !== 'object' || range === null || !isNum(range.from) || !isNum(range.to)) return null;
  return { fingerprint: r.fingerprint, start: r.start, end: r.end, total: r.total, range: { from: range.from, to: range.to }, savedAt: r.savedAt, recipes: r.recipes as AiRecipe[] };
}

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) return resolve(null);
      const req = indexedDB.open(BOOK_DB, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex(BY_FINGERPRINT, 'fingerprint');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Runs one transaction and closes the connection when it is done (no connection is ever left open: deleting the database must not wait for one). */
async function withStore<T>(mode: IDBTransactionMode, fallback: T, work: (store: IDBObjectStore, done: (v: T) => void) => void): Promise<T> {
  const db = await open();
  if (!db) return fallback;
  return new Promise<T>((resolve) => {
    let result = fallback;
    try {
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        resolve(fallback);
      };
      work(tx.objectStore(STORE), (v) => {
        result = v;
      });
    } catch {
      db.close();
      resolve(fallback);
    }
  });
}

/** Keeps a finished window (a later one of the same window replaces it). */
export async function putWindow(w: StoredWindow): Promise<void> {
  const record = {
    key: `${w.fingerprint}:${w.start}`,
    fingerprint: w.fingerprint,
    start: w.start,
    end: w.end,
    total: w.total,
    range: { from: w.range.from, to: w.range.to },
    savedAt: w.savedAt,
    recipes: textOnly(w.recipes),
  };
  await withStore<null>('readwrite', null, (store) => void store.put(record));
}

/** The windows of one scan, in page order. */
export async function storedWindowsOf(fingerprint: string): Promise<StoredWindow[]> {
  const all = await withStore<unknown[]>('readonly', [], (store, done) => {
    const req = store.index(BY_FINGERPRINT).getAll(fingerprint);
    req.onsuccess = () => done(req.result as unknown[]);
  });
  return all
    .map(readWindow)
    .filter((w): w is StoredWindow => w !== null)
    .sort((a, b) => a.start - b.start);
}

/** Forgets one scan (the person chose "להתחיל מחדש"). */
export async function forgetBook(fingerprint: string): Promise<void> {
  await withStore<null>('readwrite', null, (store) => {
    const req = store.index(BY_FINGERPRINT).openKeyCursor(IDBKeyRange.only(fingerprint));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

/** Deletes entries older than 7 days, and any that are not a window. Called when the book screen opens. */
export async function purgeOldWindows(now: number): Promise<void> {
  await withStore<null>('readwrite', null, (store) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const w = readWindow(cursor.value);
      if (!w || w.savedAt < now - BOOK_STORE_MAX_AGE_MS) store.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

/** Removes the whole database: sign-out, account deletion, another person on the device. */
export function deleteBookDatabase(): Promise<void> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) return resolve();
      const req = indexedDB.deleteDatabase(BOOK_DB);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      // Another tab still has it open: it is deleted as soon as that tab lets go.
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
