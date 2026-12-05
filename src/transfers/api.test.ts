import { Timestamp, type Firestore } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransferRecipe } from '../model/transferSchema';

// Item 6: the send writes each transfer document with the quota doc in one transaction (like the
// book invites), never looks the address up, and account deletion removes what I sent and blocked.

type Data = Record<string, unknown>;
const store = new Map<string, Data>();
const writes: { path: string; data: Data }[] = [];
const deleted: string[] = [];
const updates: { path: string; data: Data }[] = [];
let auto = 0;
const SERVER_TIME = { __server: true };

vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  return {
    ...real,
    collection: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
    doc: (base: unknown, ...segs: string[]) => {
      if (segs.length) return ref(segs.join('/'));
      const id = `Auto${String(++auto).padStart(16, '0')}`;
      return ref(`${(base as { path: string }).path}/${id}`);
    },
    serverTimestamp: () => SERVER_TIME,
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
      const pending: { path: string; data: Data }[] = [];
      await fn({
        get: async (r: { path: string }) => ({ exists: () => store.has(r.path), data: () => store.get(r.path) }),
        set: (r: { path: string }, data: Data) => pending.push({ path: r.path, data }),
      });
      for (const w of pending) {
        // As the server stores it: the server time becomes a Timestamp.
        store.set(w.path, Object.fromEntries(Object.entries(w.data).map(([k, v]) => [k, v === SERVER_TIME ? real.Timestamp.fromMillis(NOW) : v])));
        writes.push(w);
      }
    },
    query: (c: { path: string }, w: { field: string; value: unknown }) => ({ path: c.path, where: w }),
    where: (field: string, _op: string, value: unknown) => ({ field, value }),
    getDocs: async (q: { path: string; where?: { field: string; value: unknown } }) => ({
      docs: [...store.entries()]
        .filter(([p, d]) => p.startsWith(`${q.path}/`) && p.split('/').length === q.path.split('/').length + 1 && (!q.where || d[q.where.field] === q.where.value))
        .map(([p]) => ({ ref: ref(p) })),
    }),
    updateDoc: async (r: { path: string }, data: Data) => {
      updates.push({ path: r.path, data });
    },
    writeBatch: () => {
      const dels: string[] = [];
      return { delete: (r: { path: string }) => dels.push(r.path), commit: async () => void deleted.push(...dels) };
    },
  };
});

const { TransferEmailError, TransferLimitError, TransferNotVerifiedError, TransferSelfError, declineTransferIn, deleteMyTransferDataIn, expireTransferIn, sendTransfersIn } = await import('./api');

const db = {} as Firestore;
const ME = { uid: 'uLevi000000000000000000000001', email: 'Rachel.Levi@Example.com', emailVerified: true };
const FROM = 'fLevi0000000000000001';
const NOW = Date.parse('2026-11-16T10:00:00Z');
const one = (title: string): TransferRecipe => ({ content: { title } as TransferRecipe['content'], options: {} });

beforeEach(() => {
  store.clear();
  writes.length = 0;
  deleted.length = 0;
  updates.length = 0;
  auto = 0;
  store.set(`families/${FROM}`, { name: 'משפחת לוי' });
  store.set(`families/${FROM}/members/${ME.uid}`, { displayName: 'רחל לוי', role: 'editor' });
});

