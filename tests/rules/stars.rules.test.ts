import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Family star ratings ("כמה טעים"): families/{f}/recipes/{r}/ratings/{uid} = { uid, stars, updatedAt }.
// Every member rates (viewers too: rating is not editing, like "הכנתי את זה"), only their own doc.
const FAM_A = 'fS7tArQ2mZ9xLp3Rt8Wv';
const FAM_B = 'fS4hN8cY2eUb6Ls0Qj5D';
const R_CAKE = 'rSc8mWq2Lp5Zx1Vb7Nk3';
const R_SOUP = 'rSs3rSi0nMm7Lp5Zx1Vb';
const R_B = 'rSb6bFm3Kj7Lh1Gf5Ds9';
const R_GONE = 'rSg0neXq2Lp5Zx1Vb7Nk';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // owner of B
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
const ratingPath = (f: string, r: string, uid: string) => `families/${f}/recipes/${r}/ratings/${uid}`;
const rate = (who: Who, stars: unknown, extra: Record<string, unknown> = {}, at: { f?: string; r?: string; id?: string } = {}) =>
  setDoc(doc(db(who), ratingPath(at.f ?? FAM_A, at.r ?? R_CAKE, at.id ?? USERS[who].uid)), { uid: USERS[who].uid, stars, updatedAt: serverTimestamp(), ...extra });

let created: Timestamp;
async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    created = Timestamp.fromMillis(Date.now() - 86_400_000);
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    const member = (who: Who, role: string, name: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: name, role, joinedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), member('alice', 'owner', 'אמא'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), member('bob', 'editor', 'דוד יוסי'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), member('carol', 'viewer', 'סבא משה'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), member('dana', 'owner', 'דנה'));
    // Only existence matters to these rules; the recipe shape is tested elsewhere.
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_CAKE}`), { title: 'עוגת גבינה של סבתא', deletedAt: null });
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_SOUP}`), { title: 'מרק עוף של שישי', deletedAt: created, deletedBy: USERS.bob.uid });
    await setDoc(doc(s, `families/${FAM_B}/recipes/${R_B}`), { title: 'שקשוקה', deletedAt: null });
    // Two family members already rated the cake; a stale rating sits under a recipe that is gone.
    await setDoc(doc(s, ratingPath(FAM_A, R_CAKE, USERS.bob.uid)), { uid: USERS.bob.uid, stars: 4, updatedAt: created });
    await setDoc(doc(s, ratingPath(FAM_A, R_CAKE, USERS.carol.uid)), { uid: USERS.carol.uid, stars: 5, updatedAt: created });
    await setDoc(doc(s, ratingPath(FAM_A, R_SOUP, USERS.carol.uid)), { uid: USERS.carol.uid, stars: 3, updatedAt: created });
    await setDoc(doc(s, ratingPath(FAM_A, R_SOUP, USERS.bob.uid)), { uid: USERS.bob.uid, stars: 2, updatedAt: created });
    await setDoc(doc(s, ratingPath(FAM_B, R_B, USERS.dana.uid)), { uid: USERS.dana.uid, stars: 5, updatedAt: created });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-stars', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

describe('star ratings: reading', () => {
  it('every member of the family (viewers too) reads all ratings of a recipe', async () => {
    for (const who of ['alice', 'bob', 'carol'] as const) {
      const snap = await assertSucceeds(getDocs(collection(db(who), `families/${FAM_A}/recipes/${R_CAKE}/ratings`)));
      expect(snap.size).toBe(2);
    }
    await assertSucceeds(getDoc(doc(db('carol'), ratingPath(FAM_A, R_CAKE, USERS.bob.uid))));
  });
  it('a non-member reads nothing (not the list, not one doc)', async () => {
    await assertFails(getDocs(collection(db('mallory'), `families/${FAM_A}/recipes/${R_CAKE}/ratings`)));
    await assertFails(getDoc(doc(db('mallory'), ratingPath(FAM_A, R_CAKE, USERS.bob.uid))));
    await assertFails(getDocs(collection(db('dana'), `families/${FAM_A}/recipes/${R_CAKE}/ratings`)));
  });
  it('signed out reads nothing', async () => {
    await assertFails(getDocs(collection(env.unauthenticatedContext().firestore() as unknown as Firestore, `families/${FAM_A}/recipes/${R_CAKE}/ratings`)));
  });
  it('across families, a user lists only their own ratings (for "delete my account")', async () => {
    const mine = await assertSucceeds(getDocs(query(collectionGroup(db('carol'), 'ratings'), where('uid', '==', USERS.carol.uid))));
    expect(mine.size).toBe(2);
    await assertFails(getDocs(collectionGroup(db('carol'), 'ratings')));
    await assertFails(getDocs(query(collectionGroup(db('mallory'), 'ratings'), where('uid', '==', USERS.carol.uid))));
  });
});

