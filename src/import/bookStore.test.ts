import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AiRecipe } from '../model/importSchema';
import { BOOK_DB, BOOK_STORE_MAX_AGE_MS, deleteBookDatabase, fingerprintOf, forgetBook, purgeOldWindows, putWindow, storedWindowsOf, type StoredWindow } from './bookStore';

// IMPORT_PLAN F7: each finished window of a book scan is kept on the device (text only: the recipes the AI
// returned, never a page image) so a reload does not lose a 15-minute scan. Keyed by the file and the person.

beforeEach(() => {
  // A new, empty database for every test.
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});

const UID_A = 'uAlice8f2LmZ0aTqXy12';
const UID_B = 'uBob9kX93pWv1RdSzz34';
const FILE = { name: 'ספר המתכונים של סבתא רחל.pdf', size: 31_457_280, lastModified: 1_794_000_000_000 };
const NOW = 1_794_500_000_000;
const DAY = 24 * 60 * 60 * 1000;

const recipe = (title: string): AiRecipe =>
  ({
    title,
    titleOriginal: title,
    story: '',
    servings: 8,
    prepMin: null,
    cookMin: null,
    kashrut: null,
    groups: [{ title: '', items: [{ qty: 2, unitId: null, unitText: 'כוסות', name: 'קמח', note: '', original: '' }] }],
    steps: [{ text: 'מערבבים.', original: '' }],
    courseIds: [],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: [],
    uncertain: [],
    sourceLanguage: 'he',
    cover: { image: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3 },
    pages: { from: 1, to: 2 },
  }) as AiRecipe;

const win = (fp: string, start: number, over: Partial<StoredWindow> = {}): StoredWindow => ({
  fingerprint: fp,
  start,
  end: start + 5,
  total: 150,
  range: { from: 1, to: 150 },
  savedAt: NOW,
  recipes: [recipe(`מתכון מעמוד ${start}`)],
  ...over,
});

describe('fingerprintOf', () => {
  it('is name|size|lastModified|uid', () => {
    expect(fingerprintOf(FILE, UID_A)).toBe(`${FILE.name}|${FILE.size}|${FILE.lastModified}|${UID_A}`);
  });
  it('differs by person, by file size, by date and by name', () => {
    const base = fingerprintOf(FILE, UID_A);
    expect(fingerprintOf(FILE, UID_B)).not.toBe(base);
    expect(fingerprintOf({ ...FILE, size: FILE.size + 1 }, UID_A)).not.toBe(base);
    expect(fingerprintOf({ ...FILE, lastModified: FILE.lastModified + 1 }, UID_A)).not.toBe(base);
    expect(fingerprintOf({ ...FILE, name: 'אחר.pdf' }, UID_A)).not.toBe(base);
  });
});

describe('the store', () => {
  it('stores a window and reads it back, with its Hebrew recipes intact', async () => {
    const fp = fingerprintOf(FILE, UID_A);
    await putWindow(win(fp, 1));
    const read = await storedWindowsOf(fp);
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ fingerprint: fp, start: 1, end: 6, total: 150, range: { from: 1, to: 150 } });
    expect(read[0]?.recipes[0]?.title).toBe('מתכון מעמוד 1');
    expect(read[0]?.recipes[0]?.cover).toEqual({ image: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3 });
  });

  it('uses the key "<fingerprint>:<start>" in the database "cookbook-import-book", store "windows"', async () => {
    expect(BOOK_DB).toBe('cookbook-import-book');
    const fp = fingerprintOf(FILE, UID_A);
    await putWindow(win(fp, 6));
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(BOOK_DB);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const keys = await new Promise<IDBValidKey[]>((res) => {
      const r = db.transaction('windows').objectStore('windows').getAllKeys();
      r.onsuccess = () => res(r.result);
    });
    db.close();
    expect(keys).toEqual([`${fp}:6`]);
  });

  it('returns the windows of one scan in page order, and none of another file or another person', async () => {
    const mine = fingerprintOf(FILE, UID_A);
    const theirs = fingerprintOf(FILE, UID_B);
    const other = fingerprintOf({ ...FILE, name: 'ספר אחר.pdf' }, UID_A);
    for (const s of [11, 1, 6]) await putWindow(win(mine, s));
    await putWindow(win(theirs, 1));
    await putWindow(win(other, 1));
    expect((await storedWindowsOf(mine)).map((w) => w.start)).toEqual([1, 6, 11]);
    expect((await storedWindowsOf(theirs)).map((w) => w.start)).toEqual([1]);
    expect(await storedWindowsOf(fingerprintOf(FILE, 'uNobody0000000000000'))).toEqual([]);
  });

  it('the same window stored again replaces the old one (a retried window)', async () => {
    const fp = fingerprintOf(FILE, UID_A);
    await putWindow(win(fp, 6, { recipes: [recipe('ישן')] }));
    await putWindow(win(fp, 6, { recipes: [recipe('חדש'), recipe('עוד אחד')] }));
    const read = await storedWindowsOf(fp);
    expect(read).toHaveLength(1);
    expect(read[0]?.recipes.map((r) => r.title)).toEqual(['חדש', 'עוד אחד']);
  });

  it('keeps text only: a page image can never be stored', async () => {
    const fp = fingerprintOf(FILE, UID_A);
    const bad = { ...win(fp, 1), image: new Blob([new Uint8Array(10)], { type: 'image/webp' }), pages: [new Blob(['x'])], recipes: [{ ...recipe('עוגה'), thumb: new Blob(['x']) }] } as unknown as StoredWindow;
    await putWindow(bad);
    const raw = JSON.stringify(await storedWindowsOf(fp));
    expect(raw).not.toContain('Blob');
    const read = await storedWindowsOf(fp);
    expect(Object.keys(read[0] ?? {}).sort()).toEqual(['end', 'fingerprint', 'range', 'recipes', 'savedAt', 'start', 'total']);
    expect(Object.keys(read[0]?.recipes[0] ?? {})).not.toContain('thumb');
  });

  it('forgetBook removes one scan\'s windows only', async () => {
    const mine = fingerprintOf(FILE, UID_A);
    const other = fingerprintOf({ ...FILE, name: 'ספר אחר.pdf' }, UID_A);
    await putWindow(win(mine, 1));
    await putWindow(win(mine, 6));
    await putWindow(win(other, 1));
    await forgetBook(mine);
    expect(await storedWindowsOf(mine)).toEqual([]);
    expect(await storedWindowsOf(other)).toHaveLength(1);
  });
});

