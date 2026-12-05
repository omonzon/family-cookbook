import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, type RecipeContent } from '../../src/model/recipe';

// Item 6: sending recipes to another family (Firestore only). A transfer doc (recipeTransfers/{id})
// carries up to 10 recipes to an email address; the addressee claims it into a book they manage, and
// an owner or editor of that book accepts or declines it. A per-sender quota doc
// (recipeTransferQuota/{uid}) caps it at 20 transfer docs per 24 hours (the same trick as
// familyInviteQuota), and users/{uid}/blockedSenders/{senderUid} is the addressee's private block list.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N'; // the sending book
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D'; // the addressee's book
const FAM_C = 'fC9rTy3Ui7Op1As5Df2G'; // a third book (another manager)
const TR = 'tR1aNsF3eR7kQ2mZ9xLp'; // 20-char auto-id style
const TR2 = 'tR2bOtG4fS8lR3nA0yMq';
const BATCH = 'bA7cHk2Lm9Qz4Xw1Ev5R';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A, no display name
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor of A (the usual sender)
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer of A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana.levi@example.co.il' }, // owner of B: the addressee
  erin: { uid: 'uErin1sT5mK9eBv1', email: 'erin@example.com' }, // editor of B
  frank: { uid: 'uFrank3wQ7zXc0Np', email: 'frank@example.com' }, // viewer of B
  zara: { uid: 'uZara5yH2jK8lMn4', email: 'zara@example.com' }, // owner of C only
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger, ex-member of A
} as const;
type Who = keyof typeof USERS;

const DAY = 24 * 60 * 60 * 1000;
const NAMES: Partial<Record<Who, string>> = { bob: 'בוב כהן', dana: 'דנה לוי', erin: 'ערין', frank: 'פרנק', carol: 'כרמל' };
let env: RulesTestEnvironment;
const db = (who: Who, opts: { verified?: boolean; email?: string } = {}) =>
  env
    .authenticatedContext(USERS[who].uid, { email: opts.email ?? USERS[who].email, email_verified: opts.verified ?? true })
    .firestore() as unknown as Firestore;
const trRef = (d: Firestore, id = TR) => doc(d, `recipeTransfers/${id}`);
const quotaRef = (d: Firestore, who: Who) => doc(d, `recipeTransferQuota/${USERS[who].uid}`);
const admin = async (fn: (s: Firestore) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await fn(ctx.firestore() as unknown as Firestore);
  });

// ---- a realistic transferred recipe (src/model/transferSchema.ts shape: content, source, options) ----
const hebrew = (n: number) => 'מערבבים את הקמח עם השמרים ומניחים לתפוח. '.repeat(Math.ceil(n / 41)).slice(0, n);
function transferRecipe(i: number, opts: { big?: boolean } = {}): Record<string, unknown> {
  const content: RecipeContent = {
    ...EMPTY_CONTENT,
    title: `עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה ${i + 1}`,
    story: opts.big ? hebrew(5000) : 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים.',
    fromPerson: 'סבתא רוחמה',
    servings: 12,
    prepMin: 40,
    cookMin: 35,
    kashrut: 'dairy',
    ingredientGroups: [
      {
        id: 'gAb3dEf9hJk1',
        title: 'לבצק',
        items: [
          { id: 'iQ2wE4rT6yU8', qty: 1.5, unitId: 'uKp0LmN8bVc2', name: 'קֶמַח', note: '' },
          { id: 'iZ9xC7vB5nM3', qty: 100, unitId: 'uG7hJ5kL3mN1', name: 'חמאה', note: 'רכה' },
        ],
      },
    ],
    steps: Array.from({ length: opts.big ? 60 : 2 }, (_, s) => ({
      id: `sLk8Jh6Gf${String(s).padStart(3, '0')}`,
      text: opts.big ? hebrew(300) : 'מערבבים ולשים 10 דקות',
      timerSec: 600,
      imageId: s === 0 ? `families/${FAM_A}/step_Qw8Er7Ty${i}` : null,
    })),
    occasionIds: ['oShbEv1Qw2Er'],
    courseIds: ['oCake3Ty4Ui5'],
    makeAhead: true,
    passover: 'no',
    coverImageId: `families/${FAM_A}/cover_Zx9Cv8Bn${i}`,
    originalScanIds: [],
  };
  return {
    content,
    source: { kind: 'website', platform: null, url: 'https://savta-recipes.co.il/shmarim', urlHash: null, author: 'סבתא רוחמה', authorUrl: null, extractedFrom: ['jsonld'] },
    options: {
      course: [{ id: 'oCake3Ty4Ui5', label: 'עוגות', systemKey: 'cake' }],
      occasion: [{ id: 'oShbEv1Qw2Er', label: 'שבת', systemKey: 'shabbat' }],
      unit: [
        { id: 'uKp0LmN8bVc2', label: 'כוס', systemKey: 'cup' },
        { id: 'uG7hJ5kL3mN1', label: 'גרם', systemKey: 'gram' },
      ],
    },
  };
}
const recipesOf = (n: number, big = false) => Array.from({ length: n }, (_, i) => transferRecipe(i, { big }));

