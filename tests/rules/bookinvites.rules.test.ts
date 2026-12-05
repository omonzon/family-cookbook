import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, getDoc, getDocs, collection, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { BookInviteLimitError, BookInviteSelfError, sendBookInviteIn } from '../../src/families/bookInvites';
import { InviteGoneError, InviteUsedError } from '../../src/families/invites';
import { LIST_IDS, seedItems } from '../../src/model/options';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Item 5: a manager of any book invites a person (by email) to open a NEW book of their own, where
// that person is the manager and the inviter is not a member. The invite (familyInvites/{id}) is the
// only way past config/app.creators; a per-manager quota doc (familyInviteQuota/{uid}) caps how many
// invites a manager can create per 24 hours (the rules cannot count documents).
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D';
const NEW_FAM = 'fN3wBk7Hs2Vx9Zc4Lm1P';
const OTHER_FAM = 'fO6pDe0Ty5Ru8Wq2Ia3S';
const INV = 'bI1nVt4Xe7Ra0Kq3Mz6Y'; // 20-char auto-id style
const INV2 = 'bI2oWu5Yf8Sb1Lr4Na7Z';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // creator and manager of A
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // manager of B only
  savta: { uid: 'uSavta4Rm8Xe1Lq5Z', email: 'savta.ruchama@example.com' }, // to be invited, not an allowlisted creator
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' },
} as const;
type Who = keyof typeof USERS;

const DAY = 24 * 60 * 60 * 1000;
let env: RulesTestEnvironment;
const db = (who: Who, opts: { verified?: boolean; email?: string } = {}) =>
  env
    .authenticatedContext(USERS[who].uid, { email: opts.email ?? USERS[who].email, email_verified: opts.verified ?? true })
    .firestore() as unknown as Firestore;
const inviteRef = (d: Firestore, id = INV) => doc(d, `familyInvites/${id}`);
const quotaRef = (d: Firestore, who: Who) => doc(d, `familyInviteQuota/${USERS[who].uid}`);

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const created = Timestamp.fromMillis(Date.now() - DAY);
    await setDoc(doc(s, 'config/app'), { creators: ['someone.else@example.com'] }); // none of the test users
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    const mk = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), mk('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), mk('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), mk('carol', 'viewer'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), mk('dana', 'owner'));
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-bookinv', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const inviteData = (who: Who, via: string, extra: Record<string, unknown> = {}) => ({
  email: USERS.savta.email,
  viaFamilyId: via,
  createdBy: USERS[who].uid,
  createdAt: serverTimestamp(),
  expiresAt: Timestamp.fromMillis(Date.now() + 7 * DAY - 60_000),
  usedBy: null,
  usedAt: null,
  familyId: null,
  ...extra,
});

/** What the client does: the quota doc and the invite, in one batch. */
function sendInvite(who: Who, via: string, opts: { id?: string; extra?: Record<string, unknown>; quota?: Record<string, unknown> | 'none'; first?: boolean } = {}) {
  const d = db(who);
  const id = opts.id ?? INV;
  const b = writeBatch(d);
  if (opts.quota !== 'none') {
    const q = opts.quota ?? { windowStart: serverTimestamp(), count: 1, lastInviteId: id };
    if (opts.first === false) b.update(quotaRef(d, who), q);
    else b.set(quotaRef(d, who), q);
  }
  b.set(inviteRef(d, id), inviteData(who, via, opts.extra));
  return b.commit();
}

async function seedQuota(who: Who, count: number, hoursAgo: number, lastInviteId = 'qOld0000000000000001') {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore() as unknown as Firestore, `familyInviteQuota/${USERS[who].uid}`), {
      windowStart: Timestamp.fromMillis(Date.now() - hoursAgo * 3_600_000),
      count,
      lastInviteId,
    });
  });
}

