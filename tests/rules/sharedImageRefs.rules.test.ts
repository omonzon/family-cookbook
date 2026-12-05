import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, getDoc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The client module is imported below; its app wiring (Firebase app/auth, recipe and option APIs)
// is not needed for the ref functions, which take the test's Firestore.
vi.mock('../../src/firebase/db', () => ({ db: {} }));
vi.mock('../../src/recipes/api', () => ({ startCreateRecipe: () => ({ id: '', done: Promise.resolve() }) }));
vi.mock('../../src/options/api', () => ({ addOption: async () => '', readAllOptions: async () => ({}) }));

// Copy-on-Write photo references (sharedImageRefs/{publicId with '/' → '__'}): which family books still
// use a Cloudinary photo. The Worker keeps the photo while another book is listed, so a write may only
// add books the writer is a member of (any role; the origin book gets no exception) or remove books
// the writer edits, one change at a time; the doc id must be the publicId it describes.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N'; // origin of the photo
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D';
const FAM_D = 'fD2pW6rT0yUi8Oa4Sd7F';
const FAM_M = 'fM5zX1cV7bN3mQ9wE2rT'; // mallory's own book

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A and B
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // owner of B and D, not in A
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger, owner of M only
  erez: { uid: 'uErez3Wq8Lm1Zx5', email: 'erez.levi@example.com' }, // viewer in B, owner of E, not in A
} as const;
const FAM_E = 'fE8sK3nB6vC1xZ9mL4qP';
type Who = keyof typeof USERS;

const PID = `families/${FAM_A}/cover/x9Kq2LmZabcdEf12`;
const refId = (publicId: string) => publicId.replace(/\//g, '__');
const REF = `sharedImageRefs/${refId(PID)}`;

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
const write = (who: Who, families: string[], path = REF, publicId = PID) => setDoc(doc(db(who), path), { publicId, families, updatedAt: serverTimestamp() });

async function seed(refFamilies: string[] | null) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    const now = Timestamp.now();
    const fam = (id: string, name: string, owner: Who) => setDoc(doc(s, `families/${id}`), { name, ownerUid: USERS[owner].uid, createdAt: now, schemaVersion: 1 });
    const member = (f: string, who: Who, role: string) =>
      setDoc(doc(s, `families/${f}/members/${USERS[who].uid}`), { uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: now });
    await fam(FAM_A, 'משפחת כהן', 'alice');
    await fam(FAM_B, 'הצד של אבא', 'dana');
    await fam(FAM_D, 'ספר המתכונים של דנה', 'dana');
    await fam(FAM_M, 'משפחה זרה', 'mallory');
    await member(FAM_A, 'alice', 'owner');
    await member(FAM_A, 'bob', 'editor');
    await member(FAM_A, 'carol', 'viewer');
    await member(FAM_B, 'dana', 'owner');
    await member(FAM_B, 'bob', 'editor');
    await member(FAM_D, 'dana', 'owner');
    await member(FAM_M, 'mallory', 'owner');
    await fam(FAM_E, 'משפחת לוי', 'erez');
    await member(FAM_E, 'erez', 'owner');
    await member(FAM_B, 'erez', 'viewer');
    if (refFamilies) await setDoc(doc(s, REF), { publicId: PID, families: refFamilies, updatedAt: now });
  });
}

async function storedFamilies(): Promise<unknown> {
  let out: unknown = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await getDoc(doc(ctx.firestore() as unknown as Firestore, REF));
    out = snap.exists() ? snap.data().families : null;
  });
  return out;
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-sharedrefs', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
});