async function seed() {
  await admin(async (s) => {
    const created = Timestamp.fromMillis(Date.now() - DAY);
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_C}`), { name: 'ספר המתכונים של זרה', ownerUid: USERS.zara.uid, createdAt: created, schemaVersion: 1 });
    const mk = (who: Who, role: string) => ({
      uid: USERS[who].uid,
      email: USERS[who].email,
      role,
      joinedAt: created,
      ...(NAMES[who] ? { displayName: NAMES[who] } : {}),
    });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), mk('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), mk('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), mk('carol', 'viewer'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), mk('dana', 'owner'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.erin.uid}`), mk('erin', 'editor'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.frank.uid}`), mk('frank', 'viewer'));
    await setDoc(doc(s, `families/${FAM_C}/members/${USERS.zara.uid}`), mk('zara', 'owner'));
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-transfers', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const transferData = (who: Who, from: string, extra: Record<string, unknown> = {}) => {
  const recipes = (extra.recipes as unknown[] | undefined) ?? recipesOf(3);
  return {
    fromUid: USERS[who].uid,
    fromFamilyId: from,
    fromFamilyName: 'משפחת כהן',
    fromName: NAMES[who] ?? '',
    fromEmail: USERS[who].email,
    toEmail: USERS.dana.email,
    batchId: BATCH,
    part: 1,
    parts: 1,
    recipeCount: recipes.length,
    recipes,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY - 60_000),
    status: 'pending',
    toFamilyId: null,
    decidedBy: null,
    decidedAt: null,
    acceptedCount: null,
    ...extra,
  };
};

/** What the client does: the quota doc and one transfer doc, in one batch. */
function send(
  who: Who,
  from = FAM_A,
  opts: { id?: string; extra?: Record<string, unknown>; quota?: Record<string, unknown> | 'none'; first?: boolean; d?: Firestore } = {},
) {
  const d = opts.d ?? db(who);
  const id = opts.id ?? TR;
  const b = writeBatch(d);
  if (opts.quota !== 'none') {
    const q = opts.quota ?? { windowStart: serverTimestamp(), count: 1, lastTransferId: id };
    if (opts.first === false) b.update(quotaRef(d, who), q);
    else b.set(quotaRef(d, who), q);
  }
  b.set(trRef(d, id), transferData(who, from, opts.extra));
  return b.commit();
}

async function seedQuota(who: Who, count: number, hoursAgo: number, lastTransferId = 'qOld0000000000000001') {
  await admin((s) =>
    setDoc(doc(s, `recipeTransferQuota/${USERS[who].uid}`), {
      windowStart: Timestamp.fromMillis(Date.now() - hoursAgo * 3_600_000),
      count,
      lastTransferId,
    }),
  );
}
const patch = (data: Record<string, unknown>, id = TR) => admin((s) => updateDoc(trRef(s, id), data));
const stored = async (id = TR) => {
  let data: Record<string, unknown> | undefined;
  await env.withSecurityRulesDisabled(async (ctx) => {
    data = (await getDoc(trRef(ctx.firestore() as unknown as Firestore, id))).data();
  });
  return data;
};

// ---------------------------------------------------------------------------------------------
describe('sending (create)', () => {
  it('an editor sends from their book, with the quota doc in the same batch', async () => {
    await assertSucceeds(send('bob'));
    expect(await stored()).toMatchObject({ fromUid: USERS.bob.uid, fromName: 'בוב כהן', status: 'pending', recipeCount: 3, toFamilyId: null });
  });
  it('an owner with no display name sends with fromName ""', async () => {
    await assertSucceeds(send('alice'));
  });
  it('a viewer, a stranger (ex-member) and a manager of ANOTHER book cannot send from A', async () => {
    await assertFails(send('carol'));
    await assertFails(send('mallory'));
    await assertFails(send('dana'));
    await assertFails(send('zara', FAM_A, { extra: { fromUid: USERS.zara.uid } }));
  });
  it('a former editor (member doc removed) can no longer send', async () => {
    await admin((s) => deleteDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`)));
    await assertFails(send('bob'));
  });
  it('an unverified email cannot send', async () => {
    await assertFails(send('bob', FAM_A, { d: db('bob', { verified: false }) }));
  });
  it('ATTACK: the sender fields cannot be forged', async () => {
    await assertFails(send('bob', FAM_A, { extra: { fromUid: USERS.alice.uid } }));
    await assertFails(send('bob', FAM_A, { extra: { fromFamilyId: FAM_B } })); // a book bob does not edit
    await assertFails(send('bob', FAM_A, { extra: { fromFamilyName: 'משפחה אחרת' } }));
    await assertFails(send('bob', FAM_A, { extra: { fromName: 'סבתא רוחמה' } }));
    await assertFails(send('alice', FAM_A, { extra: { fromName: 'אליס' } })); // no display name → ''
    await assertFails(send('bob', FAM_A, { extra: { fromEmail: 'alice@example.com' } }));
    await assertFails(send('bob', FAM_A, { extra: { fromEmail: 'Bob@Example.com' } }));
    await assertFails(send('bob', FAM_A, { extra: { fromFamilyId: 'fA7kQ2mZ9xLp3Rt8Wv1N/../x' } }));
  });
  it('the address: lower-case, an email, not my own (whatever the case of my token)', async () => {
    await assertFails(send('bob', FAM_A, { extra: { toEmail: USERS.bob.email } }));
    await assertFails(send('bob', FAM_A, { d: db('bob', { email: 'BOB@Example.com' }), extra: { fromEmail: 'bob@example.com', toEmail: 'bob@example.com' } }));
    await assertFails(send('bob', FAM_A, { extra: { toEmail: 'Dana.Levi@Example.co.il' } }));
    await assertFails(send('bob', FAM_A, { extra: { toEmail: 'not-an-email' } }));
    await assertFails(send('bob', FAM_A, { extra: { toEmail: '' } }));
    await assertFails(send('bob', FAM_A, { extra: { toEmail: `${'a'.repeat(250)}@x.co` } }));
    await assertFails(send('bob', FAM_A, { extra: { toEmail: 'dana levi@example.co.il' } }));
  });
  it('a token email in another case still writes the lower-case fromEmail', async () => {
    await assertSucceeds(send('bob', FAM_A, { d: db('bob', { email: 'Bob@Example.com' }) }));
  });
  it('parts, batch and counts are bounded', async () => {
    await assertSucceeds(send('bob', FAM_A, { extra: { part: 5, parts: 5 } }));
    await env.clearFirestore();
    await seed();
    await assertFails(send('bob', FAM_A, { extra: { part: 6, parts: 6 } }));
    await assertFails(send('bob', FAM_A, { extra: { part: 3, parts: 2 } }));
    await assertFails(send('bob', FAM_A, { extra: { part: 0, parts: 1 } }));
    await assertFails(send('bob', FAM_A, { extra: { part: 1.5, parts: 2 } }));
    await assertFails(send('bob', FAM_A, { extra: { parts: '1' } }));
    await assertFails(send('bob', FAM_A, { extra: { batchId: 'bad id!' } }));
    await assertFails(send('bob', FAM_A, { extra: { recipeCount: 2 } })); // != recipes.size()
    await assertFails(send('bob', FAM_A, { extra: { recipes: [], recipeCount: 0 } }));
  });
  it('status, decision fields and toFamilyId start empty; createdAt is the server time', async () => {
    await assertFails(send('bob', FAM_A, { extra: { status: 'accepted' } }));
    await assertFails(send('bob', FAM_A, { extra: { toFamilyId: FAM_B } }));
    await assertFails(send('bob', FAM_A, { extra: { decidedBy: USERS.dana.uid } }));
    await assertFails(send('bob', FAM_A, { extra: { decidedAt: Timestamp.now() } }));
    await assertFails(send('bob', FAM_A, { extra: { acceptedCount: 3 } }));
    await assertFails(send('bob', FAM_A, { extra: { createdAt: Timestamp.fromMillis(Date.now() - DAY) } }));
  });
  it('the expiry is in the future and at most 30 days away', async () => {
    await assertFails(send('bob', FAM_A, { extra: { expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY + 3_600_000) } }));
    await assertFails(send('bob', FAM_A, { extra: { expiresAt: Timestamp.fromMillis(Date.now() - 60_000) } }));
    await assertFails(send('bob', FAM_A, { extra: { expiresAt: Date.now() + DAY } }));
    await assertSucceeds(send('bob', FAM_A, { extra: { expiresAt: Timestamp.fromMillis(Date.now() + DAY) } }));
  });
  it('extra or missing fields are refused', async () => {
    await assertFails(send('bob', FAM_A, { extra: { admin: true } }));
    const d = db('bob');
    const b = writeBatch(d);
    b.set(quotaRef(d, 'bob'), { windowStart: serverTimestamp(), count: 1, lastTransferId: TR });
    const data: Record<string, unknown> = transferData('bob', FAM_A);
    delete data.acceptedCount;
    b.set(trRef(d), data);
    await assertFails(b.commit());
  });
  it('needs a random id of 20-64 letters and digits', async () => {
    await assertFails(send('bob', FAM_A, { id: 'short' }));
    await assertFails(send('bob', FAM_A, { id: 'tR1aNsF3eR7kQ2mZ9x_p' }));
  });
});

