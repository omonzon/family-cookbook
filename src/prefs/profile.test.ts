import { Timestamp } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ui-1113 / CI phase8.spec.ts:68: the consent gate opened before the server had stored the
// consent. acceptLegal published "accepted" to the app at once (and the users/{uid} listener's
// latency-compensated snapshot did the same), so the family form appeared even if the write was
// still in flight or was later refused. Consent counts only once the server recorded its time.

let resolveWrite: () => void = () => {};
const setDoc = vi.fn(() => new Promise<void>((r) => (resolveWrite = r)));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return { ...real, doc: () => ({ path: 'users/u' }), setDoc: () => setDoc() };
});

const publishProfile = vi.fn();
vi.mock('./profileStore', () => ({ publishProfile: (...a: unknown[]) => publishProfile(...a) }));

const { acceptLegal, parseProfile } = await import('./profile');
const { readCachedProfile } = await import('../pwa/localSnapshot');

const UID = 'uNewbie000000000000000000001';

describe('consent is accepted only once the server stored it', () => {
  beforeEach(() => {
    localStorage.clear();
    publishProfile.mockClear();
    setDoc.mockClear();
  });

  it('a pending write (acceptedAt not yet the server time) is not an acceptance', () => {
    expect(parseProfile({ legal: { version: '2026-11-08', acceptedAt: null } }).legalVersion).toBeNull();
  });

  it('a stored acceptance carries its version', () => {
    expect(parseProfile({ legal: { version: '2026-11-08', acceptedAt: new Timestamp(1_794_566_000, 0) } }).legalVersion).toBe('2026-11-08');
  });

  it('no legal map: not accepted', () => {
    expect(parseProfile({ theme: 'dark' }).legalVersion).toBeNull();
    expect(parseProfile(undefined)).toEqual({});
  });

  it('acceptLegal does not tell the app "accepted" before the server answers', async () => {
    const done = acceptLegal(UID, '2026-11-08');
    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(publishProfile).not.toHaveBeenCalled();
    expect(readCachedProfile(UID)?.legalVersion).toBeUndefined();
    resolveWrite();
    await done;
    // The users/{uid} listener publishes it, once the snapshot carries the server's time.
    expect(publishProfile).not.toHaveBeenCalled();
  });
});