describe('sharedImageRefs: the direct copy flow', () => {
  it('an editor of both books registers a copied photo as [origin, target]', async () => {
    await seed(null);
    await assertSucceeds(write('bob', [FAM_A, FAM_B]));
  });
  it('a copy adds the target book to an existing list', async () => {
    await seed([FAM_A]);
    await assertSucceeds(write('bob', [FAM_A, FAM_B]));
  });
  it('copying a copied recipe onward: the owner of B and D (not in the origin book) adds D, the listed source book first', async () => {
    await seed([FAM_A, FAM_B]);
    await assertSucceeds(write('dana', [FAM_B, FAM_A, FAM_D]));
    await env.clearFirestore();
    await seed([FAM_B]); // the origin book already released the photo
    await assertSucceeds(write('dana', [FAM_B, FAM_D]));
  });
  it('older clients wrote [listed..., added...]: the source book in second place still vouches', async () => {
    await seed([FAM_A, FAM_B]);
    await assertSucceeds(write('dana', [FAM_A, FAM_B, FAM_D]));
  });
  it('a viewer of the source book copies onward into their own book (adds the target)', async () => {
    await seed([FAM_A, FAM_B]);
    await assertSucceeds(write('erez', [FAM_B, FAM_A, FAM_E]));
  });
  it('a viewer of the origin book copies into their own book', async () => {
    await seed(null);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, `families/${FAM_A}/members/${USERS.erez.uid}`), { uid: USERS.erez.uid, email: USERS.erez.email, displayName: 'ארז', role: 'viewer', joinedAt: Timestamp.now() });
    });
    await assertSucceeds(write('erez', [FAM_A, FAM_E]));
  });
  it('anyone signed in may read a ref (the Worker reads it with the caller’s token)', async () => {
    await seed([FAM_A, FAM_B]);
    await assertSucceeds(getDoc(doc(db('mallory'), REF)));
  });
});

describe('sharedImageRefs: releasing a book', () => {
  it('an editor of A removes A while B still uses the photo', async () => {
    await seed([FAM_A, FAM_B]);
    await assertSucceeds(write('alice', [FAM_B]));
    expect(await storedFamilies()).toEqual([FAM_B]);
  });
  it('the editor of the last book deletes the ref', async () => {
    await seed([FAM_B]);
    await assertSucceeds(deleteDoc(doc(db('dana'), REF)));
  });
});

// The client code itself against these Rules: the order it writes, and the recipe scan of F2.
describe('sharedImageRefs: the client against the Rules', () => {
  it('registerSharedImagesIn copies onward with the source first, and reports a photo the Rules refuse', async () => {
    const { registerSharedImagesIn } = await import('../../src/transfers/directCopy');
    await seed([FAM_A, FAM_B]);
    await expect(registerSharedImagesIn(db('dana'), [PID], [FAM_B, FAM_D])).resolves.toEqual([]);
    expect(await storedFamilies()).toEqual([FAM_B, FAM_A, FAM_D]);
    await expect(registerSharedImagesIn(db('mallory'), [PID], [FAM_M, FAM_M])).resolves.toEqual([PID]);
    expect(await storedFamilies()).toEqual([FAM_B, FAM_A, FAM_D]);
  });
  it('releaseSharedImageIn keeps B listed while another recipe of B still shows the photo', async () => {
    const { releaseSharedImageIn } = await import('../../src/transfers/directCopy');
    await seed([FAM_A, FAM_B]);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, `families/${FAM_B}/recipes/rKeep00000000000001`), { title: 'מלוואח', coverImageId: PID, originalScanIds: [], steps: [] });
    });
    await expect(releaseSharedImageIn(db('dana'), PID, FAM_B, 'rGone00000000000002')).resolves.toBe(false);
    expect(await storedFamilies()).toEqual([FAM_A, FAM_B]);
    await expect(releaseSharedImageIn(db('dana'), PID, FAM_B, 'rKeep00000000000001')).resolves.toBe(false); // A still uses it
    expect(await storedFamilies()).toEqual([FAM_A]);
  });
});