describe('the recipes list (what the rules can see)', () => {
  it('10 full-size Hebrew recipes pass (the size boundary: about 460 KB)', async () => {
    const recipes = recipesOf(10, true);
    expect(JSON.stringify(recipes).length).toBeGreaterThan(250_000);
    await assertSucceeds(send('bob', FAM_A, { extra: { recipes } }));
  });
  it('11 recipes are refused', async () => {
    await assertFails(send('bob', FAM_A, { extra: { recipes: recipesOf(11) } }));
  });
  it('one recipe with only content passes (source and options are optional)', async () => {
    await assertSucceeds(send('bob', FAM_A, { extra: { recipes: [{ content: transferRecipe(0).content }] } }));
  });
  it('ATTACK: an unknown top-level key in any of the 10 recipes is refused', async () => {
    for (const at of [0, 4, 9]) {
      const recipes = recipesOf(10);
      recipes[at] = { ...recipes[at], layout: { templateId: 'classic' } };
      await assertFails(send('bob', FAM_A, { extra: { recipes } }));
    }
    const withComments = recipesOf(2);
    withComments[1] = { ...withComments[1], comments: [{ text: 'טעים!' }] };
    await assertFails(send('bob', FAM_A, { extra: { recipes: withComments } }));
  });
  it('ATTACK: a recipe that is not a map, or has no content map, is refused', async () => {
    await assertFails(send('bob', FAM_A, { extra: { recipes: [transferRecipe(0), 'עוגה'] } }));
    await assertFails(send('bob', FAM_A, { extra: { recipes: [transferRecipe(0), null] } }));
    await assertFails(send('bob', FAM_A, { extra: { recipes: [{ options: {} }] } }));
    await assertFails(send('bob', FAM_A, { extra: { recipes: [{ content: 'כותרת' }] } }));
    await assertFails(send('bob', FAM_A, { extra: { recipes: [{ content: {}, options: 'x' }] } }));
    await assertFails(send('bob', FAM_A, { extra: { recipes: [{ content: {}, source: 'x' }] } }));
    await assertFails(send('bob', FAM_A, { extra: { recipes: { 0: transferRecipe(0) }, recipeCount: 1 } }));
  });
});

