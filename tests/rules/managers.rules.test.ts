import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, getDoc, setDoc, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Several managers per family (role 'owner' = "מנהל/ת"), and managers leaving. `ownerUid` is the
// creator: always a member whose role is 'owner'. That anchor is what keeps a family from ever
// having no manager, without the rules having to count members.
const FAM = 'fM5kQ2mZ9xLp3Rt8Wv1N';
const SOLO = 'fS4hN8cY2eUb6Ls0Qj5D'; // a family with one manager

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // creator and manager
  erin: { uid: 'uErin5pQ8wX2nB7c', email: 'erin@example.com' }, // second manager
  frank: { uid: 'uFrank3dT6vK9mZ1', email: 'frank@example.com' }, // third manager
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // the only manager of SOLO, with an editor (gil)
  gil: { uid: 'uGil2mHs6Lp0Qw4Rz', email: 'gil@example.com' },
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;
const NAMES: Record<Who, string> = { alice: 'אמא', erin: 'ארין', frank: 'פרנק', bob: 'דוד יוסי', carol: 'סבא משה', dana: 'דנה', gil: 'גיל', mallory: 'מלורי' };

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
const fam = (d: Firestore, f = FAM) => doc(d, `families/${f}`);
const member = (d: Firestore, who: Who, f = FAM) => doc(d, `families/${f}/members/${USERS[who].uid}`);
const favs = (d: Firestore, who: Who, f = FAM) => doc(d, `families/${f}/favorites/${USERS[who].uid}`);

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const created = Timestamp.fromMillis(Date.now() - 86_400_000);
    await setDoc(doc(s, `families/${FAM}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${SOLO}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    const mk = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: NAMES[who], role, joinedAt: created });
    for (const [who, role] of [['alice', 'owner'], ['erin', 'owner'], ['frank', 'owner'], ['bob', 'editor'], ['carol', 'viewer']] as const) {
      await setDoc(member(s, who), mk(who, role));
      await setDoc(favs(s, who), { recipeIds: [], updatedAt: created, schemaVersion: 1 });
    }
    await setDoc(member(s, 'dana', SOLO), mk('dana', 'owner'));
    await setDoc(member(s, 'gil', SOLO), mk('gil', 'editor'));
    await setDoc(favs(s, 'dana', SOLO), { recipeIds: [], updatedAt: created, schemaVersion: 1 });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-mgr', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

describe('several managers: promoting and demoting', () => {
  it('a manager promotes an editor or a viewer to manager', async () => {
    await assertSucceeds(updateDoc(member(db('alice'), 'bob'), { role: 'owner' }));
    await assertSucceeds(updateDoc(member(db('erin'), 'carol'), { role: 'owner' }));
  });
  it('a new manager has the powers at once', async () => {
    await updateDoc(member(db('alice'), 'bob'), { role: 'owner' });
    await assertSucceeds(updateDoc(member(db('bob'), 'carol'), { role: 'editor' }));
  });
  it('editors and viewers cannot promote anyone, themselves included', async () => {
    await assertFails(updateDoc(member(db('bob'), 'bob'), { role: 'owner' }));
    await assertFails(updateDoc(member(db('bob'), 'carol'), { role: 'owner' }));
    await assertFails(updateDoc(member(db('carol'), 'carol'), { role: 'owner' }));
    await assertFails(updateDoc(member(db('mallory'), 'carol'), { role: 'owner' }));
  });
  it('a manager still moves people between editor and viewer', async () => {
    await assertSucceeds(updateDoc(member(db('erin'), 'bob'), { role: 'viewer' }));
    await assertSucceeds(updateDoc(member(db('erin'), 'carol'), { role: 'editor' }));
  });
  it('a manager demotes another manager (not the creator) to editor, never straight to viewer', async () => {
    await assertSucceeds(updateDoc(member(db('alice'), 'erin'), { role: 'editor' }));
    await assertSucceeds(updateDoc(member(db('alice'), 'frank'), { role: 'editor' }));
  });
  it('a demoted manager has lost the powers', async () => {
    await updateDoc(member(db('alice'), 'erin'), { role: 'editor' });
    await assertFails(updateDoc(member(db('erin'), 'frank'), { role: 'editor' }));
    await assertFails(updateDoc(member(db('erin'), 'carol'), { role: 'owner' }));
  });
  it('a demotion goes to editor only', async () => {
    await assertFails(updateDoc(member(db('alice'), 'erin'), { role: 'viewer' }));
  });
  it('the creator cannot be demoted by another manager', async () => {
    await assertFails(updateDoc(member(db('erin'), 'alice'), { role: 'editor' }));
    await assertFails(updateDoc(member(db('frank'), 'alice'), { role: 'viewer' }));
  });
  it('two managers demoting each other cannot leave the family with no manager', async () => {
    // erin demotes frank, frank demotes erin: the second one fails because frank is no manager any more.
    await assertSucceeds(updateDoc(member(db('erin'), 'frank'), { role: 'editor' }));
    await assertFails(updateDoc(member(db('frank'), 'erin'), { role: 'editor' }));
    // erin demotes alice (the creator) is refused whatever happens: the creator stays a manager.
    await assertFails(updateDoc(member(db('erin'), 'alice'), { role: 'editor' }));
    expect(((await getDoc(member(db('alice'), 'alice'))).data() as { role: string }).role).toBe('owner');
  });
  it('a manager cannot demote themselves while they are the creator', async () => {
    await assertFails(updateDoc(member(db('alice'), 'alice'), { role: 'editor' }));
    await assertFails(updateDoc(member(db('alice'), 'alice'), { role: 'viewer' }));
  });
  it('a manager who is not the creator steps down to editor, not to viewer', async () => {
    await assertSucceeds(updateDoc(member(db('erin'), 'erin'), { role: 'editor' }));
    await assertFails(updateDoc(member(db('frank'), 'frank'), { role: 'viewer' }));
  });
  it('the only manager cannot step down', async () => {
    await assertFails(updateDoc(member(db('dana'), 'dana', SOLO), { role: 'editor' }));
    await assertFails(updateDoc(member(db('dana'), 'dana', SOLO), { role: 'viewer' }));
  });
  it('other fields of a member are still not editable', async () => {
    await assertFails(updateDoc(member(db('alice'), 'bob'), { email: 'x@example.com' }));
    await assertFails(updateDoc(member(db('alice'), 'bob'), { role: 'owner', displayName: 'חדש' }));
  });
});

describe('handing the creator role over', () => {
  it('the creator hands over to another manager and steps down, in one batch', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.update(fam(d), { ownerUid: USERS.erin.uid });
    b.update(member(d, 'alice'), { role: 'editor' });
    await assertSucceeds(b.commit());
  });
  it('the creator hands over to an editor, promoting them in the same batch (as before)', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.update(fam(d), { ownerUid: USERS.bob.uid });
    b.update(member(d, 'bob'), { role: 'owner' });
    b.update(member(d, 'alice'), { role: 'editor' });
    await assertSucceeds(b.commit());
  });
  it('is refused to a non-manager, to a stranger, or without stepping down', async () => {
    const d = db('alice');
    const toEditor = writeBatch(d);
    toEditor.update(fam(d), { ownerUid: USERS.bob.uid });
    toEditor.update(member(d, 'alice'), { role: 'editor' });
    await assertFails(toEditor.commit());
    const toStranger = writeBatch(d);
    toStranger.update(fam(d), { ownerUid: USERS.mallory.uid });
    toStranger.update(member(d, 'alice'), { role: 'editor' });
    await assertFails(toStranger.commit());
    const stays = writeBatch(d);
    stays.update(fam(d), { ownerUid: USERS.erin.uid });
    await assertFails(stays.commit());
  });
  it('only the creator moves ownerUid', async () => {
    const d = db('erin');
    const b = writeBatch(d);
    b.update(fam(d), { ownerUid: USERS.frank.uid });
    b.update(member(d, 'erin'), { role: 'editor' });
    await assertFails(b.commit());
  });
  it('a manager who is not the creator can rename the book and change its settings', async () => {
    await assertSucceeds(updateDoc(fam(db('erin')), { name: 'משפחת כהן-לוי' }));
    await assertFails(updateDoc(fam(db('bob')), { name: 'של בוב' }));
  });
});

describe('a manager leaves', () => {
  it('a manager who is not the creator leaves, with their favourites', async () => {
    const d = db('erin');
    const b = writeBatch(d);
    b.delete(favs(d, 'erin'));
    b.delete(member(d, 'erin'));
    await assertSucceeds(b.commit());
  });
  it('the creator leaves only after moving ownerUid to another manager, in the same batch', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.update(fam(d), { ownerUid: USERS.erin.uid });
    b.delete(favs(d, 'alice'));
    b.delete(member(d, 'alice'));
    await assertSucceeds(b.commit());
    expect(((await getDoc(fam(db('erin')))).data() as { ownerUid: string }).ownerUid).toBe(USERS.erin.uid);
  });
  it('the only manager hands over to an editor, promoting them, and leaves in one batch (account deletion)', async () => {
    const d = db('dana');
    const b = writeBatch(d);
    b.update(fam(d, SOLO), { ownerUid: USERS.gil.uid });
    b.update(member(d, 'gil', SOLO), { role: 'owner' });
    b.delete(favs(d, 'dana', SOLO));
    b.delete(member(d, 'dana', SOLO));
    await assertSucceeds(b.commit());
    expect(((await getDoc(member(db('gil'), 'gil', SOLO))).data() as { role: string }).role).toBe('owner');
  });
  it('the creator cannot leave and leave the family ownerless', async () => {
    await assertFails(deleteDoc(member(db('alice'), 'alice')));
    const toBob = db('alice');
    const b = writeBatch(toBob);
    b.update(fam(toBob), { ownerUid: USERS.bob.uid }); // an editor is no manager
    b.delete(member(toBob, 'alice'));
    await assertFails(b.commit());
    const toGone = writeBatch(toBob);
    toGone.update(fam(toBob), { ownerUid: USERS.mallory.uid });
    toGone.delete(member(toBob, 'alice'));
    await assertFails(toGone.commit());
  });
  it('the only manager cannot leave', async () => {
    await assertFails(deleteDoc(member(db('dana'), 'dana', SOLO)));
    const d = db('dana');
    const b = writeBatch(d);
    b.update(fam(d, SOLO), { ownerUid: USERS.gil.uid }); // an editor
    b.delete(member(d, 'dana', SOLO));
    await assertFails(b.commit());
  });
  it('a manager cannot remove another manager', async () => {
    await assertFails(deleteDoc(member(db('alice'), 'erin')));
    await assertFails(deleteDoc(member(db('erin'), 'alice')));
  });
  it('a manager still removes editors and viewers; they still leave on their own (unchanged)', async () => {
    await assertSucceeds(deleteDoc(member(db('erin'), 'carol')));
    const d = db('bob');
    const b = writeBatch(d);
    b.delete(favs(d, 'bob'));
    b.delete(member(d, 'bob'));
    await assertSucceeds(b.commit());
    await assertFails(deleteDoc(member(db('bob'), 'carol')));
  });
  it('removing a manager takes two steps: demote to editor first, then remove (intended); the creator cannot be removed', async () => {
    await assertFails(deleteDoc(member(db('erin'), 'frank')));
    await assertSucceeds(updateDoc(member(db('erin'), 'frank'), { role: 'editor' }));
    await assertSucceeds(deleteDoc(member(db('erin'), 'frank')));
    await assertFails(deleteDoc(member(db('erin'), 'alice')));
  });
  it('a demoted manager leaves as an editor', async () => {
    await updateDoc(member(db('alice'), 'erin'), { role: 'editor' });
    await assertSucceeds(deleteDoc(member(db('erin'), 'erin')));
  });
});

describe('deleting the whole family stays with the creator', () => {
  it('the creator deletes it together with their own member doc', async () => {
    const d = db('dana');
    const only = writeBatch(d);
    only.delete(fam(d, SOLO));
    only.delete(member(d, 'dana', SOLO));
    await assertSucceeds(only.commit());
  });
  it('another manager cannot delete the family, even with their own member doc', async () => {
    const d = db('erin');
    const b = writeBatch(d);
    b.delete(fam(d));
    b.delete(member(d, 'erin'));
    await assertFails(b.commit());
  });
});