describe('creating an invite to open a new book', () => {
  it('a manager of a book creates one, with the quota doc in the same batch', async () => {
    await assertSucceeds(sendInvite('alice', FAM_A));
    expect((await getDoc(inviteRef(db('alice')))).data()).toMatchObject({ email: USERS.savta.email, viaFamilyId: FAM_A, usedBy: null, familyId: null });
  });
  it('any manager, also of another book', async () => {
    await assertSucceeds(sendInvite('dana', FAM_B));
  });
  it('an editor, a viewer, a stranger and a manager of ANOTHER book cannot', async () => {
    await assertFails(sendInvite('bob', FAM_A));
    await assertFails(sendInvite('carol', FAM_A));
    await assertFails(sendInvite('mallory', FAM_A));
    await assertFails(sendInvite('dana', FAM_A)); // dana manages B, not A
  });
  it('is refused for oneself, a bad email, a long or past expiry, or a pre-filled usedBy / familyId', async () => {
    await assertFails(sendInvite('alice', FAM_A, { extra: { email: USERS.alice.email } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { email: 'not-an-email' } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { email: 'Savta@Example.com' } })); // not lower-case
    await assertFails(sendInvite('alice', FAM_A, { extra: { expiresAt: Timestamp.fromMillis(Date.now() + 8 * DAY) } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { expiresAt: Timestamp.fromMillis(Date.now() - DAY) } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { usedBy: USERS.savta.uid } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { familyId: NEW_FAM } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { createdBy: USERS.bob.uid } }));
    await assertFails(sendInvite('alice', FAM_A, { extra: { extra: 'x' } }));
  });
  it('needs a random id of at least 20 characters', async () => {
    await assertFails(sendInvite('alice', FAM_A, { id: 'short' }));
  });
  it('without the quota doc in the same batch there is no invite', async () => {
    await assertFails(sendInvite('alice', FAM_A, { quota: 'none' }));
    await seedQuota('alice', 1, 1);
    await assertFails(sendInvite('alice', FAM_A, { quota: 'none' }));
    // a quota doc left naming this id from an earlier write does not count: it must change now
    await seedQuota('alice', 1, 1, INV);
    await assertFails(sendInvite('alice', FAM_A, { quota: 'none' }));
  });
  it('the quota must name this very invite, and one increment pays for one invite only', async () => {
    await assertFails(sendInvite('alice', FAM_A, { quota: { windowStart: serverTimestamp(), count: 1, lastInviteId: INV2 } }));
    const d = db('alice');
    const b = writeBatch(d);
    b.set(quotaRef(d, 'alice'), { windowStart: serverTimestamp(), count: 1, lastInviteId: INV });
    b.set(inviteRef(d, INV), inviteData('alice', FAM_A));
    b.set(inviteRef(d, INV2), inviteData('alice', FAM_A));
    await assertFails(b.commit());
  });
});

