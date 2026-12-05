import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, getDoc, getDocs, collection, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { removeMemberIn, unblockMemberIn } from '../../src/families/blocking';

// A member a manager removes must not walk back in through an open family link that is still valid.
// Removing writes families/{f}/blocked/{uid} in the same batch; joining through an open link checks
// it. A manager unblocks by deleting it; leaving on your own blocks nothing; a personal invite (the
// manager's own choice) still works.
const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const NAME = 'משפחת כהן';
const DAY = 86_400_000;
const OPEN = 'iOpenViewer4Pq7Lm2Zx9';
const PERSONAL = 'iPersonal9kX93pWv1RdS';
const FOR_SHIRA = 'iForShira2Lm8Qx4Wv7Zt';
const REINVITE = 'iReinvite6Hb3Nc9Pq1Xs';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // manager
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor
  dod: { uid: 'uDod7hNc4Ye2UbQ5', email: 'dod.moshe@example.com' }, // viewer, gets removed
  nechda: { uid: 'uNechda4Pq7Lm2Zx9', email: 'nechda@example.co.il' }, // viewer, leaves on her own
  shira: { uid: 'uShira3Ew0Qa7Sd4', email: 'shira.levi@example.com' }, // new, holds the open link
} as const;
type Who = keyof typeof USERS;

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
const blockedPath = (who: Who) => `families/${FAM}/blocked/${USERS[who].uid}`;

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const created = Timestamp.fromMillis(Date.now() - 10 * DAY);
    const member = (who: Who, role: string) =>
      setDoc(doc(s, `families/${FAM}/members/${USERS[who].uid}`), { uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: created, inviteId: OPEN });
    await setDoc(doc(s, `families/${FAM}`), { name: NAME, ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM}/members/${USERS.alice.uid}`), { uid: USERS.alice.uid, email: USERS.alice.email, displayName: 'אמא', role: 'owner', joinedAt: created });
    await member('bob', 'editor');
    await member('dod', 'viewer');
    await member('nechda', 'viewer');
    const invite = (email: string) => ({
      email,
      role: 'viewer',
      familyName: NAME,
      createdBy: USERS.alice.uid,
      createdAt: created,
      expiresAt: Timestamp.fromMillis(Date.now() + 5 * DAY),
      usedBy: null,
      usedAt: null,
    });
    await setDoc(doc(s, `families/${FAM}/invites/${OPEN}`), invite(''));
    await setDoc(doc(s, `families/${FAM}/invites/${PERSONAL}`), invite(USERS.dod.email));
    await setDoc(doc(s, `families/${FAM}/invites/${FOR_SHIRA}`), invite(USERS.shira.email));
  });
}

function joinOpen(who: Who) {
  return setDoc(doc(db(who), `families/${FAM}/members/${USERS[who].uid}`), {
    uid: USERS[who].uid,
    email: USERS[who].email,
    displayName: who,
    role: 'viewer',
    joinedAt: serverTimestamp(),
    inviteId: OPEN,
  });
}

/** The manager (alice) invites an address personally, as createInvite does. */
function inviteByEmail(id: string, who: Who) {
  return setDoc(doc(db('alice'), `families/${FAM}/invites/${id}`), {
    email: USERS[who].email,
    role: 'viewer',
    familyName: NAME,
    createdBy: USERS.alice.uid,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + 5 * DAY),
    usedBy: null,
    usedAt: null,
  });
}
/** Joining with a personal invite, as acceptInvite does: the member doc and the invite burned in one batch. */
function joinPersonal(who: Who, id: string) {
  const d = db(who);
  const b = writeBatch(d);
  b.set(doc(d, `families/${FAM}/members/${USERS[who].uid}`), { uid: USERS[who].uid, email: USERS[who].email, displayName: 'דוד משה', role: 'viewer', joinedAt: serverTimestamp(), inviteId: id });
  b.update(doc(d, `families/${FAM}/invites/${id}`), { usedBy: USERS[who].uid, usedAt: serverTimestamp() });
  return b.commit();
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-blocked', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

describe('a removed member cannot rejoin through an open link', () => {
  it('the manager removes and blocks in one batch; the open link then refuses them but not others', async () => {
    await assertSucceeds(removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid));
    const blocked = (await getDoc(doc(db('alice'), blockedPath('dod')))).data();
    expect(blocked).toMatchObject({ uid: USERS.dod.uid, by: USERS.alice.uid });
    expect(blocked?.blockedAt).toBeInstanceOf(Timestamp);
    expect((await getDoc(doc(db('alice'), `families/${FAM}/members/${USERS.dod.uid}`))).exists()).toBe(false);
    await assertFails(joinOpen('dod'));
    await assertSucceeds(joinOpen('shira'));
  });
  it('a manager unblocks; then the open link works for them again', async () => {
    await removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid);
    await assertSucceeds(unblockMemberIn(db('alice'), FAM, USERS.dod.uid));
    await assertSucceeds(joinOpen('dod'));
  });
  it('a personal invite from a manager still lets a blocked person join (the manager chose to)', async () => {
    await removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid);
    await assertSucceeds(inviteByEmail(REINVITE, 'dod'));
    await assertSucceeds(joinPersonal('dod', REINVITE));
  });
  it('removal also withdraws the unused personal invites to their address; others stay', async () => {
    await assertSucceeds(removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid));
    const s = db('alice');
    expect((await getDoc(doc(s, `families/${FAM}/invites/${PERSONAL}`))).exists()).toBe(false);
    expect((await getDoc(doc(s, `families/${FAM}/invites/${OPEN}`))).exists()).toBe(true);
    expect((await getDoc(doc(s, `families/${FAM}/invites/${FOR_SHIRA}`))).exists()).toBe(true);
    await assertFails(joinPersonal('dod', PERSONAL));
  });
  it('removed, re-invited by email, rejoined, removed again: the second removal works and blocks again', async () => {
    await assertSucceeds(removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid));
    await assertSucceeds(inviteByEmail(REINVITE, 'dod'));
    await assertSucceeds(joinPersonal('dod', REINVITE));
    await assertSucceeds(removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid));
    expect((await getDoc(doc(db('alice'), `families/${FAM}/members/${USERS.dod.uid}`))).exists()).toBe(false);
    expect((await getDoc(doc(db('alice'), blockedPath('dod')))).data()).toMatchObject({ uid: USERS.dod.uid, by: USERS.alice.uid });
    await assertFails(joinOpen('dod'));
  });
  it('leaving on your own blocks nothing: the open link still works', async () => {
    await assertSucceeds(deleteDoc(doc(db('nechda'), `families/${FAM}/members/${USERS.nechda.uid}`)));
    await assertSucceeds(joinOpen('nechda'));
  });
  it('managers list and read the blocked; members do not', async () => {
    await removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid);
    await assertSucceeds(getDocs(collection(db('alice'), `families/${FAM}/blocked`)));
    await assertFails(getDocs(collection(db('bob'), `families/${FAM}/blocked`)));
    await assertFails(getDoc(doc(db('bob'), blockedPath('dod'))));
  });
});

describe('ATTACK: the blocked list', () => {
  const entry = (who: Who, by: Who, extra: Record<string, unknown> = {}) => ({ uid: USERS[who].uid, blockedAt: serverTimestamp(), by: USERS[by].uid, ...extra });
  it('an editor cannot block or unblock anyone', async () => {
    await assertFails(setDoc(doc(db('bob'), blockedPath('nechda')), entry('nechda', 'bob')));
    await removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid);
    await assertFails(deleteDoc(doc(db('bob'), blockedPath('dod'))));
  });
  it('the blocked person cannot unblock themselves', async () => {
    await removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid);
    await assertFails(deleteDoc(doc(db('dod'), blockedPath('dod'))));
  });
  it('the entry has exactly uid (its id), blockedAt (now) and by (the manager), on create and on update', async () => {
    const d = db('alice');
    // shira is not a member, so blocking her needs no removal.
    await assertFails(setDoc(doc(d, blockedPath('shira')), entry('dod', 'alice')));
    await assertFails(setDoc(doc(d, blockedPath('shira')), entry('shira', 'bob')));
    await assertFails(setDoc(doc(d, blockedPath('shira')), entry('shira', 'alice', { email: USERS.shira.email })));
    await assertFails(setDoc(doc(d, blockedPath('shira')), { ...entry('shira', 'alice'), blockedAt: Timestamp.fromMillis(Date.now() - DAY) }));
    await assertSucceeds(setDoc(doc(d, blockedPath('shira')), entry('shira', 'alice')));
    await assertFails(setDoc(doc(d, blockedPath('shira')), entry('shira', 'alice', { email: USERS.shira.email })));
    await assertFails(setDoc(doc(d, blockedPath('shira')), { ...entry('shira', 'alice'), blockedAt: Timestamp.fromMillis(Date.now() - DAY) }));
    await assertFails(setDoc(doc(d, blockedPath('shira')), entry('dod', 'alice')));
    await assertSucceeds(setDoc(doc(d, blockedPath('shira')), entry('shira', 'alice')));
  });
  it('a manager cannot block a current member without removing them, nor the creator', async () => {
    const d = db('alice');
    await assertFails(setDoc(doc(d, blockedPath('nechda')), entry('nechda', 'alice')));
    await assertFails(setDoc(doc(d, blockedPath('bob')), entry('bob', 'alice')));
    await assertFails(setDoc(doc(d, blockedPath('alice')), entry('alice', 'alice')));
    // A second manager cannot remove-and-block the creator either (the member rules keep the creator).
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, `families/${FAM}/members/${USERS.bob.uid}`), { uid: USERS.bob.uid, email: USERS.bob.email, displayName: 'bob', role: 'owner', joinedAt: Timestamp.now() });
    });
    await assertFails(removeMemberIn(db('bob'), FAM, USERS.alice.uid, USERS.bob.uid));
    await assertFails(setDoc(doc(db('bob'), blockedPath('alice')), entry('alice', 'bob')));
  });
  it('an existing entry cannot be rewritten onto a member who rejoined', async () => {
    await removeMemberIn(db('alice'), FAM, USERS.dod.uid, USERS.alice.uid);
    await inviteByEmail(REINVITE, 'dod');
    await joinPersonal('dod', REINVITE);
    await assertFails(setDoc(doc(db('alice'), blockedPath('dod')), entry('dod', 'alice')));
  });
});
