import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

// Realistic fixtures: generated-looking IDs, Hebrew names, mixed-case emails.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D';
const INV_OK = 'iV3pWq8Rt2Ys6Ux0Zb4N';
const INV_EXPIRED = 'iE9kLm2Nb5Vc8Xz1Qw4R';
const INV_USED = 'iU6tYr3Ew0Qa7Sd4Fg1H';
const INV_VIEWER = 'iW1qAz5Xs8Ed2Cr6Vf9T';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A, allowlisted creator
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A, viewer in B
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // owner of B
  erin: { uid: 'uErin1sT5mK9eBv1', email: 'erin@example.com' }, // allowlisted, no family yet
  newbie: { uid: 'uNew38nHa2QxWd3', email: 'newbie@example.com' }, // invited to A
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;

const DAY = 24 * 60 * 60 * 1000;
let env: RulesTestEnvironment;

function db(who: Who, opts: { verified?: boolean; email?: string } = {}): Firestore {
  const u = USERS[who];
  return env
    .authenticatedContext(u.uid, { email: opts.email ?? u.email, email_verified: opts.verified ?? true })
    .firestore() as unknown as Firestore;
}
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const now = Timestamp.now();
    await setDoc(doc(s, 'config/app'), { creators: ['alice@example.com', 'erin@example.com'] });
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: now, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: now, schemaVersion: 1 });
    const member = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: now });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), member('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), member('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), member('carol', 'viewer'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), member('dana', 'owner'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.bob.uid}`), member('bob', 'viewer'));
    const invite = (email: string, role: string, expiresAt: Timestamp, usedBy: string | null = null) => ({
      email,
      role,
      familyName: 'משפחת כהן',
      createdBy: USERS.alice.uid,
      createdAt: now,
      expiresAt,
      usedBy,
      usedAt: usedBy ? now : null,
    });
    const inAWeek = Timestamp.fromMillis(Date.now() + 6 * DAY);
    await setDoc(doc(s, `families/${FAM_A}/invites/${INV_OK}`), invite('newbie@example.com', 'editor', inAWeek));
    await setDoc(doc(s, `families/${FAM_A}/invites/${INV_VIEWER}`), invite('newbie@example.com', 'viewer', inAWeek));
    await setDoc(
      doc(s, `families/${FAM_A}/invites/${INV_EXPIRED}`),
      invite('newbie@example.com', 'editor', Timestamp.fromMillis(Date.now() - DAY)),
    );
    await setDoc(doc(s, `families/${FAM_A}/invites/${INV_USED}`), invite('newbie@example.com', 'editor', inAWeek, USERS.carol.uid));
    await setDoc(doc(s, `families/${FAM_A}/recipes/rA1`), {
      title: 'עוּגַת שְׁמָרִים',
      createdBy: USERS.alice.uid,
      createdAt: now,
      updatedBy: USERS.alice.uid,
      updatedAt: now,
      schemaVersion: 1,
    });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-my-family-cooks-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

// ---------------------------------------------------------------------------------------------
describe('ATTACK: default deny', () => {
  it('signed-out users read nothing', async () => {
    await assertFails(getDoc(doc(anon(), `families/${FAM_A}`)));
    await assertFails(getDoc(doc(anon(), 'config/app')));
    await assertFails(getDoc(doc(anon(), `users/${USERS.alice.uid}`)));
  });
  it('unknown collections are closed even to signed-in users', async () => {
    await assertFails(setDoc(doc(db('alice'), 'whatever/x'), { a: 1 }));
    await assertFails(getDoc(doc(db('alice'), 'whatever/x')));
  });
});

describe('users/{uid}', () => {
  const prefs = (extra: Record<string, unknown> = {}) => ({ theme: 'dark', textScale: 150, updatedAt: serverTimestamp(), schemaVersion: 1, ...extra });

  it('a user reads and writes only their own profile', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), `users/${USERS.alice.uid}`), prefs()));
    await assertSucceeds(getDoc(doc(db('alice'), `users/${USERS.alice.uid}`)));
    await assertFails(getDoc(doc(db('bob'), `users/${USERS.alice.uid}`)));
    await assertFails(setDoc(doc(db('bob'), `users/${USERS.alice.uid}`), prefs()));
  });
  it('rejects invalid prefs and unknown fields', async () => {
    const me = doc(db('alice'), `users/${USERS.alice.uid}`);
    await assertFails(setDoc(me, prefs({ theme: 'כהה מאוד' })));
    await assertFails(setDoc(me, prefs({ textScale: 130 })));
    await assertFails(setDoc(me, prefs({ isAdmin: true })));
    await assertFails(setDoc(me, prefs({ updatedAt: Timestamp.fromMillis(0) })));
    await assertSucceeds(setDoc(me, prefs({ textScale: 87.5, lastFamilyId: FAM_A, displayName: 'אליס' })));
  });
});

describe('config/app', () => {
  it('a creator can read it (to see the "new family" button), nobody can write it', async () => {
    await assertSucceeds(getDoc(doc(db('alice'), 'config/app')));
    await assertSucceeds(getDoc(doc(db('erin', { email: 'Erin@Example.com' }), 'config/app')));
    await assertFails(setDoc(doc(db('alice'), 'config/app'), { creators: ['mallory@example.com'] }));
  });
  // Audit A01-1: sign-in is open to any Google account, so "signed in" must not unlock the
  // creators' email addresses.
  it('ATTACK: a signed-in stranger cannot read the creators’ email addresses', async () => {
    await assertFails(getDoc(doc(db('mallory'), 'config/app')));
    await assertFails(getDoc(doc(db('bob'), 'config/app'))); // a member, but not a creator
    await assertFails(getDoc(doc(db('alice', { verified: false }), 'config/app')));
  });
});

// ---------------------------------------------------------------------------------------------
describe('creating a family', () => {
  async function createFamily(who: Who, fid: string, opts: { name?: string; ownerUid?: string; verified?: boolean; extra?: object; withMember?: boolean; role?: string } = {}) {
    const d = db(who, { verified: opts.verified });
    const u = USERS[who];
    const b = writeBatch(d);
    b.set(doc(d, `families/${fid}`), {
      name: opts.name ?? 'משפחת לוי',
      ownerUid: opts.ownerUid ?? u.uid,
      createdAt: serverTimestamp(),
      schemaVersion: 1,
      ...opts.extra,
    });
    if (opts.withMember !== false) {
      b.set(doc(d, `families/${fid}/members/${u.uid}`), {
        uid: u.uid,
        email: u.email,
        displayName: 'ארין',
        role: opts.role ?? 'owner',
        joinedAt: serverTimestamp(),
      });
    }
    return b.commit();
  }

  it('an allowlisted creator creates a family with themselves as owner', async () => {
    await assertSucceeds(createFamily('erin', 'fNew1aaaaaaaaaaaaaaa'));
  });
  it('the allowlist match ignores email case', async () => {
    const d = env.authenticatedContext(USERS.erin.uid, { email: 'Erin@Example.com', email_verified: true }).firestore() as unknown as Firestore;
    const b = writeBatch(d);
    b.set(doc(d, 'families/fNew2aaaaaaaaaaaaaaa'), { name: 'משפחה', ownerUid: USERS.erin.uid, createdAt: serverTimestamp(), schemaVersion: 1 });
    b.set(doc(d, `families/fNew2aaaaaaaaaaaaaaa/members/${USERS.erin.uid}`), {
      uid: USERS.erin.uid,
      email: 'erin@example.com',
      role: 'owner',
      joinedAt: serverTimestamp(),
    });
    await assertSucceeds(b.commit());
  });
  it('someone not on the allowlist cannot', async () => {
    await assertFails(createFamily('mallory', 'fNew3aaaaaaaaaaaaaaa'));
  });
  it('an unverified email cannot', async () => {
    await assertFails(createFamily('erin', 'fNew4aaaaaaaaaaaaaaa', { verified: false }));
  });
  it('the owner must be the creator, and the owner member must be written in the same batch', async () => {
    await assertFails(createFamily('erin', 'fNew5aaaaaaaaaaaaaaa', { ownerUid: USERS.mallory.uid }));
    await assertFails(createFamily('erin', 'fNew6aaaaaaaaaaaaaaa', { withMember: false }));
    await assertFails(createFamily('erin', 'fNew7aaaaaaaaaaaaaaa', { role: 'editor' }));
  });
  it('validates the name and rejects extra fields', async () => {
    await assertFails(createFamily('erin', 'fNew8aaaaaaaaaaaaaaa', { name: '' }));
    await assertFails(createFamily('erin', 'fNew9aaaaaaaaaaaaaaa', { name: '   ' }));
    await assertFails(createFamily('erin', 'fNewAaaaaaaaaaaaaaaa', { name: 'א'.repeat(61) }));
    await assertSucceeds(createFamily('erin', 'fNewBaaaaaaaaaaaaaaa', { name: 'א'.repeat(60) }));
    await assertFails(createFamily('erin', 'fNewCaaaaaaaaaaaaaaa', { extra: { plan: 'blaze' } }));
  });
  it('cannot hijack an existing family by writing an owner member into it', async () => {
    const d = db('erin');
    await assertFails(
      setDoc(doc(d, `families/${FAM_A}/members/${USERS.erin.uid}`), {
        uid: USERS.erin.uid,
        email: USERS.erin.email,
        role: 'owner',
        joinedAt: serverTimestamp(),
      }),
    );
    await assertFails(createFamily('erin', FAM_A));
  });
});

describe('reading families', () => {
  it('members read their family; strangers do not', async () => {
    await assertSucceeds(getDoc(doc(db('carol'), `families/${FAM_A}`)));
    await assertFails(getDoc(doc(db('mallory'), `families/${FAM_A}`)));
  });
  it('a member of A cannot read B, its members or its recipes (cross-family)', async () => {
    await assertFails(getDoc(doc(db('alice'), `families/${FAM_B}`)));
    await assertFails(getDocs(collection(db('alice'), `families/${FAM_B}/members`)));
    await assertFails(getDocs(collection(db('alice'), `families/${FAM_B}/recipes`)));
  });
  it('families cannot be listed; a user finds theirs through their own memberships', async () => {
    await assertFails(getDocs(collection(db('alice'), 'families')));
    await assertSucceeds(getDocs(query(collectionGroup(db('bob'), 'members'), where('uid', '==', USERS.bob.uid))));
    await assertFails(getDocs(query(collectionGroup(db('bob'), 'members'), where('uid', '==', USERS.alice.uid))));
    await assertFails(getDocs(collectionGroup(db('bob'), 'members')));
  });
});

describe('updating a family', () => {
  it('only the owner renames it, and only the name', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), `families/${FAM_A}`), { name: 'משפחת כהן-לוי' }));
    await assertFails(updateDoc(doc(db('bob'), `families/${FAM_A}`), { name: 'של בוב' }));
    await assertFails(updateDoc(doc(db('alice'), `families/${FAM_A}`), { ownerUid: USERS.bob.uid }));
  });
  it('nobody deletes a family from the client', async () => {
    await assertFails(deleteDoc(doc(db('alice'), `families/${FAM_A}`)));
  });
});

describe('members and roles', () => {
  const m = (who: Who) => `families/${FAM_A}/members/${USERS[who].uid}`;

  it('the owner changes roles between editor and viewer', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), m('bob')), { role: 'viewer' }));
    await assertSucceeds(updateDoc(doc(db('alice'), m('carol')), { role: 'editor' }));
  });
  it('a manager can make another manager (see managers.rules.test.ts), but the creator cannot demote themselves', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), m('bob')), { role: 'owner' }));
    await assertFails(updateDoc(doc(db('alice'), m('alice')), { role: 'viewer' }));
    await assertFails(updateDoc(doc(db('bob'), m('alice')), { role: 'editor' }));
  });
  it('editors and viewers cannot change roles, including their own', async () => {
    await assertFails(updateDoc(doc(db('bob'), m('carol')), { role: 'editor' }));
    await assertFails(updateDoc(doc(db('carol'), m('carol')), { role: 'editor' }));
  });
  it('the owner removes members; a member may leave; the owner cannot be removed', async () => {
    await assertSucceeds(deleteDoc(doc(db('alice'), m('carol'))));
    await assertSucceeds(deleteDoc(doc(db('bob'), m('bob'))));
    await assertFails(deleteDoc(doc(db('alice'), m('alice'))));
    await assertFails(deleteDoc(doc(db('dana'), m('alice'))));
  });
  it('members cannot add other people directly', async () => {
    await assertFails(
      setDoc(doc(db('alice'), m('mallory')), { uid: USERS.mallory.uid, email: USERS.mallory.email, role: 'viewer', joinedAt: serverTimestamp() }),
    );
  });
});

// ---------------------------------------------------------------------------------------------
describe('invites', () => {
  const newInvite = (extra: Record<string, unknown> = {}) => ({
    email: 'savta@example.co.il',
    role: 'viewer',
    familyName: 'משפחת כהן',
    createdBy: USERS.alice.uid,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + 7 * DAY - 60_000),
    usedBy: null,
    usedAt: null,
    ...extra,
  });
  const inv = (id: string) => `families/${FAM_A}/invites/${id}`;

  it('the owner creates an invite with a random 20-char id', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), inv('iN0aB1cD2eF3gH4iJ5kL')), newInvite()));
  });
  it('rejects bad invites', async () => {
    const d = db('alice');
    await assertFails(setDoc(doc(d, inv('short')), newInvite()));
    await assertFails(setDoc(doc(d, inv('iN1aB1cD2eF3gH4iJ5kL')), newInvite({ role: 'owner' })));
    await assertFails(setDoc(doc(d, inv('iN2aB1cD2eF3gH4iJ5kL')), newInvite({ expiresAt: Timestamp.fromMillis(Date.now() + 8 * DAY) })));
    await assertFails(setDoc(doc(d, inv('iN3aB1cD2eF3gH4iJ5kL')), newInvite({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) })));
    await assertFails(setDoc(doc(d, inv('iN4aB1cD2eF3gH4iJ5kL')), newInvite({ email: 'Savta@Example.co.il' })));
    await assertFails(setDoc(doc(d, inv('iN5aB1cD2eF3gH4iJ5kL')), newInvite({ email: 'not-an-email' })));
    await assertFails(setDoc(doc(d, inv('iN6aB1cD2eF3gH4iJ5kL')), newInvite({ usedBy: USERS.mallory.uid })));
    await assertFails(setDoc(doc(d, inv('iN7aB1cD2eF3gH4iJ5kL')), newInvite({ familyName: 'משפחה מזויפת' })));
    await assertFails(setDoc(doc(d, inv('iN8aB1cD2eF3gH4iJ5kL')), newInvite({ createdBy: USERS.bob.uid })));
  });
  it('editors, viewers and other families cannot invite', async () => {
    await assertFails(setDoc(doc(db('bob'), inv('iN9aB1cD2eF3gH4iJ5kL')), newInvite({ createdBy: USERS.bob.uid })));
    await assertFails(setDoc(doc(db('carol'), inv('iNAaB1cD2eF3gH4iJ5kL')), newInvite({ createdBy: USERS.carol.uid })));
    await assertFails(setDoc(doc(db('dana'), inv('iNBaB1cD2eF3gH4iJ5kL')), newInvite({ createdBy: USERS.dana.uid })));
  });
  it('the invitee reads their own invite; others cannot', async () => {
    await assertSucceeds(getDoc(doc(db('newbie'), inv(INV_OK))));
    await assertFails(getDoc(doc(db('mallory'), inv(INV_OK))));
    await assertFails(getDoc(doc(db('newbie', { verified: false }), inv(INV_OK))));
    await assertFails(getDocs(collection(db('newbie'), `families/${FAM_A}/invites`)));
    await assertSucceeds(getDocs(collection(db('alice'), `families/${FAM_A}/invites`)));
    await assertFails(getDocs(collection(db('bob'), `families/${FAM_A}/invites`)));
  });
  it('the owner revokes (deletes) an invite', async () => {
    await assertSucceeds(deleteDoc(doc(db('alice'), inv(INV_OK))));
    await assertFails(deleteDoc(doc(db('bob'), inv(INV_VIEWER))));
  });
});

describe('accepting an invite', () => {
  function accept(who: Who, inviteId: string, opts: { role?: string; markUsed?: boolean; email?: string; verified?: boolean } = {}) {
    const d = db(who, { email: opts.email, verified: opts.verified });
    const u = USERS[who];
    const b = writeBatch(d);
    b.set(doc(d, `families/${FAM_A}/members/${u.uid}`), {
      uid: u.uid,
      email: (opts.email ?? u.email).toLowerCase(),
      displayName: 'חדש',
      role: opts.role ?? 'editor',
      joinedAt: serverTimestamp(),
      inviteId,
    });
    if (opts.markUsed !== false) {
      b.update(doc(d, `families/${FAM_A}/invites/${inviteId}`), { usedBy: u.uid, usedAt: serverTimestamp() });
    }
    return b.commit();
  }

  it('the invited email joins with the invited role and burns the invite', async () => {
    await assertSucceeds(accept('newbie', INV_OK));
    await assertSucceeds(getDoc(doc(db('newbie'), `families/${FAM_A}`)));
  });
  it('the email match ignores case', async () => {
    await assertSucceeds(accept('newbie', INV_OK, { email: 'NewBie@Example.com' }));
  });
  it('a different email cannot use it', async () => {
    await assertFails(accept('mallory', INV_OK));
  });
  it('an unverified email cannot use it', async () => {
    await assertFails(accept('newbie', INV_OK, { verified: false }));
  });
  it('an expired invite is rejected', async () => {
    await assertFails(accept('newbie', INV_EXPIRED));
  });
  it('a used invite is rejected', async () => {
    await assertFails(accept('newbie', INV_USED));
  });
  it('the role cannot be escalated beyond the invite', async () => {
    await assertFails(accept('newbie', INV_VIEWER, { role: 'editor' }));
    await assertFails(accept('newbie', INV_VIEWER, { role: 'owner' }));
    await assertSucceeds(accept('newbie', INV_VIEWER, { role: 'viewer' }));
  });
  it('joining without marking the invite used is rejected (one-time)', async () => {
    await assertFails(accept('newbie', INV_OK, { markUsed: false }));
  });
  it('an invite cannot be marked used without joining, or by someone else', async () => {
    await assertFails(updateDoc(doc(db('newbie'), `families/${FAM_A}/invites/${INV_OK}`), { usedBy: USERS.newbie.uid, usedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('mallory'), `families/${FAM_A}/invites/${INV_OK}`), { usedBy: USERS.mallory.uid, usedAt: serverTimestamp() }));
  });
  it('the same invite cannot be used twice', async () => {
    await assertSucceeds(accept('newbie', INV_OK));
    await assertFails(accept('newbie', INV_OK));
  });
  it('an open family invite (email == "") allows any verified user to read it and join as a viewer', async () => {
    const openId = 'iOpen1234567890abcdef';
    await assertSucceeds(
      setDoc(doc(db('alice'), `families/${FAM_A}/invites/${openId}`), {
        email: '',
        role: 'viewer',
        familyName: 'משפחת כהן',
        createdBy: USERS.alice.uid,
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 7 * DAY - 60_000),
        usedBy: null,
        usedAt: null,
      }),
    );
    await assertSucceeds(getDoc(doc(db('newbie'), `families/${FAM_A}/invites/${openId}`)));
    await assertSucceeds(getDoc(doc(db('mallory'), `families/${FAM_A}/invites/${openId}`)));
    await assertFails(accept('newbie', openId, { role: 'owner', markUsed: false }));
    await assertFails(accept('newbie', openId, { role: 'editor', markUsed: false }));
    await assertSucceeds(accept('newbie', openId, { role: 'viewer', markUsed: false }));
    await assertSucceeds(accept('mallory', openId, { role: 'viewer', markUsed: false }));
  });
});

// ---------------------------------------------------------------------------------------------
// Recipes and option lists (Phase 2): tests/rules/recipes.rules.test.ts