describe('the quota: at most 10 invites per manager per 24 hours', () => {
  it('the 10th passes, the 11th inside the window is refused', async () => {
    await seedQuota('alice', 9, 2);
    await assertSucceeds(sendInvite('alice', FAM_A, { first: false, quota: { count: 10, lastInviteId: INV } }));
    await assertFails(sendInvite('alice', FAM_A, { id: INV2, first: false, quota: { count: 11, lastInviteId: INV2 } }));
    await assertFails(sendInvite('alice', FAM_A, { id: INV2, first: false, quota: { count: 1, lastInviteId: INV2 } })); // cannot count backwards
    await assertFails(sendInvite('alice', FAM_A, { id: INV2, first: false, quota: { count: 10, windowStart: serverTimestamp(), lastInviteId: INV2 } }));
  });
  it('counts by exactly one', async () => {
    await seedQuota('alice', 3, 2);
    await assertFails(sendInvite('alice', FAM_A, { first: false, quota: { count: 5, lastInviteId: INV } }));
    await assertSucceeds(sendInvite('alice', FAM_A, { first: false, quota: { count: 4, lastInviteId: INV } }));
  });
  it('after the window the count starts again', async () => {
    await seedQuota('alice', 10, 25);
    await assertSucceeds(sendInvite('alice', FAM_A, { first: false, quota: { windowStart: serverTimestamp(), count: 1, lastInviteId: INV } }));
  });
  it('the window cannot be reset early, and the doc cannot be deleted or written for someone else', async () => {
    await seedQuota('alice', 10, 2);
    await assertFails(sendInvite('alice', FAM_A, { first: false, quota: { windowStart: serverTimestamp(), count: 1, lastInviteId: INV } }));
    await assertFails(deleteDoc(quotaRef(db('alice'), 'alice')));
    await assertFails(setDoc(quotaRef(db('mallory'), 'alice'), { windowStart: serverTimestamp(), count: 1, lastInviteId: INV2 }));
    await assertFails(getDoc(quotaRef(db('mallory'), 'alice')));
    await assertSucceeds(getDoc(quotaRef(db('alice'), 'alice')));
  });
  it('a first quota doc must start at one', async () => {
    await assertFails(sendInvite('alice', FAM_A, { quota: { windowStart: serverTimestamp(), count: 0, lastInviteId: INV } }));
    await assertFails(sendInvite('alice', FAM_A, { quota: { windowStart: serverTimestamp(), count: 5, lastInviteId: INV } }));
  });
});

describe('reading', () => {
  beforeEach(async () => {
    await sendInvite('alice', FAM_A);
  });
  it('the inviter reads and lists their own; others cannot list or read', async () => {
    await assertSucceeds(getDoc(inviteRef(db('alice'))));
    expect((await getDocs(query(collection(db('alice'), 'familyInvites'), where('createdBy', '==', USERS.alice.uid)))).size).toBe(1);
    await assertFails(getDocs(query(collection(db('bob'), 'familyInvites'), where('createdBy', '==', USERS.alice.uid))));
    await assertFails(getDocs(collection(db('alice'), 'familyInvites')));
    await assertFails(getDoc(inviteRef(db('bob'))));
    await assertFails(getDoc(inviteRef(db('mallory'))));
  });
  it('the invited address reads it (verified only)', async () => {
    await assertSucceeds(getDoc(inviteRef(db('savta'))));
    await assertFails(getDoc(inviteRef(db('savta', { verified: false }))));
    await assertSucceeds(getDoc(inviteRef(db('savta', { email: 'Savta.Ruchama@Example.com' })))); // case-insensitive
  });
});

