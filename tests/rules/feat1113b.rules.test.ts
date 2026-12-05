import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, getDoc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, buildSearchText } from '../../src/model/recipe';

// Round 1113b: the weekly planner with every meal of the day (item 2). Realistic fixtures:
// generated ids, Hebrew labels, the old (v1) plan shape next to the new (v2) one.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const R1 = 'rC8mWq2Lp5Zx1Vb7Nk3T';
const R2 = 'rV3rSi0nMm7Lp5Zx1Vb7';
const MEAL = { breakfast: 'mB4kfQ2mZ9xLp3Rt8Wv1', lunch: 'mLnC7hNc4Ye2UbQ56x1a', dinner: 'mDnR9kX93pWv1RdSzz34', ten: 'mTeN0qJr8LsPz6Kj7Lh1' } as const;

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;
let created: Timestamp;

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    created = Timestamp.fromMillis(Date.now() - 86_400_000);
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    const member = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), member('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), member('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), member('carol', 'viewer'));
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-1113b', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

// ---------------------------------------------------------------------------------------------
describe('1113b item 2: the "meal" option list', () => {
  const listPath = `families/${FAM_A}/options/meal`;
  const item = (label: string, order: number, extra: Record<string, unknown> = {}) => ({ label, normLabel: label, order, systemKey: null, archived: false, schemaVersion: 1, ...extra });

  it('editors seed the list with system keys and add their own meals ("ארוחת עשר")', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), listPath), { seededAt: serverTimestamp(), schemaVersion: 1 }));
    await assertSucceeds(setDoc(doc(db('bob'), `${listPath}/items/${MEAL.ten}`), item('ארוחת עשר', 1500)));
    await assertFails(setDoc(doc(db('carol'), `${listPath}/items/mViewer00000000000001`), item('הפסקת ארבע', 4500)));
  });
  it('a meal can be hidden from the planner (a boolean), and shown again', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, `${listPath}/items/${MEAL.breakfast}`), item('ארוחת בוקר', 1000, { systemKey: 'breakfast' }));
    });
    const ref = (who: Who) => doc(db(who), `${listPath}/items/${MEAL.breakfast}`);
    await assertSucceeds(updateDoc(ref('bob'), { hidden: true }));
    await assertSucceeds(updateDoc(ref('bob'), { hidden: false }));
    await assertFails(updateDoc(ref('bob'), { hidden: 'כן' }));
    await assertFails(updateDoc(ref('carol'), { hidden: true }));
    await assertFails(updateDoc(ref('bob'), { systemKey: 'dinner' }));
  });
  it('other fields stay closed', async () => {
    await assertFails(setDoc(doc(db('bob'), `${listPath}/items/${MEAL.ten}`), item('ארוחת עשר', 1500, { color: 'red' })));
  });
});

// ---------------------------------------------------------------------------------------------
describe('1113b item 2: plans v2 — every meal of every day', () => {
  const planPath = (week = '2026-W46') => `families/${FAM_A}/plans/${week}`;
  const v2 = (who: Who, slots: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ slots, updatedBy: USERS[who].uid, updatedAt: serverTimestamp(), schemaVersion: 2, ...extra });
  const cell = (day: string, meal: string) => `${day}_${meal}`;

  it('day + meal-id keys, each a comma list of recipe ids', async () => {
    await assertSucceeds(
      setDoc(doc(db('bob'), planPath()), v2('bob', { [cell('sun', MEAL.breakfast)]: R1, [cell('fri', MEAL.dinner)]: `${R1},${R2}`, [cell('sat', MEAL.ten)]: R2, [cell('mon', MEAL.lunch)]: '' })),
    );
    await assertSucceeds(setDoc(doc(db('alice'), planPath('2026-W47')), v2('alice', {})));
  });
  it('viewers and strangers cannot write', async () => {
    await assertFails(setDoc(doc(db('carol'), planPath()), v2('carol', { [cell('sun', MEAL.dinner)]: R1 })));
    await assertFails(setDoc(doc(db('mallory'), planPath()), v2('mallory', { [cell('sun', MEAL.dinner)]: R1 })));
  });
  it('ATTACK: keys must be a known day and an id; values only ids, at most 8 per meal', async () => {
    const bad = [
      { [cell('fun', MEAL.dinner)]: R1 },
      { [`sun-${MEAL.dinner}`]: R1 },
      { 'sun_ארוחה': R1 },
      { [cell('sun', 'x'.repeat(41))]: R1 },
      { friDinner: R1 },
      { [cell('sun', MEAL.dinner)]: [R1] },
      { [cell('sun', MEAL.dinner)]: { id: R1 } },
      // (A bare number or boolean joins to "7"/"true" and passes the regex; harmless, since the app's
      // reader keeps only string values. Rules can't type-check every map value without a loop.)
      { [cell('sun', MEAL.dinner)]: `${R1}, ${R2}` },
      { [cell('sun', MEAL.dinner)]: 'https://evil.example/x' },
      { [cell('sun', MEAL.dinner)]: Array.from({ length: 9 }, (_, i) => `rNine${i}aaaaaaaaaaaaaa`).join(',') },
      // Review 1113b: a "|" inside one value hid extra cells from the per-meal cap (200 ids, ~900 KB).
      { [cell('sun', MEAL.dinner)]: Array(200).fill(R1).join('|') },
      { [cell('sun', MEAL.dinner)]: '|||||' },
      { [cell('sun', MEAL.dinner)]: `${R1}#${R2}` },
      // …and a "," inside one key parsed as two keys.
      { [`${cell('sun', MEAL.dinner)},${cell('mon', MEAL.lunch)}`]: R1 },
    ];
    const passed: string[] = [];
    for (const slots of bad) {
      try {
        await setDoc(doc(db('bob'), planPath()), v2('bob', slots));
        passed.push(JSON.stringify(slots));
      } catch {
        /* refused, as it should be */
      }
    }
    expect(passed).toEqual([]);
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), v2('bob', { [cell('sun', MEAL.dinner)]: Array.from({ length: 8 }, (_, i) => `rEight${i}aaaaaaaaaaaaa`).join(',') })));
  });
  it('a size cap: at most 84 meals in a week (7 days × 12 meals)', async () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [cell(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][i % 7] ?? 'sun', `mMeal${String(i).padStart(3, '0')}xxxxxxxxxxx`), R1]));
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), v2('bob', many(84))));
    await assertFails(setDoc(doc(db('bob'), planPath('2026-W48')), v2('bob', many(85))));
  });
  it('who and when are the writer and the server time', async () => {
    await assertFails(setDoc(doc(db('bob'), planPath()), v2('bob', {}, { updatedBy: USERS.alice.uid })));
    await assertFails(setDoc(doc(db('bob'), planPath()), v2('bob', {}, { updatedAt: created })));
    await assertFails(setDoc(doc(db('bob'), planPath()), v2('bob', {}, { schemaVersion: 3 })));
    await assertFails(setDoc(doc(db('bob'), planPath()), v2('bob', {}, { note: 'x' })));
  });
  it('a merge of one meal by a second editor keeps the others', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), v2('bob', { [cell('sun', MEAL.dinner)]: R1 })));
    await assertSucceeds(setDoc(doc(db('alice'), planPath()), v2('alice', { [cell('sat', MEAL.lunch)]: R2 }), { merge: true }));
    const stored = (await getDoc(doc(db('carol'), planPath()))).data() as { slots: Record<string, string> };
    expect(stored.slots).toEqual({ [cell('sun', MEAL.dinner)]: R1, [cell('sat', MEAL.lunch)]: R2 });
  });
  it('migration: an old v1 week is replaced whole by its v2 form; a v2 merge into it is refused (mixed shapes)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, planPath()), { slots: { sun: [R1], friDinner: [R2], satLunch: [R1] }, updatedBy: USERS.bob.uid, updatedAt: created, schemaVersion: 1 });
    });
    await assertFails(setDoc(doc(db('bob'), planPath()), v2('bob', { [cell('mon', MEAL.dinner)]: R2 }), { merge: true }));
    await assertSucceeds(
      setDoc(doc(db('bob'), planPath()), v2('bob', { [cell('sun', MEAL.dinner)]: R1, [cell('fri', MEAL.dinner)]: R2, [cell('sat', MEAL.lunch)]: R1, [cell('mon', MEAL.dinner)]: R2 })),
    );
  });
  it('the v1 shape is still accepted (clients that have not updated yet) [v1]', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), { slots: { sun: [R1], satLunch: [R2] }, updatedBy: USERS.bob.uid, updatedAt: serverTimestamp(), schemaVersion: 1 }));
  });
});