describe('the quota: at most 20 transfer docs per sender per 24 hours', () => {
  it('without the quota doc in the same batch there is no transfer', async () => {
    await assertFails(send('bob', FAM_A, { quota: 'none' }));
    await seedQuota('bob', 1, 1);
    await assertFails(send('bob', FAM_A, { quota: 'none' }));
    // a quota doc left naming this id from an earlier write does not count: it must change now
    await seedQuota('bob', 1, 1, TR);
    await assertFails(send('bob', FAM_A, { quota: 'none' }));
    await assertFails(send('bob', FAM_A, { first: false, quota: { count: 2, lastTransferId: TR } }));
  });
  it('the quota must name this very doc, and one increment pays for one doc only', async () => {
    await assertFails(send('bob', FAM_A, { quota: { windowStart: serverTimestamp(), count: 1, lastTransferId: TR2 } }));
    const d = db('bob');
    const b = writeBatch(d);
    b.set(quotaRef(d, 'bob'), { windowStart: serverTimestamp(), count: 1, lastTransferId: TR });
    b.set(trRef(d, TR), transferData('bob', FAM_A));
    b.set(trRef(d, TR2), transferData('bob', FAM_A, { part: 2, parts: 2 }));
    await assertFails(b.commit());
  });
  it('the 20th passes, the 21st inside the window is refused', async () => {
    await seedQuota('bob', 19, 2);
    await assertSucceeds(send('bob', FAM_A, { first: false, quota: { count: 20, lastTransferId: TR } }));
    await assertFails(send('bob', FAM_A, { id: TR2, first: false, quota: { count: 21, lastTransferId: TR2 } }));
    await assertFails(send('bob', FAM_A, { id: TR2, first: false, quota: { count: 1, lastTransferId: TR2 } })); // cannot count backwards
    await assertFails(send('bob', FAM_A, { id: TR2, first: false, quota: { count: 20, windowStart: serverTimestamp(), lastTransferId: TR2 } }));
  });
  it('counts by exactly one', async () => {
    await seedQuota('bob', 3, 2);
    await assertFails(send('bob', FAM_A, { first: false, quota: { count: 5, lastTransferId: TR } }));
    await assertFails(send('bob', FAM_A, { first: false, quota: { count: 3, lastTransferId: TR } }));
    await assertSucceeds(send('bob', FAM_A, { first: false, quota: { count: 4, lastTransferId: TR } }));
  });
  it('after the window the count starts again, and the window cannot be reset early', async () => {
    await seedQuota('bob', 20, 2);
    await assertFails(send('bob', FAM_A, { first: false, quota: { windowStart: serverTimestamp(), count: 1, lastTransferId: TR } }));
    await seedQuota('bob', 20, 25);
    await assertFails(send('bob', FAM_A, { first: false, quota: { count: 21, lastTransferId: TR } })); // the old window is over
    await assertSucceeds(send('bob', FAM_A, { first: false, quota: { windowStart: serverTimestamp(), count: 1, lastTransferId: TR } }));
  });
  it('a first quota doc starts at one, now; extra fields are refused', async () => {
    await assertFails(send('bob', FAM_A, { quota: { windowStart: serverTimestamp(), count: 0, lastTransferId: TR } }));
    await assertFails(send('bob', FAM_A, { quota: { windowStart: serverTimestamp(), count: 5, lastTransferId: TR } }));
    await assertFails(send('bob', FAM_A, { quota: { windowStart: Timestamp.fromMillis(Date.now() - 2 * DAY), count: 1, lastTransferId: TR } }));
    await assertFails(send('bob', FAM_A, { quota: { windowStart: serverTimestamp(), count: 1, lastTransferId: TR, bonus: 100 } }));
  });
  it('the doc cannot be deleted, read or written by someone else', async () => {
    await seedQuota('bob', 20, 2);
    await assertFails(deleteDoc(quotaRef(db('bob'), 'bob')));
    await assertFails(setDoc(quotaRef(db('mallory'), 'bob'), { windowStart: serverTimestamp(), count: 1, lastTransferId: TR2 }));
    await assertFails(getDoc(quotaRef(db('mallory'), 'bob')));
    await assertFails(getDocs(collection(db('bob'), 'recipeTransferQuota')));
    await assertSucceeds(getDoc(quotaRef(db('bob'), 'bob')));
  });
});

