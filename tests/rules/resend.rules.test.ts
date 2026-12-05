import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, collection, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InviteGoneError, InviteUsedError, resendInviteIn } from '../../src/families/invites';

// "שליחה מחדש": a pending invite (expired ones too) is replaced by a new one for the same email and
// role in one transaction; an invite that was used is never touched.
const FAM = 'fR5kQ2mZ9xLp3Rt8Wv1N';
const NAME = 'משפחת כהן';
const DAY = 86_400_000;

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // manager
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor
  nechda: { uid: 'uNechda4Pq7Lm2Zx9', email: 'nechda@example.co.il' }, // invited
} as const;
type Who = keyof typeof USERS;

const OLD = 'aOldInvite12345678901'; // 21 chars: an auto-id
const OLD_EXPIRED = 'aExpiredInvite1234567';
const OTHER = 'aOtherInvite1234567890';

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
const invites = (d: Firestore) => collection(d, `families/${FAM}/invites`);

const invite = (extra: Record<string, unknown> = {}) => ({
  email: USERS.nechda.email,
  role: 'viewer',
  familyName: NAME,
  createdBy: USERS.alice.uid,
  createdAt: Timestamp.fromMillis(Date.now() - 2 * DAY),
  expiresAt: Timestamp.fromMillis(Date.now() + 5 * DAY),
  usedBy: null,
  usedAt: null,
  ...extra,
});

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const created = Timestamp.fromMillis(Date.now() - 10 * DAY);
    await setDoc(doc(s, `families/${FAM}`), { name: NAME, ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM}/members/${USERS.alice.uid}`), { uid: USERS.alice.uid, email: USERS.alice.email, displayName: 'אמא', role: 'owner', joinedAt: created });
    await setDoc(doc(s, `families/${FAM}/members/${USERS.bob.uid}`), { uid: USERS.bob.uid, email: USERS.bob.email, displayName: 'דוד יוסי', role: 'editor', joinedAt: created });
    await setDoc(doc(s, `families/${FAM}/invites/${OLD}`), invite());
    await setDoc(doc(s, `families/${FAM}/invites/${OLD_EXPIRED}`), invite({ email: 'old.expired@example.com', role: 'editor', expiresAt: Timestamp.fromMillis(Date.now() - DAY) }));
    await setDoc(doc(s, `families/${FAM}/invites/${OTHER}`), invite({ email: 'someone.else@example.com' }));
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-resend', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

/** What the invitee's app does when they accept (members create + invite update, one batch). */
function redeem(who: Who, id: string, role: string) {
  const d = db(who);
  const b = writeBatch(d);
  b.set(doc(d, `families/${FAM}/members/${USERS[who].uid}`), { uid: USERS[who].uid, email: USERS[who].email, displayName: 'נכדה', role, joinedAt: serverTimestamp(), inviteId: id });
  b.update(doc(d, `families/${FAM}/invites/${id}`), { usedBy: USERS[who].uid, usedAt: serverTimestamp() });
  return b.commit();
}

const A = { uid: USERS.alice.uid };

describe('resending an invite', () => {
  it('replaces a pending invite by a new one for the same email and role, with a fresh expiry', async () => {
    const d = db('alice');
    const id = await resendInviteIn(d, A, FAM, NAME, OLD);
    expect(id).not.toBe(OLD);
    expect(id).toMatch(/^[A-Za-z0-9]{20}$/);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${OLD}`))).exists()).toBe(false);
    const fresh = (await getDoc(doc(d, `families/${FAM}/invites/${id}`))).data() ?? {};
    expect(fresh).toMatchObject({ email: USERS.nechda.email, role: 'viewer', familyName: NAME, createdBy: USERS.alice.uid, usedBy: null, usedAt: null });
    expect((fresh.expiresAt as Timestamp).toMillis()).toBeGreaterThan(Date.now() + 6 * DAY);
  });
  it('works for an expired invite too, keeping its role', async () => {
    const d = db('alice');
    const id = await resendInviteIn(d, A, FAM, NAME, OLD_EXPIRED);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${OLD_EXPIRED}`))).exists()).toBe(false);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${id}`))).data()).toMatchObject({ email: 'old.expired@example.com', role: 'editor' });
  });
  it('an open link created as editor before open links became viewer-only is resent as a viewer link', async () => {
    const legacy = 'aOpenEditorLegacy12345';
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, `families/${FAM}/invites/${legacy}`), invite({ email: '', role: 'editor' }));
    });
    const d = db('alice');
    const id = await resendInviteIn(d, A, FAM, NAME, legacy);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${legacy}`))).exists()).toBe(false);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${id}`))).data()).toMatchObject({ email: '', role: 'viewer' });
  });
  it('leaves the other invites alone', async () => {
    const d = db('alice');
    await resendInviteIn(d, A, FAM, NAME, OLD);
    expect((await getDocs(invites(d))).size).toBe(3);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${OTHER}`))).exists()).toBe(true);
  });
  it('refuses an invite that was used, and changes nothing', async () => {
    await redeem('nechda', OLD, 'viewer');
    const d = db('alice');
    await expect(resendInviteIn(d, A, FAM, NAME, OLD)).rejects.toBeInstanceOf(InviteUsedError);
    expect((await getDocs(invites(d))).size).toBe(3);
    expect((await getDoc(doc(d, `families/${FAM}/invites/${OLD}`))).data()?.usedBy).toBe(USERS.nechda.uid);
  });
  it('refuses an invite that is gone', async () => {
    await expect(resendInviteIn(db('alice'), A, FAM, NAME, 'aNoSuchInvite12345678')).rejects.toBeInstanceOf(InviteGoneError);
  });
  it('race: two managers pressing it at once produce one new invite, not two', async () => {
    const d = db('alice');
    const results = await Promise.allSettled([resendInviteIn(d, A, FAM, NAME, OLD), resendInviteIn(d, A, FAM, NAME, OLD)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const left = (await getDocs(invites(d))).docs.filter((x) => x.data().email === USERS.nechda.email);
    expect(left).toHaveLength(1);
    expect(left[0]?.id).not.toBe(OLD);
  });
  it('race: once the old link was resent, redeeming it fails and the new one works', async () => {
    const id = await resendInviteIn(db('alice'), A, FAM, NAME, OLD);
    await assertFails(redeem('nechda', OLD, 'viewer'));
    await assertSucceeds(redeem('nechda', id, 'viewer'));
    expect((await getDoc(doc(db('alice'), `families/${FAM}/members/${USERS.nechda.uid}`))).exists()).toBe(true);
  });
  it('race: once the invitee redeemed, resending is refused and the new link does not exist', async () => {
    await assertSucceeds(redeem('nechda', OLD, 'viewer'));
    await expect(resendInviteIn(db('alice'), A, FAM, NAME, OLD)).rejects.toBeInstanceOf(InviteUsedError);
    expect((await getDocs(invites(db('alice')))).docs.filter((x) => x.data().email === USERS.nechda.email)).toHaveLength(1);
  });
  it('an editor cannot resend, and nothing changes', async () => {
    const d = db('bob');
    await expect(resendInviteIn(d, { uid: USERS.bob.uid }, FAM, NAME, OLD)).rejects.toThrow();
    expect((await getDoc(doc(db('alice'), `families/${FAM}/invites/${OLD}`))).exists()).toBe(true);
  });
});