describe('star ratings: my own rating', () => {
  it('a viewer, an editor and the owner each rate, change and remove their own rating', async () => {
    await assertSucceeds(rate('alice', 5));
    await assertSucceeds(rate('carol', 2));
    await assertSucceeds(rate('bob', 1));
    await assertSucceeds(deleteDoc(doc(db('carol'), ratingPath(FAM_A, R_CAKE, USERS.carol.uid))));
    await assertSucceeds(deleteDoc(doc(db('alice'), ratingPath(FAM_A, R_CAKE, USERS.alice.uid))));
  });
  it('a rating is a whole number from 1 to 5', async () => {
    for (const bad of [0, 6, -1, 2.5, '5', null, true]) await assertFails(rate('carol', bad));
    for (const ok of [1, 2, 3, 4, 5]) await assertSucceeds(rate('carol', ok));
  });
  it('exactly uid, stars and updatedAt: no extra keys, no missing ones', async () => {
    await assertFails(rate('carol', 4, { displayName: 'סבא משה' }));
    await assertFails(rate('carol', 4, { note: 'טעים מאוד!' }));
    await assertFails(setDoc(doc(db('carol'), ratingPath(FAM_A, R_CAKE, USERS.carol.uid)), { uid: USERS.carol.uid, stars: 4 }));
    await assertFails(setDoc(doc(db('carol'), ratingPath(FAM_A, R_CAKE, USERS.carol.uid)), { stars: 4, updatedAt: serverTimestamp() }));
  });
  it('updatedAt is the server time, never the client clock', async () => {
    await assertFails(rate('carol', 4, { updatedAt: Timestamp.fromMillis(Date.now()) }));
  });
  it("the doc id and the uid field are mine: nobody rates in someone else's name", async () => {
    await assertFails(rate('carol', 1, {}, { id: USERS.bob.uid }));
    await assertFails(rate('carol', 1, { uid: USERS.bob.uid }, { id: USERS.bob.uid }));
    await assertFails(rate('carol', 1, { uid: USERS.bob.uid }));
  });
  it("nobody changes or deletes someone else's rating, the owner included", async () => {
    await assertFails(setDoc(doc(db('alice'), ratingPath(FAM_A, R_CAKE, USERS.bob.uid)), { uid: USERS.bob.uid, stars: 1, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db('carol'), ratingPath(FAM_A, R_CAKE, USERS.bob.uid))));
    await assertFails(deleteDoc(doc(db('alice'), ratingPath(FAM_A, R_CAKE, USERS.bob.uid))));
  });
  it('a non-member cannot rate, even under their own uid', async () => {
    await assertFails(rate('mallory', 5));
    await assertFails(rate('dana', 5));
    await assertFails(rate('mallory', 5, {}, { f: FAM_B, r: R_B }));
  });
  it('the recipe must exist in that family', async () => {
    await assertFails(rate('carol', 4, {}, { r: R_GONE }));
    await assertFails(rate('dana', 4, {}, { r: R_CAKE, f: FAM_B }));
  });
});

describe('star ratings: cleanup', () => {
  it('purging a recipe removes its ratings in the same batch (an editor, after 30 days or not)', async () => {
    const a = db('alice');
    const b = writeBatch(a);
    b.delete(doc(a, `families/${FAM_A}/recipes/${R_SOUP}`));
    b.delete(doc(a, ratingPath(FAM_A, R_SOUP, USERS.carol.uid)));
    b.delete(doc(a, ratingPath(FAM_A, R_SOUP, USERS.bob.uid)));
    await assertSucceeds(b.commit());
  });
  it("an editor removes others' ratings only together with the recipe", async () => {
    await assertFails(deleteDoc(doc(db('bob'), ratingPath(FAM_A, R_CAKE, USERS.carol.uid))));
    // Left over after the recipe is gone (a purge that was cut short): an editor may clean up.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore() as unknown as Firestore, `families/${FAM_A}/recipes/${R_SOUP}`));
    });
    await assertSucceeds(deleteDoc(doc(db('bob'), ratingPath(FAM_A, R_SOUP, USERS.carol.uid))));
    // A viewer never removes someone else's.
    await assertFails(deleteDoc(doc(db('carol'), ratingPath(FAM_A, R_SOUP, USERS.bob.uid))));
  });
  it('a viewer cannot purge ratings with a recipe delete they are not allowed', async () => {
    const c = db('carol');
    const b = writeBatch(c);
    b.delete(doc(c, `families/${FAM_A}/recipes/${R_SOUP}`));
    b.delete(doc(c, ratingPath(FAM_A, R_SOUP, USERS.bob.uid)));
    await assertFails(b.commit());
  });
  it('"delete my account": I delete every rating of mine, in every family', async () => {
    const c = db('carol');
    const mine = await getDocs(query(collectionGroup(c, 'ratings'), where('uid', '==', USERS.carol.uid)));
    const b = writeBatch(c);
    for (const d of mine.docs) b.delete(d.ref);
    await assertSucceeds(b.commit());
  });
});