describe('opening the new book with an invite', () => {
  const fam = (d: Firestore, f = NEW_FAM) => doc(d, `families/${f}`);
  /** What the invitee's app does: family, owner member, profile, one seed list, and the invite marked used. */
  function redeem(who: Who, opts: { id?: string; famId?: string; claim?: string; famExtra?: Record<string, unknown>; memberExtra?: Record<string, unknown>; skipInvite?: boolean; ownerUid?: string; d?: Firestore } = {}) {
    const d = opts.d ?? db(who);
    const id = opts.id ?? INV;
    const f = opts.famId ?? NEW_FAM;
    const b = writeBatch(d);
    b.set(fam(d, f), {
      name: 'משפחת רוחמה',
      ownerUid: opts.ownerUid ?? USERS[who].uid,
      createdAt: serverTimestamp(),
      schemaVersion: 1,
      kitniyotOnPassover: false,
      fromFamilyInviteId: id,
      ...opts.famExtra,
    });
    b.set(doc(d, `families/${f}/members/${USERS[who].uid}`), { uid: USERS[who].uid, email: USERS[who].email, displayName: 'סבתא רוחמה', role: 'owner', joinedAt: serverTimestamp(), ...opts.memberExtra });
    b.set(doc(d, `users/${USERS[who].uid}`), { lastFamilyId: f, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
    // Every option list with its starting items, as the app writes them: the lookup budget of the real batch.
    for (const list of LIST_IDS) {
      b.set(doc(d, `families/${f}/options/${list}`), { seededAt: serverTimestamp(), schemaVersion: 1 });
      for (const s of seedItems(list)) b.set(doc(collection(d, `families/${f}/options/${list}/items`)), s);
    }
    if (!opts.skipInvite) b.update(inviteRef(d, id), { usedBy: USERS[who].uid, usedAt: serverTimestamp(), familyId: opts.claim ?? f });
    return b.commit();
  }
  beforeEach(async () => {
    await sendInvite('alice', FAM_A);
  });

  it('the invited person opens a book where they are the manager and the inviter is not a member', async () => {
    await assertSucceeds(redeem('savta'));
    const s = db('savta');
    expect((await getDoc(fam(s))).data()).toMatchObject({ ownerUid: USERS.savta.uid, fromFamilyInviteId: INV });
    expect((await getDoc(doc(s, `families/${NEW_FAM}/members/${USERS.savta.uid}`))).data()?.role).toBe('owner');
    expect((await getDoc(inviteRef(s))).data()).toMatchObject({ usedBy: USERS.savta.uid, familyId: NEW_FAM });
    await assertFails(getDoc(doc(db('alice'), `families/${NEW_FAM}`))); // alice has no access
    await env.withSecurityRulesDisabled(async (ctx) => {
      expect((await getDoc(doc(ctx.firestore() as unknown as Firestore, `families/${NEW_FAM}/members/${USERS.alice.uid}`))).exists()).toBe(false);
    });
  });
  it('without an invite, a non-creator still cannot open a book', async () => {
    const d = db('savta');
    const b = writeBatch(d);
    b.set(fam(d), { name: 'משפחת רוחמה', ownerUid: USERS.savta.uid, createdAt: serverTimestamp(), schemaVersion: 1 });
    b.set(doc(d, `families/${NEW_FAM}/members/${USERS.savta.uid}`), { uid: USERS.savta.uid, email: USERS.savta.email, role: 'owner', joinedAt: serverTimestamp() });
    await assertFails(b.commit());
  });
  it('the invite must be marked used in the same batch', async () => {
    await assertFails(redeem('savta', { skipInvite: true }));
  });
  it('another address, an unverified one, an expired or a used invite do not work', async () => {
    await assertFails(redeem('mallory'));
    await assertFails(redeem('savta', { d: db('savta', { verified: false }) }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, `familyInvites/${INV}`), { expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    });
    await assertFails(redeem('savta'));
  });
  it('an invite works once', async () => {
    await assertSucceeds(redeem('savta'));
    await assertFails(redeem('savta', { famId: OTHER_FAM }));
  });
  it('one invite cannot open two books in one batch, nor claim a book that exists', async () => {
    const d = db('savta');
    const b = writeBatch(d);
    for (const f of [NEW_FAM, OTHER_FAM]) {
      b.set(fam(d, f), { name: 'משפחת רוחמה', ownerUid: USERS.savta.uid, createdAt: serverTimestamp(), schemaVersion: 1, fromFamilyInviteId: INV });
      b.set(doc(d, `families/${f}/members/${USERS.savta.uid}`), { uid: USERS.savta.uid, email: USERS.savta.email, role: 'owner', joinedAt: serverTimestamp() });
    }
    b.update(inviteRef(d), { usedBy: USERS.savta.uid, usedAt: serverTimestamp(), familyId: NEW_FAM });
    await assertFails(b.commit());
    await assertFails(redeem('savta', { famId: FAM_A, claim: FAM_A })); // an existing book
  });
  it('the invite must name the book that is created', async () => {
    await assertFails(redeem('savta', { claim: OTHER_FAM }));
  });
  it('the new manager is the invitee: not the inviter, not an editor', async () => {
    await assertFails(redeem('savta', { ownerUid: USERS.alice.uid }));
    await assertFails(redeem('savta', { memberExtra: { role: 'editor' } }));
  });
  it('a book cannot carry another invite id or extra fields', async () => {
    await assertFails(redeem('savta', { id: INV2 }));
    await assertFails(redeem('savta', { famExtra: { admin: true } }));
  });
  it('the new manager does not become a creator: a second book needs a second invite', async () => {
    await assertSucceeds(redeem('savta'));
    const d = db('savta');
    const b = writeBatch(d);
    b.set(fam(d, OTHER_FAM), { name: 'עוד ספר', ownerUid: USERS.savta.uid, createdAt: serverTimestamp(), schemaVersion: 1 });
    b.set(doc(d, `families/${OTHER_FAM}/members/${USERS.savta.uid}`), { uid: USERS.savta.uid, email: USERS.savta.email, role: 'owner', joinedAt: serverTimestamp() });
    await assertFails(b.commit());
  });
  it('the invitee cannot change any other field of the invite', async () => {
    await assertFails(updateDoc(inviteRef(db('savta')), { email: 'x@example.com' }));
    await assertFails(updateDoc(inviteRef(db('savta')), { usedBy: USERS.savta.uid, usedAt: serverTimestamp(), familyId: NEW_FAM, expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY) }));
    await assertFails(updateDoc(inviteRef(db('alice')), { expiresAt: Timestamp.fromMillis(Date.now() + 3 * DAY) }));
  });
});

describe('revoking', () => {
  it('the inviter deletes their invite, used or not; nobody else does', async () => {
    await sendInvite('alice', FAM_A);
    await assertFails(deleteDoc(inviteRef(db('bob'))));
    await assertFails(deleteDoc(inviteRef(db('savta'))));
    await assertFails(deleteDoc(inviteRef(db('dana'))));
    await assertSucceeds(deleteDoc(inviteRef(db('alice'))));
    await env.withSecurityRulesDisabled(async (ctx) => {
      expect((await getDoc(inviteRef(ctx.firestore() as unknown as Firestore))).exists()).toBe(false);
    });
  });
  it('a revoked invite cannot be redeemed', async () => {
    await sendInvite('alice', FAM_A);
    await deleteDoc(inviteRef(db('alice')));
    const d = db('savta');
    const b = writeBatch(d);
    b.set(doc(d, `families/${NEW_FAM}`), { name: 'משפחת רוחמה', ownerUid: USERS.savta.uid, createdAt: serverTimestamp(), schemaVersion: 1, fromFamilyInviteId: INV });
    b.set(doc(d, `families/${NEW_FAM}/members/${USERS.savta.uid}`), { uid: USERS.savta.uid, email: USERS.savta.email, role: 'owner', joinedAt: serverTimestamp() });
    b.update(inviteRef(d), { usedBy: USERS.savta.uid, usedAt: serverTimestamp(), familyId: NEW_FAM });
    await assertFails(b.commit());
  });
});

describe('sendBookInviteIn (the client function: invite + quota in one transaction)', () => {
  const me = (who: Who) => ({ uid: USERS[who].uid, email: USERS[who].email });
  const live = async (d: Firestore) => (await getDocs(query(collection(d, 'familyInvites'), where('createdBy', '==', USERS.alice.uid)))).docs;

  it('creates the invite and counts it; the second one counts two', async () => {
    const d = db('alice');
    const id = await sendBookInviteIn(d, me('alice'), FAM_A, ' Savta.Ruchama@Example.com ');
    expect(id).toMatch(/^[A-Za-z0-9]{20}$/);
    expect((await getDoc(inviteRef(d, id))).data()).toMatchObject({ email: USERS.savta.email, viaFamilyId: FAM_A, createdBy: USERS.alice.uid });
    await sendBookInviteIn(d, me('alice'), FAM_A, 'gisa.chadasha@example.co.il');
    expect((await getDoc(quotaRef(d, 'alice'))).data()?.count).toBe(2);
    expect(await live(d)).toHaveLength(2);
  });
  it('the 11th inside 24 hours is refused with a clear error, and nothing is written', async () => {
    const d = db('alice');
    for (let i = 0; i < 10; i++) await sendBookInviteIn(d, me('alice'), FAM_A, `nechda${i}@example.com`);
    await expect(sendBookInviteIn(d, me('alice'), FAM_A, 'nechda10@example.com')).rejects.toBeInstanceOf(BookInviteLimitError);
    expect(await live(d)).toHaveLength(10);
    expect((await getDoc(quotaRef(d, 'alice'))).data()?.count).toBe(10);
  });
  it('a new window starts after 24 hours', async () => {
    await seedQuota('alice', 10, 25);
    await expect(sendBookInviteIn(db('alice'), me('alice'), FAM_A, 'nechda@example.com')).resolves.toMatch(/^[A-Za-z0-9]{20}$/);
    expect((await getDoc(quotaRef(db('alice'), 'alice'))).data()?.count).toBe(1);
  });
  it('refuses oneself; an editor cannot (the rules)', async () => {
    await expect(sendBookInviteIn(db('alice'), me('alice'), FAM_A, 'ALICE@example.com')).rejects.toBeInstanceOf(BookInviteSelfError);
    await expect(sendBookInviteIn(db('bob'), me('bob'), FAM_A, 'nechda@example.com')).rejects.toThrow();
  });

  describe('re-sending', () => {
    it('replaces an unused invite for the same email with a fresh one, and counts it', async () => {
      const d = db('alice');
      const old = await sendBookInviteIn(d, me('alice'), FAM_A, USERS.savta.email);
      const id = await sendBookInviteIn(d, me('alice'), FAM_A, '', { replace: old });
      expect(id).not.toBe(old);
      const docs = await live(d);
      expect(docs.map((x) => x.id)).toEqual([id]);
      expect(docs[0]?.data().email).toBe(USERS.savta.email);
      expect((await getDoc(quotaRef(d, 'alice'))).data()?.count).toBe(2);
    });
    it('is refused once the invite was used, and when it is gone', async () => {
      const d = db('alice');
      const old = await sendBookInviteIn(d, me('alice'), FAM_A, USERS.savta.email);
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore() as unknown as Firestore, `familyInvites/${old}`), { usedBy: USERS.savta.uid, usedAt: Timestamp.now(), familyId: NEW_FAM });
      });
      await expect(sendBookInviteIn(d, me('alice'), FAM_A, '', { replace: old })).rejects.toBeInstanceOf(InviteUsedError);
      await expect(sendBookInviteIn(d, me('alice'), FAM_A, '', { replace: 'aNoSuchInvite12345678' })).rejects.toBeInstanceOf(InviteGoneError);
      expect((await getDoc(quotaRef(d, 'alice'))).data()?.count).toBe(1);
    });
    it('two presses at once give one live invite for that address', async () => {
      const d = db('alice');
      const old = await sendBookInviteIn(d, me('alice'), FAM_A, USERS.savta.email);
      const r = await Promise.allSettled([sendBookInviteIn(d, me('alice'), FAM_A, '', { replace: old }), sendBookInviteIn(d, me('alice'), FAM_A, '', { replace: old })]);
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(await live(d)).toHaveLength(1);
    });
    it('a re-sent link works and the old one does not', async () => {
      const d = db('alice');
      const old = await sendBookInviteIn(d, me('alice'), FAM_A, USERS.savta.email);
      const id = await sendBookInviteIn(d, me('alice'), FAM_A, '', { replace: old });
      expect((await getDoc(inviteRef(db('savta'), id))).exists()).toBe(true);
      await env.withSecurityRulesDisabled(async (ctx) => {
        expect((await getDoc(inviteRef(ctx.firestore() as unknown as Firestore, old))).exists()).toBe(false);
      });
    });
  });
});