describe('reading', () => {
  const list = (d: Firestore, ...w: ReturnType<typeof where>[]) => getDocs(query(collection(d, 'recipeTransfers'), ...w));
  beforeEach(async () => {
    await send('bob');
  });
  it('the sender reads and lists their own', async () => {
    await assertSucceeds(getDoc(trRef(db('bob'))));
    expect((await list(db('bob'), where('fromUid', '==', USERS.bob.uid))).size).toBe(1);
  });
  it('the addressee reads and lists it before claiming (verified, any case of the token email)', async () => {
    await assertSucceeds(getDoc(trRef(db('dana'))));
    await assertSucceeds(getDoc(trRef(db('dana', { email: 'Dana.Levi@Example.co.il' }))));
    await assertFails(getDoc(trRef(db('dana', { verified: false }))));
    expect((await list(db('dana'), where('toEmail', '==', USERS.dana.email), where('toFamilyId', '==', null))).size).toBe(1);
  });
  it('a manager of the sending book reads and lists outgoing transfers from their book', async () => {
    await assertSucceeds(getDoc(trRef(db('alice'))));
    expect((await list(db('alice'), where('fromFamilyId', '==', FAM_A))).size).toBe(1);
  });
  it('ATTACK: nobody else reads or lists it, and no query leaks other transfers', async () => {
    for (const who of ['carol', 'erin', 'frank', 'zara', 'mallory'] as const) await assertFails(getDoc(trRef(db(who))));
    await assertFails(getDocs(collection(db('bob'), 'recipeTransfers')));
    await assertFails(list(db('mallory'), where('fromUid', '==', USERS.bob.uid)));
    await assertFails(list(db('mallory'), where('toEmail', '==', USERS.dana.email), where('toFamilyId', '==', null)));
    await assertFails(list(db('dana'), where('toFamilyId', '==', null)));
    await assertFails(list(db('dana'), where('toEmail', '==', USERS.dana.email))); // without toFamilyId == null
    await assertFails(list(db('carol'), where('fromFamilyId', '==', FAM_A))); // a non-manager co-member of the sender
    await assertFails(list(db('zara'), where('toFamilyId', '==', FAM_B)));
    await assertFails(list(db('frank'), where('toFamilyId', '==', FAM_B)));
  });
  it('after claiming: owners and editors of the target book read and list it; viewers and the old address path do not', async () => {
    await assertSucceeds(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B }));
    await assertSucceeds(getDoc(trRef(db('dana'))));
    await assertSucceeds(getDoc(trRef(db('erin'))));
    expect((await list(db('erin'), where('toFamilyId', '==', FAM_B))).size).toBe(1);
    expect((await list(db('dana'), where('toFamilyId', '==', FAM_B))).size).toBe(1);
    await assertFails(getDoc(trRef(db('frank'))));
    await assertFails(list(db('frank'), where('toFamilyId', '==', FAM_B)));
    await assertSucceeds(getDoc(trRef(db('bob')))); // the sender still sees their own
    // someone else with the address (a second account with the same email) no longer reads it
    await assertFails(getDoc(trRef(env.authenticatedContext('uOtherDana000001', { email: USERS.dana.email, email_verified: true }).firestore() as unknown as Firestore)));
  });
});