describe('purging old entries', () => {
  it('removes entries older than 7 days and keeps the newer ones', async () => {
    expect(BOOK_STORE_MAX_AGE_MS).toBe(7 * DAY);
    const fp = fingerprintOf(FILE, UID_A);
    await putWindow(win(fp, 1, { savedAt: NOW - 8 * DAY }));
    await putWindow(win(fp, 6, { savedAt: NOW - 7 * DAY - 1 }));
    await putWindow(win(fp, 11, { savedAt: NOW - 6 * DAY }));
    await putWindow(win(fp, 16, { savedAt: NOW }));
    await purgeOldWindows(NOW);
    expect((await storedWindowsOf(fp)).map((w) => w.start)).toEqual([11, 16]);
  });

  it('removes unreadable entries too (a wrong shape is never offered)', async () => {
    const fp = fingerprintOf(FILE, UID_A);
    await putWindow(win(fp, 1));
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open(BOOK_DB);
      r.onsuccess = () => res(r.result);
    });
    await new Promise<void>((res) => {
      const tx = db.transaction('windows', 'readwrite');
      tx.objectStore('windows').put({ key: `${fp}:6`, junk: true });
      tx.oncomplete = () => res();
    });
    db.close();
    await purgeOldWindows(NOW);
    expect((await storedWindowsOf(fp)).map((w) => w.start)).toEqual([1]);
  });

  it('a purge of an empty or missing database is fine', async () => {
    await expect(purgeOldWindows(NOW)).resolves.toBeUndefined();
  });
});

describe('deleteBookDatabase', () => {
  const dbNames = async () => (await indexedDB.databases()).map((d) => d.name);

  it('removes the whole database (sign-out, account deletion, another person on the device)', async () => {
    await putWindow(win(fingerprintOf(FILE, UID_A), 1));
    expect(await dbNames()).toContain(BOOK_DB);
    await deleteBookDatabase();
    expect(await dbNames()).not.toContain(BOOK_DB);
    expect(await storedWindowsOf(fingerprintOf(FILE, UID_A))).toEqual([]);
  });

  it('works when there is no database, and the store can be used again afterwards', async () => {
    await expect(deleteBookDatabase()).resolves.toBeUndefined();
    await putWindow(win(fingerprintOf(FILE, UID_A), 1));
    expect(await storedWindowsOf(fingerprintOf(FILE, UID_A))).toHaveLength(1);
  });
});

describe('a browser without IndexedDB (private mode, an old browser)', () => {
  it('never throws: a scan simply cannot be resumed', async () => {
    (globalThis as { indexedDB: unknown }).indexedDB = undefined;
    const fp = fingerprintOf(FILE, UID_A);
    await expect(putWindow(win(fp, 1))).resolves.toBeUndefined();
    await expect(storedWindowsOf(fp)).resolves.toEqual([]);
    await expect(forgetBook(fp)).resolves.toBeUndefined();
    await expect(purgeOldWindows(NOW)).resolves.toBeUndefined();
    await expect(deleteBookDatabase()).resolves.toBeUndefined();
  });

  it('an open that fails is the same', async () => {
    (globalThis as { indexedDB: unknown }).indexedDB = {
      open: () => {
        throw new Error('SecurityError');
      },
      deleteDatabase: () => {
        throw new Error('SecurityError');
      },
    };
    const fp = fingerprintOf(FILE, UID_A);
    await expect(putWindow(win(fp, 1))).resolves.toBeUndefined();
    await expect(storedWindowsOf(fp)).resolves.toEqual([]);
    await expect(deleteBookDatabase()).resolves.toBeUndefined();
  });
});
