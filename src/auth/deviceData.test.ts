import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOK_DB, fingerprintOf, putWindow, storedWindowsOf } from '../import/bookStore';
import { clearDeviceData, syncDeviceOwner, WAS_SIGNED_IN_KEY, wasSignedIn } from './deviceData';

// UX D2: `cookbook.wasSignedIn` = "1" is a non-sensitive hint ("this device had a signed-in person")
// read at start-up so the signed-in chunk can be fetched while Firebase Auth is still checking.
// It is set on sign-in and removed on sign-out, on clearDeviceData and on account deletion.

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('the "was signed in" hint', () => {
  it('uses the key cookbook.wasSignedIn and holds nothing but "1"', () => {
    expect(WAS_SIGNED_IN_KEY).toBe('cookbook.wasSignedIn');
    syncDeviceOwner('uA1b2C3d4E5f6G7h8I9j');
    expect(localStorage.getItem(WAS_SIGNED_IN_KEY)).toBe('1');
  });

  it('is set when a person is signed in, and wasSignedIn() reads it', () => {
    expect(wasSignedIn()).toBe(false);
    syncDeviceOwner('uA1b2C3d4E5f6G7h8I9j');
    expect(wasSignedIn()).toBe(true);
  });

  it('is removed on sign-out (auth reports no user)', () => {
    syncDeviceOwner('uA1b2C3d4E5f6G7h8I9j');
    syncDeviceOwner(null);
    expect(localStorage.getItem(WAS_SIGNED_IN_KEY)).toBeNull();
    expect(wasSignedIn()).toBe(false);
  });

  it('is removed by clearDeviceData (sign-out and account deletion both run it)', () => {
    localStorage.setItem(WAS_SIGNED_IN_KEY, '1');
    clearDeviceData();
    expect(localStorage.getItem(WAS_SIGNED_IN_KEY)).toBeNull();
  });

  it('stays for the next person when the signed-in person changes without a sign-out', () => {
    syncDeviceOwner('uPersonA00000000000000');
    syncDeviceOwner('uPersonB00000000000000'); // clears A's data, then B is signed in
    expect(localStorage.getItem(WAS_SIGNED_IN_KEY)).toBe('1');
  });

  it('any other value is not a hint', () => {
    for (const v of ['0', 'true', '', 'yes']) {
      localStorage.setItem(WAS_SIGNED_IN_KEY, v);
      expect(wasSignedIn(), v).toBe(false);
    }
  });

  it('survives storage that throws (private mode, blocked storage)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => syncDeviceOwner('uA1b2C3d4E5f6G7h8I9j')).not.toThrow();
    expect(() => syncDeviceOwner(null)).not.toThrow();
    expect(() => clearDeviceData()).not.toThrow();
    expect(wasSignedIn()).toBe(false);
  });
});

// IMPORT_PLAN F7: the finished windows of a book scan (the recipes the AI returned, kept in IndexedDB so a
// reload does not lose a long scan) are the person's own text: they go at sign-out, on account deletion and
// when another person takes over the device, like the editor drafts and the personal AI key.
describe('the book scan database (IMPORT_PLAN F7)', () => {
  const UID_A = 'uAlice8f2LmZ0aTqXy12';
  const UID_B = 'uBob9kX93pWv1RdSzz34';
  const FILE = { name: 'ספר המתכונים של סבתא רחל.pdf', size: 31_457_280, lastModified: 1_794_000_000_000 };
  const kept = async (uid: string) => (await storedWindowsOf(fingerprintOf(FILE, uid))).length;
  const stored = (uid: string) =>
    putWindow({ fingerprint: fingerprintOf(FILE, uid), start: 1, end: 6, total: 150, range: { from: 1, to: 150 }, savedAt: Date.now(), recipes: [] });
  /** Deleting a database is asynchronous: wait for it. */
  const settle = () => new Promise((r) => setTimeout(r, 20));

  beforeEach(() => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  });

  it('clearDeviceData (sign-out and account deletion both run it) removes the database', async () => {
    await stored(UID_A);
    expect(await kept(UID_A)).toBe(1);
    clearDeviceData();
    await settle();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(BOOK_DB);
    expect(await kept(UID_A)).toBe(0);
  });

  it('a sign-out (auth reports no user) removes it', async () => {
    syncDeviceOwner(UID_A);
    await stored(UID_A);
    syncDeviceOwner(null);
    await settle();
    expect(await kept(UID_A)).toBe(0);
  });

  it('a different person signing in without a sign-out finds nothing of the first one\'s scan', async () => {
    syncDeviceOwner(UID_A);
    await stored(UID_A);
    syncDeviceOwner(UID_B);
    await settle();
    expect(await kept(UID_A)).toBe(0);
    expect(await kept(UID_B)).toBe(0);
  });

  it('the same person coming back (a reload) keeps it', async () => {
    syncDeviceOwner(UID_A);
    await stored(UID_A);
    syncDeviceOwner(UID_A);
    await settle();
    expect(await kept(UID_A)).toBe(1);
  });

  it('a person signing in (the app starts) finds entries older than 7 days gone and newer ones kept, without opening the book screen (Fable review L6)', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const fp = fingerprintOf(FILE, UID_A);
    const at = (start: number, savedAt: number) => putWindow({ fingerprint: fp, start, end: start + 5, total: 150, range: { from: 1, to: 150 }, savedAt, recipes: [] });
    await at(1, Date.now() - 8 * DAY);
    await at(6, Date.now() - DAY);
    syncDeviceOwner(UID_A);
    await settle();
    expect((await storedWindowsOf(fp)).map((w) => w.start)).toEqual([6]);
  });

  it('a signed-out start purges nothing (the whole database goes instead)', async () => {
    await stored(UID_A);
    syncDeviceOwner(null);
    await settle();
    expect(await kept(UID_A)).toBe(0);
  });

  it('works when the browser has no IndexedDB (nothing to remove, nothing thrown)', () => {
    (globalThis as { indexedDB: unknown }).indexedDB = undefined;
    expect(() => clearDeviceData()).not.toThrow();
    expect(() => syncDeviceOwner(null)).not.toThrow();
  });
});