describe('ATTACK: sharedImageRefs', () => {
  it('a stranger cannot delete a ref, or empty its list', async () => {
    await seed([FAM_A, FAM_B]);
    await assertFails(deleteDoc(doc(db('mallory'), REF)));
    await assertFails(write('mallory', []));
    await seed([FAM_B]);
    await assertFails(deleteDoc(doc(db('mallory'), REF)));
  });
  it('a stranger cannot add a book they do not edit', async () => {
    await seed([FAM_A]);
    await assertFails(write('mallory', [FAM_A, FAM_D]));
    await assertFails(write('mallory', [FAM_A, 'fFake0000000000000001']));
    await env.clearFirestore();
    await seed(null);
    await assertFails(write('mallory', [FAM_D]));
    await assertFails(write('mallory', [FAM_M, FAM_D]));
  });
  it('a stranger who knows the publicId cannot create a ref for the origin book, nor add the origin back', async () => {
    await seed(null);
    await assertFails(write('mallory', [FAM_A]));
    await assertFails(write('mallory', [FAM_A, FAM_M]));
    await seed([FAM_B]);
    await assertFails(write('mallory', [FAM_B, FAM_A]));
    expect(await storedFamilies()).toEqual([FAM_B]);
  });
  // F1: a stranger who learns a publicId must not list their own book, which would keep the photo in
  // Cloudinary after its owners delete it, and let the stranger use it as a cover.
  it('a stranger cannot pin someone else’s photo by listing their own book', async () => {
    await seed(null);
    await assertFails(write('mallory', [FAM_M]));
    await seed([FAM_A]);
    await assertFails(write('mallory', [FAM_A, FAM_M]));
    await assertFails(write('mallory', [FAM_M, FAM_A]));
    await seed([FAM_A, FAM_B]);
    await assertFails(write('mallory', [FAM_A, FAM_B, FAM_M]));
    expect(await storedFamilies()).toEqual([FAM_A, FAM_B]);
  });
  it('a member of a book that does not use the photo cannot list another of their books', async () => {
    // Dana is in B and D, but the photo is only A's: no listed book and not the origin vouches for it.
    await seed(null);
    await assertFails(write('dana', [FAM_B, FAM_D]));
    await seed([FAM_A]);
    await assertFails(write('dana', [FAM_A, FAM_D]));
    await assertFails(write('dana', [FAM_D, FAM_A]));
    await assertFails(write('dana', [FAM_B, FAM_A, FAM_D]));
  });
  it('an editor of A cannot remove B, nor delete while B is listed', async () => {
    await seed([FAM_A, FAM_B]);
    await assertFails(write('alice', [FAM_A]));
    await assertFails(deleteDoc(doc(db('alice'), REF)));
    await seed([FAM_B]);
    await assertFails(deleteDoc(doc(db('alice'), REF)));
  });
  it('a viewer of A cannot remove A', async () => {
    await seed([FAM_A, FAM_B]);
    await assertFails(write('carol', [FAM_B]));
  });
  it('one write changes one direction only (no swap of a book for another)', async () => {
    await seed([FAM_A, FAM_B]);
    // Dana edits both B and D, but swapping B for D in one write would hide B's use of the photo.
    await assertFails(write('dana', [FAM_A, FAM_D]));
    expect(await storedFamilies()).toEqual([FAM_A, FAM_B]);
  });
  it('the doc id must be the publicId with "/" replaced by "__", and the publicId a family photo', async () => {
    await seed(null);
    const other = `families/${FAM_A}/cover/zzOtherPhoto1234`;
    await assertFails(write('bob', [FAM_A, FAM_B], `sharedImageRefs/${refId(other)}`, PID));
    await assertFails(write('bob', [FAM_A, FAM_B], 'sharedImageRefs/anything', PID));
    await assertFails(write('bob', [FAM_B], `sharedImageRefs/${refId('samples/dog')}`, 'samples/dog'));
    const madeIt = `families/${FAM_A}/madeit/${USERS.bob.uid}/q7Lm2Zx9abcd`;
    await assertFails(write('bob', [FAM_A, FAM_B], `sharedImageRefs/${refId(madeIt)}`, madeIt));
    const traversal = `families/${FAM_A}/../${FAM_B}/x`;
    await assertFails(write('bob', [FAM_B], `sharedImageRefs/${refId(traversal)}`, traversal));
  });
  it('a list with a duplicate or a non-id entry is refused', async () => {
    await seed(null);
    await assertFails(write('bob', [FAM_B, FAM_B]));
    await assertFails(write('bob', [FAM_A, 'families/x/members']));
  });
});