describe('sendTransfersIn', () => {
  it('one transaction per document: the transfer and the quota naming it; same batchId; names copied from the book and the member', async () => {
    const out = await sendTransfersIn(db, ME, FROM, ' Dana.Cohen@Example.com ', [[one('קובה')], [one('עוגה'), one('<img src=x onerror=alert(1)>')]], () => NOW);
    expect(out.ids).toHaveLength(2);
    const docs = writes.filter((w) => w.path.startsWith('recipeTransfers/'));
    expect(docs.map((d) => d.data.part)).toEqual([1, 2]);
    const first = docs[0]?.data;
    expect(first).toMatchObject({
      fromUid: ME.uid,
      fromFamilyId: FROM,
      fromFamilyName: 'משפחת לוי',
      fromName: 'רחל לוי',
      fromEmail: 'rachel.levi@example.com',
      toEmail: 'dana.cohen@example.com',
      batchId: out.batchId,
      parts: 2,
      recipeCount: 1,
      status: 'pending',
      toFamilyId: null,
      decidedBy: null,
      decidedAt: null,
      acceptedCount: null,
      createdAt: SERVER_TIME,
    });
    expect(Object.keys(first ?? {}).sort()).toEqual(
      ['acceptedCount', 'batchId', 'createdAt', 'decidedAt', 'decidedBy', 'expiresAt', 'fromEmail', 'fromFamilyId', 'fromFamilyName', 'fromName', 'fromUid', 'part', 'parts', 'recipeCount', 'recipes', 'status', 'toEmail', 'toFamilyId'].sort(),
    );
    const exp = (first?.expiresAt as Timestamp).toMillis();
    expect(exp).toBeLessThan(NOW + 30 * 86_400_000);
    expect(exp).toBeGreaterThan(NOW + 29 * 86_400_000);
    const quotas = writes.filter((w) => w.path === `recipeTransferQuota/${ME.uid}`);
    expect(quotas.map((q) => [q.data.count, q.data.lastTransferId])).toEqual([
      [1, out.ids[0]],
      [2, out.ids[1]],
    ]);
    expect(quotas[0]?.data.windowStart).toBe(SERVER_TIME);
  });

  it('a member without a display name sends an empty name', async () => {
    store.set(`families/${FROM}/members/${ME.uid}`, { role: 'owner' });
    await sendTransfersIn(db, ME, FROM, 'dana.cohen@example.com', [[one('קובה')]], () => NOW);
    expect(writes.find((w) => w.path.startsWith('recipeTransfers/'))?.data.fromName).toBe('');
  });

  it('the daily quota: 20 documents per 24 hours, checked for the whole send before anything is written', async () => {
    store.set(`recipeTransferQuota/${ME.uid}`, { windowStart: Timestamp.fromMillis(NOW - 3_600_000), count: 18, lastTransferId: 'Old0000000000000000001' });
    await expect(sendTransfersIn(db, ME, FROM, 'dana.cohen@example.com', [[one('א')], [one('ב')], [one('ג')]], () => NOW)).rejects.toThrow(TransferLimitError);
    expect(writes).toEqual([]);
    await expect(sendTransfersIn(db, ME, FROM, 'dana.cohen@example.com', [[one('א')], [one('ב')]], () => NOW)).resolves.toBeTruthy();
    expect(new TransferLimitError().message).toContain('24 שעות');
  });

  it('an old window starts again at 1', async () => {
    store.set(`recipeTransferQuota/${ME.uid}`, { windowStart: Timestamp.fromMillis(NOW - 25 * 3_600_000), count: 20, lastTransferId: 'Old0000000000000000001' });
    await sendTransfersIn(db, ME, FROM, 'dana.cohen@example.com', [[one('קובה')]], () => NOW);
    expect(writes.find((w) => w.path.startsWith('recipeTransferQuota/'))?.data.count).toBe(1);
  });

  it('refuses a bad address, my own address and an unverified account, before writing', async () => {
    await expect(sendTransfersIn(db, ME, FROM, 'לא מייל', [[one('קובה')]], () => NOW)).rejects.toThrow(TransferEmailError);
    await expect(sendTransfersIn(db, ME, FROM, 'RACHEL.levi@example.com', [[one('קובה')]], () => NOW)).rejects.toThrow(TransferSelfError);
    await expect(sendTransfersIn(db, { ...ME, emailVerified: false }, FROM, 'dana.cohen@example.com', [[one('קובה')]], () => NOW)).rejects.toThrow(TransferNotVerifiedError);
    expect(writes).toEqual([]);
  });
});

describe('deleteMyTransferDataIn', () => {
  it('deletes the transfers I sent and my blocked senders, nobody else’s', async () => {
    store.set('recipeTransfers/Mine0000000000000001', { fromUid: ME.uid });
    store.set('recipeTransfers/Theirs00000000000001', { fromUid: 'uOther00000000000000000000001' });
    store.set(`users/${ME.uid}/blockedSenders/uSpam000000000000000000000001`, { label: 'ספאם' });
    store.set('users/uOther00000000000000000000001/blockedSenders/uX', { label: 'x' });
    expect(await deleteMyTransferDataIn(db, ME.uid)).toBe(2);
    expect(deleted.sort()).toEqual(['recipeTransfers/Mine0000000000000001', `users/${ME.uid}/blockedSenders/uSpam000000000000000000000001`].sort());
  });
});

// S10: the automatic clean-up of an expired transfer is its own write (no decidedBy), which the
// rules allow only once the SERVER time has passed expiresAt; a decline by hand still names who decided.
describe('expireTransferIn / declineTransferIn', () => {
  const T_ID = 'tExp7kQ2mZ9xLp3Rt8Wv';
  it('expiring before a claim: status, the server time and the recipes emptied; nobody named', async () => {
    await expireTransferIn(db, { id: T_ID, toFamilyId: null });
    expect(updates).toEqual([{ path: `recipeTransfers/${T_ID}`, data: { status: 'declined', decidedAt: SERVER_TIME, recipes: [] } }]);
  });
  it('expiring after a claim also sets the count to 0', async () => {
    await expireTransferIn(db, { id: T_ID, toFamilyId: 'fBook0000000000000002' });
    expect(updates[0]?.data).toEqual({ status: 'declined', decidedAt: SERVER_TIME, recipes: [], acceptedCount: 0 });
    expect(updates[0]?.data).not.toHaveProperty('decidedBy');
  });
  it('a decline by hand names the person who declined', async () => {
    await declineTransferIn(db, { id: T_ID, toFamilyId: null }, ME.uid);
    expect(updates[0]?.data).toEqual({ status: 'declined', decidedBy: ME.uid, decidedAt: SERVER_TIME, recipes: [] });
  });
});
