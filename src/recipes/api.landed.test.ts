import { beforeEach, describe, expect, it, vi } from 'vitest';

// IMPORT_PLAN F6 (Fable review L7): `recipeLanded` asks the server whether a bulk-saved recipe is there. It is
// there when this person created it, whatever its version is by now (someone may have edited it since).

const getDocFromServer = vi.fn();

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: () => Promise.resolve('') }));
vi.mock('../images/upload', () => ({ destroyImage: () => Promise.resolve() }));
vi.mock('../community/api', () => ({ entriesOf: () => Promise.resolve({ madeIt: [], comments: [] }) }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return { ...real, doc: () => ({ path: 'families/f/recipes/r' }), collection: () => ({ path: 'families/f/recipes' }), getDocFromServer: (ref: unknown) => getDocFromServer(ref) };
});

const { recipeLanded } = await import('./api');

const FAMILY = 'fAvraham000000000001';
const ID = 'rKubehSelek0000000001';
const ME = 'uSavta0000000000000000000001';
const snap = (data: Record<string, unknown> | null, pending = false) => ({ exists: () => data !== null, data: () => data ?? {}, metadata: { hasPendingWrites: pending } });

describe('recipeLanded', () => {
  beforeEach(() => {
    getDocFromServer.mockReset(); // (not returned: a function returned from beforeEach is run by the runner as a clean-up)
  });

  it('is true for a recipe this person created, at version 1', async () => {
    getDocFromServer.mockResolvedValue(snap({ createdBy: ME, version: 1 }));
    expect(await recipeLanded(FAMILY, ID, ME)).toBe(true);
  });

  it('is still true after someone edited it (version 2, 7 ...): it is saved', async () => {
    for (const version of [2, 7]) {
      getDocFromServer.mockResolvedValue(snap({ createdBy: ME, version }));
      expect(await recipeLanded(FAMILY, ID, ME), String(version)).toBe(true);
    }
  });

  it('is false for a recipe someone else created, a missing one, one whose write is still on its way, and an unreachable server', async () => {
    getDocFromServer.mockResolvedValue(snap({ createdBy: 'uSomeoneElse000000000000000001', version: 1 }));
    expect(await recipeLanded(FAMILY, ID, ME)).toBe(false);
    getDocFromServer.mockResolvedValue(snap(null));
    expect(await recipeLanded(FAMILY, ID, ME)).toBe(false);
    getDocFromServer.mockResolvedValue(snap({ createdBy: ME, version: 1 }, true));
    expect(await recipeLanded(FAMILY, ID, ME)).toBe(false);
    getDocFromServer.mockImplementation(() => Promise.reject(new Error('offline')));
    expect(await recipeLanded(FAMILY, ID, ME)).toBe(false);
  });

  it('a stand-in without a creator (a soft-deleted shell) is not a saved recipe', async () => {
    getDocFromServer.mockResolvedValue(snap({ title: 'מישהו כבר שמר כאן', version: 1 }));
    expect(await recipeLanded(FAMILY, ID, ME)).toBe(false);
  });
});