describe('claiming (the addressee picks a book they manage)', () => {
  beforeEach(async () => {
    await send('bob');
  });
  it('the addressee claims into a book they manage', async () => {
    await assertSucceeds(updateDoc(trRef(db('dana', { email: 'DANA.LEVI@example.co.il' })), { toFamilyId: FAM_B }));
    expect((await stored())?.toFamilyId).toBe(FAM_B);
  });
  it('ATTACK: claiming into a book they do not manage (editor, viewer, other, missing) is refused', async () => {
    await admin(async (s) => {
      await setDoc(doc(s, `families/${FAM_C}/members/${USERS.dana.uid}`), { uid: USERS.dana.uid, email: USERS.dana.email, role: 'editor', joinedAt: Timestamp.now() });
      await setDoc(doc(s, `families/${FAM_A}/members/${USERS.dana.uid}`), { uid: USERS.dana.uid, email: USERS.dana.email, role: 'viewer', joinedAt: Timestamp.now() });
    });
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_C })); // editor there, not owner
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_A })); // viewer
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: 'fNoSuchBook000000001' }));
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: 'bad/id' }));
  });
  it('ATTACK: somebody else cannot claim an addressed transfer, not even an owner of the target book', async () => {
    await assertFails(updateDoc(trRef(db('zara')), { toFamilyId: FAM_C }));
    await admin((s) => setDoc(doc(s, `families/${FAM_B}/members/${USERS.zara.uid}`), { uid: USERS.zara.uid, email: USERS.zara.email, role: 'owner', joinedAt: Timestamp.now() }));
    await assertFails(updateDoc(trRef(db('zara')), { toFamilyId: FAM_B }));
    await assertFails(updateDoc(trRef(db('erin')), { toFamilyId: FAM_B }));
    await assertFails(updateDoc(trRef(db('bob')), { toFamilyId: FAM_B })); // not even the sender
    await assertFails(updateDoc(trRef(db('dana', { verified: false })), { toFamilyId: FAM_B }));
  });
  it('ATTACK: a transfer is claimed once; toFamilyId never changes', async () => {
    await assertSucceeds(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B }));
    await admin((s) => setDoc(doc(s, `families/${FAM_C}/members/${USERS.dana.uid}`), { uid: USERS.dana.uid, email: USERS.dana.email, role: 'owner', joinedAt: Timestamp.now() }));
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_C }));
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: null }));
  });
  it('a claim changes only toFamilyId', async () => {
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B, status: 'accepted' }));
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B, expiresAt: Timestamp.fromMillis(Date.now() + 60 * DAY) }));
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B, recipes: recipesOf(10) }));
  });
  it('an expired or decided transfer cannot be claimed', async () => {
    await patch({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B }));
    await patch({ expiresAt: Timestamp.fromMillis(Date.now() + DAY), status: 'declined', recipes: [] });
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B }));
  });
});

