import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MANUAL_SOURCE } from '../model/recipe';
import { CreateNotConfirmedError } from './saveOrchestrator';

// CI 43589050351: an edit of a just-created recipe waits for the server to confirm the create
// (`confirmedRecipe`), so it can write the stored createdAt back. The listener is faked here.

type Snap = { exists: () => boolean; data: () => Record<string, unknown>; metadata: { hasPendingWrites: boolean } };
let emit: ((s: Snap) => void) | null = null;
let fail: ((e: unknown) => void) | null = null;
const unsubscribe = vi.fn();
const setDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: () => Promise.resolve('') }));
vi.mock('../images/upload', () => ({ destroyImage: () => Promise.resolve() }));
vi.mock('../community/api', () => ({ entriesOf: () => Promise.resolve({ madeIt: [], comments: [] }) }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    doc: () => ({ path: 'families/f/recipes/r' }),
    collection: () => ({ path: 'families/f/recipes' }),
    setDoc: (ref: unknown, d: Record<string, unknown>) => setDoc(ref, d),
    onSnapshot: (_ref: unknown, _opts: unknown, next: (s: Snap) => void, error: (e: unknown) => void) => {
      emit = next;
      fail = error;
      return unsubscribe;
    },
  };
});

const { confirmedRecipe, restoreRecipe, saveLayout, saveRecipe, setVersionLabel, trashRecipe } = await import('./api');
const { contentOf, parseRecipe } = await import('../model/recipe');
const { defaultLayout } = await import('../model/layout');

const FAMILY = 'fAvraham000000000001';
const ID = 'rGezerShoshana0000001';
const CREATED = new Timestamp(1_794_566_142, 101_000_000);
const data = (createdAt: unknown) => ({
  title: 'עוגת גזר של דודה שושנה',
  source: { ...MANUAL_SOURCE },
  createdBy: 'uSavta0000000000000000000001',
  createdAt,
  updatedAt: createdAt,
  version: 1,
  schemaVersion: 2,
  deletedAt: null,
  deletedBy: null,
});
const snap = (pending: boolean, d: Record<string, unknown> | null): Snap => ({ exists: () => d !== null, data: () => d ?? {}, metadata: { hasPendingWrites: pending } });

describe('confirmedRecipe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    emit = null;
    fail = null;
    unsubscribe.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('ignores the local copy with the write pending and resolves with the confirmed one (createdAt from the server)', async () => {
    const p = confirmedRecipe(FAMILY, ID);
    let done = false;
    void p.then(() => (done = true));
    emit?.(snap(true, data(null)));
    await Promise.resolve();
    expect(done).toBe(false);
    emit?.(snap(false, data(CREATED)));
    const r = await p;
    expect(r?.createdAtRaw).toBe(CREATED);
    expect(r?.title).toBe('עוגת גזר של דודה שושנה');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('resolves with null when the server refused the create (the local copy is gone)', async () => {
    const p = confirmedRecipe(FAMILY, ID);
    emit?.(snap(false, null));
    await expect(p).resolves.toBeNull();
  });

  it('gives up after the timeout with CreateNotConfirmedError, and stops listening', async () => {
    const p = confirmedRecipe(FAMILY, ID, 20_000);
    emit?.(snap(true, data(null)));
    const settled = expect(p).rejects.toBeInstanceOf(CreateNotConfirmedError);
    vi.advanceTimersByTime(20_000);
    await settled;
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    emit?.(snap(false, data(CREATED))); // a late answer changes nothing
  });

  it('passes the listener error on (e.g. the membership was removed meanwhile)', async () => {
    const p = confirmedRecipe(FAMILY, ID);
    fail?.(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
    await expect(p).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

// Every write that sends createdAt back (trash, restore/undo, the version label, the page layout)
// waits the same way when the create is unconfirmed, and only then.
describe('writes of a recipe whose create the server has not confirmed', () => {
  const user = { uid: 'uSavta0000000000000000000001' } as User;
  const pending = () => parseRecipe(ID, data(null));
  const stored = () => parseRecipe(ID, data(CREATED));
  const writes: [string, (r: ReturnType<typeof stored>) => Promise<void>][] = [
    ['saveRecipe', (r) => saveRecipe(user, FAMILY, r, { ...contentOf(r), title: 'עוגת גזר, בלי סוכר' }, r.version)],
    ['trashRecipe', (r) => trashRecipe(user, FAMILY, r)],
    ['restoreRecipe', (r) => restoreRecipe(user, FAMILY, r)],
    ['setVersionLabel', (r) => setVersionLabel(user, FAMILY, r, 'הגרסה של שושנה')],
    ['saveLayout', (r) => saveLayout(user, FAMILY, r, defaultLayout(), r.version)],
  ];

  beforeEach(() => {
    emit = null;
    setDoc.mockClear();
  });

  for (const [name, write] of writes) {
    it(`${name}: a stored recipe is written at once (no listener, no wait)`, () => {
      void write(stored());
      expect(setDoc).toHaveBeenCalledTimes(1); // synchronously: the local cache shows it straight away
      expect(emit).toBeNull();
      expect(setDoc.mock.calls[0]?.[1]?.createdAt).toBe(CREATED);
    });

    it(`${name}: a pending create is written only after the server confirmed it, with the stored createdAt`, async () => {
      const p = write(pending());
      await Promise.resolve();
      expect(setDoc).not.toHaveBeenCalled();
      emit?.(snap(true, data(null)));
      await Promise.resolve();
      expect(setDoc).not.toHaveBeenCalled();
      emit?.(snap(false, data(CREATED)));
      await p;
      expect(setDoc).toHaveBeenCalledTimes(1);
      expect(setDoc.mock.calls[0]?.[1]?.createdAt).toBe(CREATED);
      expect(setDoc.mock.calls[0]?.[1]?.version).toBe(2);
    });
  }

  it('a refused create is an error with its own message code, and nothing is written', async () => {
    const p = trashRecipe(user, FAMILY, pending());
    emit?.(snap(false, null));
    await expect(p).rejects.toMatchObject({ code: 'cookbook/create-refused' });
    expect(setDoc).not.toHaveBeenCalled();
  });
});