// ---------------------------------------------------------------------------------------------
// 1113b item 4: a recipe the advisor wrote, saved after review, carries source kind "ai-generated".
describe('1113b item 4: source kind "ai-generated"', () => {
  const content = {
    ...EMPTY_CONTENT,
    title: 'עוגת שוקולד בחושה בלי ביצים',
    servings: 12,
    kashrut: 'parve' as const,
    ingredientGroups: [{ id: 'gAb3dEf9hJk1', title: '', items: [{ id: 'iQ2wE4rT6yU8', qty: 2, unitId: null, name: 'קמח', note: '' }] }],
    steps: [{ id: 'sLk8Jh6Gf4D2', text: 'מערבבים ואופים 35 דקות ב-180 מעלות', timerSec: null, imageId: null }],
  };
  const aiSource = (who: Who, extra: Record<string, unknown> = {}) => ({
    kind: 'ai-generated',
    platform: null,
    url: null,
    urlHash: null,
    author: null,
    authorUrl: null,
    importedAt: serverTimestamp(),
    importedBy: USERS[who].uid,
    extractedFrom: ['text', 'image'],
    originalText: '',
    ...extra,
  });
  const recipe = (who: Who, source: Record<string, unknown>) => ({
    ...content,
    source,
    searchText: buildSearchText(content),
    createdBy: USERS[who].uid,
    createdAt: serverTimestamp(),
    updatedBy: USERS[who].uid,
    updatedAt: serverTimestamp(),
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
  });
  const path = (id: string) => `families/${FAM_A}/recipes/${id}`;

  it('an editor saves an approved generated recipe, attributed to them, now', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), path('rGenE2E00000000000001')), recipe('bob', aiSource('bob'))));
  });
  it('ATTACK: a generated recipe carries no link, author or platform, and is the saver\'s own', async () => {
    await assertFails(setDoc(doc(db('bob'), path('rGenE2E00000000000002')), recipe('bob', aiSource('bob', { url: 'https://evil.example/x' }))));
    await assertFails(setDoc(doc(db('bob'), path('rGenE2E00000000000003')), recipe('bob', aiSource('bob', { platform: 'instagram' }))));
    await assertFails(setDoc(doc(db('bob'), path('rGenE2E00000000000004')), recipe('bob', aiSource('bob', { author: 'שף מפורסם' }))));
    await assertFails(setDoc(doc(db('bob'), path('rGenE2E00000000000005')), recipe('bob', aiSource('alice'))));
    await assertFails(setDoc(doc(db('carol'), path('rGenE2E00000000000006')), recipe('carol', aiSource('carol'))));
  });
  it('an unknown kind is still refused', async () => {
    await assertFails(setDoc(doc(db('bob'), path('rGenE2E00000000000007')), recipe('bob', aiSource('bob', { kind: 'ai' }))));
  });
});