describe('declining before claiming (the addressee)', () => {
  const decline = (d: Firestore, extra: Record<string, unknown> = {}, uid = USERS.dana.uid) =>
    updateDoc(trRef(d), { status: 'declined', decidedBy: uid, decidedAt: serverTimestamp(), recipes: [], ...extra });
  beforeEach(async () => {
    await send('bob');
  });
  it('the addressee declines; the recipes are dropped', async () => {
    await assertSucceeds(decline(db('dana')));
    expect(await stored()).toMatchObject({ status: 'declined', decidedBy: USERS.dana.uid, recipes: [], toFamilyId: null });
  });
  it('an expired transfer can still be declined', async () => {
    await patch({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertSucceeds(decline(db('dana')));
  });
  it('ATTACK: nobody else declines, and the decline is exactly status/decidedBy/decidedAt/recipes', async () => {
    await assertFails(decline(db('erin'), {}, USERS.erin.uid));
    await assertFails(decline(db('bob'), {}, USERS.bob.uid));
    await assertFails(decline(db('dana'), {}, USERS.erin.uid)); // decidedBy someone else
    await assertFails(decline(db('dana'), { decidedAt: Timestamp.now() }));
    await assertFails(decline(db('dana'), { recipes: recipesOf(1) }));
    await assertFails(decline(db('dana'), { status: 'accepted', acceptedCount: 3 })); // accepting needs a claimed book
    await assertFails(decline(db('dana'), { acceptedCount: 0 }));
    await assertFails(decline(db('dana'), { toEmail: 'other@example.com' }));
  });
  it('ATTACK: declining twice, or re-inflating the recipes afterwards, is refused', async () => {
    await assertSucceeds(decline(db('dana')));
    await assertFails(decline(db('dana')));
    await assertFails(updateDoc(trRef(db('dana')), { recipes: recipesOf(3) }));
    await assertFails(updateDoc(trRef(db('dana')), { toFamilyId: FAM_B }));
    await assertFails(updateDoc(trRef(db('bob')), { recipes: recipesOf(3), status: 'pending' }));
  });
});

describe('deciding after claiming (owners and editors of the target book)', () => {
  const decide = (who: Who, status: string, acceptedCount: unknown, extra: Record<string, unknown> = {}, d = db(who)) =>
    updateDoc(trRef(d), { status, acceptedCount, decidedBy: USERS[who].uid, decidedAt: serverTimestamp(), recipes: [], ...extra });
  beforeEach(async () => {
    await send('bob');
    await updateDoc(trRef(db('dana')), { toFamilyId: FAM_B });
  });
  it('the owner accepts with a count up to recipeCount', async () => {
    await assertSucceeds(decide('dana', 'accepted', 3));
    expect(await stored()).toMatchObject({ status: 'accepted', acceptedCount: 3, decidedBy: USERS.dana.uid, recipes: [], recipeCount: 3 });
  });
  it('an editor of the book accepts (some, or none saved)', async () => {
    await assertSucceeds(decide('erin', 'accepted', 0));
  });
  it('an editor declines with count 0', async () => {
    await assertSucceeds(decide('erin', 'declined', 0));
  });
  it('ATTACK: a viewer, the wrong book’s editor or owner, the sender and a stranger cannot decide', async () => {
    await assertFails(decide('frank', 'accepted', 3));
    await assertFails(decide('zara', 'accepted', 3));
    await assertFails(decide('bob', 'accepted', 3));
    await assertFails(decide('alice', 'declined', 0));
    await assertFails(decide('mallory', 'declined', 0));
  });
  it('ATTACK: the decision fields are exact', async () => {
    await assertFails(decide('dana', 'accepted', 4)); // > recipeCount
    await assertFails(decide('dana', 'accepted', -1));
    await assertFails(decide('dana', 'accepted', 2.5));
    await assertFails(decide('dana', 'accepted', '3'));
    await assertFails(decide('dana', 'accepted', null));
    await assertFails(decide('dana', 'declined', 2));
    await assertFails(decide('dana', 'pending', 0));
    await assertFails(decide('dana', 'accepted', 3, { decidedBy: USERS.erin.uid }));
    await assertFails(decide('dana', 'accepted', 3, { decidedAt: Timestamp.now() }));
    await assertFails(decide('dana', 'accepted', 3, { recipes: recipesOf(3) }));
    await assertFails(decide('dana', 'accepted', 3, { recipeCount: 10 }));
    await assertFails(decide('dana', 'accepted', 3, { toFamilyId: FAM_C }));
    await assertFails(decide('dana', 'accepted', 3, { fromName: 'אחר' }));
  });
  it('ATTACK: deciding twice, or re-inflating the recipes after a decision, is refused', async () => {
    await assertSucceeds(decide('dana', 'accepted', 2));
    await assertFails(decide('dana', 'accepted', 3));
    await assertFails(decide('erin', 'declined', 0));
    await assertFails(updateDoc(trRef(db('dana')), { recipes: recipesOf(3) }));
    await assertFails(updateDoc(trRef(db('dana')), { status: 'pending' }));
  });
  it('expired: accepting is refused, declining is allowed', async () => {
    await patch({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertFails(decide('dana', 'accepted', 3));
    await assertSucceeds(decide('dana', 'declined', 0));
  });
  it('a demoted editor can no longer decide', async () => {
    await admin((s) => updateDoc(doc(s, `families/${FAM_B}/members/${USERS.erin.uid}`), { role: 'viewer' }));
    await assertFails(decide('erin', 'accepted', 3));
  });
  it('nothing else ever changes after create (the sender cannot edit their transfer)', async () => {
    await assertFails(updateDoc(trRef(db('bob')), { toEmail: 'other@example.com' }));
    await assertFails(updateDoc(trRef(db('bob')), { expiresAt: Timestamp.fromMillis(Date.now() + 20 * DAY) }));
    await assertFails(updateDoc(trRef(db('dana')), { recipes: recipesOf(1), recipeCount: 1 }));
  });
});

// S10: the app empties an expired transfer on its own (expireTransferIn). That write names nobody as
// the decider, and only the server's clock says it is expired: a device whose clock runs ahead must
// not empty a transfer that is still valid. Deciding by hand is unchanged.
describe('expiring (S10: the server time decides, never the device clock)', () => {
  const expire = (d: Firestore, claimed: boolean, extra: Record<string, unknown> = {}) =>
    updateDoc(trRef(d), { status: 'declined', decidedAt: serverTimestamp(), recipes: [], ...(claimed ? { acceptedCount: 0 } : {}), ...extra });
  const claim = () => updateDoc(trRef(db('dana')), { toFamilyId: FAM_B });
  const lapse = () => patch({ expiresAt: Timestamp.fromMillis(Date.now() - 60_000) });
  beforeEach(async () => {
    await send('bob');
  });
  it('a clock running ahead cannot expire a transfer that is still valid: nothing is emptied', async () => {
    await assertFails(expire(db('dana'), false));
    await claim();
    await assertFails(expire(db('dana'), true));
    await assertFails(expire(db('erin'), true));
    const s = await stored();
    expect(s).toMatchObject({ status: 'pending', recipeCount: 3, decidedBy: null, toFamilyId: FAM_B });
    expect(s?.recipes).toHaveLength(3);
  });
  it('once the server time has passed expiresAt, the addressee expires it before claiming; nobody decided', async () => {
    await lapse();
    await assertSucceeds(expire(db('dana'), false));
    expect(await stored()).toMatchObject({ status: 'declined', decidedBy: null, recipes: [], acceptedCount: null, toFamilyId: null });
  });
  it('after the claim, an owner or editor of the book expires it; viewers, the sender and others do not', async () => {
    await claim();
    await lapse();
    for (const who of ['frank', 'zara', 'bob', 'alice', 'mallory'] as const) await assertFails(expire(db(who), true));
    await assertSucceeds(expire(db('erin'), true));
    expect(await stored()).toMatchObject({ status: 'declined', decidedBy: null, recipes: [], acceptedCount: 0, toFamilyId: FAM_B });
  });
  it('ATTACK: the expiry write is exact, happens once, and cannot be used before the claim by anyone else', async () => {
    await lapse();
    await assertFails(expire(db('erin'), false));
    await assertFails(expire(db('dana'), false, { decidedAt: Timestamp.now() }));
    await assertFails(expire(db('dana'), false, { recipes: recipesOf(1) }));
    await assertFails(expire(db('dana'), false, { status: 'accepted' }));
    await assertFails(expire(db('dana'), false, { acceptedCount: 0 }));
    await assertFails(expire(db('dana'), false, { decidedBy: USERS.erin.uid }));
    await assertFails(expire(db('dana'), false, { toFamilyId: FAM_B }));
    await assertSucceeds(expire(db('dana'), false));
    await assertFails(expire(db('dana'), false));
  });
  it('ATTACK: after the claim the expiry carries count 0 and nothing else', async () => {
    await claim();
    await lapse();
    await assertFails(expire(db('dana'), true, { acceptedCount: 3 }));
    await assertFails(expire(db('dana'), false)); // no count
    await assertFails(expire(db('dana'), true, { status: 'accepted' }));
    await assertFails(expire(db('dana'), true, { recipeCount: 0 }));
  });
  describe('deciding by hand before the expiry is unchanged', () => {
    const decide = (who: Who, status: string, acceptedCount: number) =>
      updateDoc(trRef(db(who)), { status, acceptedCount, decidedBy: USERS[who].uid, decidedAt: serverTimestamp(), recipes: [] });
    it('the addressee declines before claiming', async () => {
      await assertSucceeds(updateDoc(trRef(db('dana')), { status: 'declined', decidedBy: USERS.dana.uid, decidedAt: serverTimestamp(), recipes: [] }));
      expect(await stored()).toMatchObject({ status: 'declined', decidedBy: USERS.dana.uid });
    });
    it('after the claim the owner accepts', async () => {
      await claim();
      await assertSucceeds(decide('dana', 'accepted', 3));
    });
    it('after the claim an editor declines', async () => {
      await claim();
      await assertSucceeds(decide('erin', 'declined', 0));
      expect(await stored()).toMatchObject({ status: 'declined', decidedBy: USERS.erin.uid, acceptedCount: 0 });
    });
  });
});

describe('deleting', () => {
  it('the sender or a manager of the sending book deletes at any time; nobody else does', async () => {
    await send('bob');
    for (const who of ['carol', 'dana', 'erin', 'mallory'] as const) await assertFails(deleteDoc(trRef(db(who))));
    await assertSucceeds(deleteDoc(trRef(db('bob'))));
    expect(await stored()).toBeUndefined();
  });
  it('a manager of the sending book can delete a transfer sent by an editor', async () => {
    await send('bob');
    await assertSucceeds(deleteDoc(trRef(db('alice'))));
    expect(await stored()).toBeUndefined();
  });
  it('also after a decision (tidying up the outbox)', async () => {
    await send('bob');
    await updateDoc(trRef(db('dana')), { toFamilyId: FAM_B });
    await updateDoc(trRef(db('dana')), { status: 'accepted', acceptedCount: 3, decidedBy: USERS.dana.uid, decidedAt: serverTimestamp(), recipes: [] });
    await assertFails(deleteDoc(trRef(db('dana'))));
    await assertSucceeds(deleteDoc(trRef(db('bob'))));
  });
});

describe('blocked senders (users/{uid}/blockedSenders/{senderUid}): private to the user', () => {
  const blockRef = (d: Firestore, owner: Who = 'dana', sender: Who = 'bob') => doc(d, `users/${USERS[owner].uid}/blockedSenders/${USERS[sender].uid}`);
  it('the user blocks a sender, reads and lists the list, and unblocks', async () => {
    await assertSucceeds(setDoc(blockRef(db('dana')), { blockedAt: serverTimestamp(), label: 'בוב כהן · משפחת כהן' }));
    await assertSucceeds(getDoc(blockRef(db('dana'))));
    expect((await getDocs(collection(db('dana'), `users/${USERS.dana.uid}/blockedSenders`))).size).toBe(1);
    await assertSucceeds(deleteDoc(blockRef(db('dana'))));
  });
  it('an empty label is fine; a long label, a client time or extra fields are refused', async () => {
    await assertSucceeds(setDoc(blockRef(db('dana')), { blockedAt: serverTimestamp(), label: '' }));
    await env.clearFirestore();
    await assertFails(setDoc(blockRef(db('dana')), { blockedAt: serverTimestamp(), label: 'א'.repeat(81) }));
    await assertFails(setDoc(blockRef(db('dana')), { blockedAt: Timestamp.now(), label: 'בוב' }));
    await assertFails(setDoc(blockRef(db('dana')), { blockedAt: serverTimestamp(), label: 'בוב', note: 'x' }));
    await assertFails(setDoc(blockRef(db('dana')), { blockedAt: serverTimestamp() }));
    await assertFails(setDoc(blockRef(db('dana')), { blockedAt: serverTimestamp(), label: 7 }));
  });
  it('ATTACK: nobody else reads, lists, writes or deletes it (not even the blocked sender)', async () => {
    await admin((s) => setDoc(blockRef(s), { blockedAt: Timestamp.now(), label: 'בוב' }));
    await assertFails(getDoc(blockRef(db('bob'))));
    await assertFails(getDocs(collection(db('bob'), `users/${USERS.dana.uid}/blockedSenders`)));
    await assertFails(deleteDoc(blockRef(db('bob'))));
    await assertFails(setDoc(blockRef(db('erin'), 'dana', 'erin'), { blockedAt: serverTimestamp(), label: '' }));
    await assertFails(updateDoc(blockRef(db('dana')), { label: 'שונה' })); // no updates: delete and block again
  });
});
