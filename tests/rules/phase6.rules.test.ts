import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIST_IDS, seedItems } from '../../src/model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, buildSearchText, newId, type RecipeContent } from '../../src/model/recipe';

// Phase 6: recipe versions (parentRecipeId), the aisle option list and shopping lists.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D';
const R_CAKE = 'rC8mWq2Lp5Zx1Vb7Nk3T';
const R_B = 'rB6bFm3Kj7Lh1Gf5Ds9A';
const LIST = 'lWeek7Kq2LmZ0aTqXy12';
const ITEM = 'iFlour3Wv1NfA7kQ2x9L';
const AISLE = 'aDry8pWv1RdSzz34QwEr';
const UNIT = 'uCup5hNc4Ye2UbQ56xYz';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // owner of B
  erin: { uid: 'uErin1sT5mK9eBv1', email: 'erin@example.com' }, // allowlisted creator, no family
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;

let env: RulesTestEnvironment;
const db = (who: Who) => env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;

const cake: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'עוגת גבינה של סבתא',
  servings: 8,
  kashrut: 'dairy',
  ingredientGroups: [{ id: 'gAb3dEf9hJk1', title: '', items: [{ id: 'iQ2wE4rT6yU8', qty: 500, unitId: null, name: 'גבינה לבנה', note: '' }] }],
  steps: [{ id: 'sLk8Jh6Gf4D2', text: 'מערבבים ואופים 40 דקות', timerSec: null, imageId: null }],
};
function recipeDoc(who: Who, content: Partial<RecipeContent> = {}, extra: Record<string, unknown> = {}) {
  const c = { ...cake, ...content };
  return {
    ...c,
    source: MANUAL_SOURCE,
    searchText: buildSearchText(c),
    createdBy: USERS[who].uid,
    createdAt: serverTimestamp(),
    updatedBy: USERS[who].uid,
    updatedAt: serverTimestamp(),
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  };
}

let created: Timestamp;
const itemDoc = (who: Who, extra: Record<string, unknown> = {}) => ({
  name: 'קמח',
  qty: 3,
  unitId: UNIT,
  aisleId: AISLE,
  checked: false,
  fromRecipeIds: [R_CAKE],
  addedBy: USERS[who].uid,
  addedAt: serverTimestamp(),
  schemaVersion: 1,
  ...extra,
});

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    created = Timestamp.fromMillis(Date.now() - 86_400_000);
    await setDoc(doc(s, 'config/app'), { creators: ['alice@example.com', 'erin@example.com'] });
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    const member = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), member('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), member('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), member('carol', 'viewer'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), member('dana', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_CAKE}`), { ...recipeDoc('alice'), createdAt: created, updatedAt: created, version: 3 });
    await setDoc(doc(s, `families/${FAM_B}/recipes/${R_B}`), { ...recipeDoc('dana'), createdAt: created, updatedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/shoppingLists/${LIST}`), { name: 'קניות לשבת', createdBy: USERS.bob.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_A}/shoppingLists/${LIST}/items/${ITEM}`), { ...itemDoc('bob'), addedAt: created });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-p6', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const rPath = (f: string, id: string) => `families/${f}/recipes/${id}`;
const listPath = (f = FAM_A, id = LIST) => `families/${f}/shoppingLists/${id}`;
const itemPath = (id = ITEM, f = FAM_A, l = LIST) => `families/${f}/shoppingLists/${l}/items/${id}`;

// ---------------------------------------------------------------------------------------------
describe('recipe versions: parentRecipeId (Phase 6, "save as a new version")', () => {
  const put = (who: Who, extra: Record<string, unknown>) => setDoc(doc(db(who), rPath(FAM_A, `rVer${newId(16)}`)), recipeDoc(who, { title: 'עוגת גבינה (גרסה טבעונית)' }, extra));
  it('an editor creates a version that points at an existing recipe of the same family', async () => {
    await assertSucceeds(put('bob', { parentRecipeId: R_CAKE }));
    await assertSucceeds(put('alice', { parentRecipeId: R_CAKE }));
  });
  it('a viewer cannot save a version', async () => {
    await assertFails(put('carol', { parentRecipeId: R_CAKE }));
  });
  it('the parent must exist in this family, and be an id', async () => {
    await assertFails(put('bob', { parentRecipeId: 'rDoesNotExist0000000' }));
    await assertFails(put('bob', { parentRecipeId: R_B })); // another family's recipe
    await assertFails(put('bob', { parentRecipeId: '../../recipes/x' }));
    await assertFails(put('bob', { parentRecipeId: null }));
    await assertFails(put('bob', { parentRecipeId: 7 }));
  });
  it('the link never changes on later edits, and the original is untouched', async () => {
    const id = `rVer${newId(16)}`;
    const ref = (who: Who) => doc(db(who), rPath(FAM_A, id));
    await assertSucceeds(setDoc(ref('bob'), recipeDoc('bob', {}, { parentRecipeId: R_CAKE })));
    const stored = (await getDoc(ref('bob'))).data() as { createdAt: Timestamp };
    const edit = (extra: Record<string, unknown>) => recipeDoc('alice', { title: 'שונה' }, { createdBy: USERS.bob.uid, createdAt: stored.createdAt, version: 2, ...extra });
    await assertFails(setDoc(ref('alice'), edit({})));
    await assertFails(setDoc(ref('alice'), edit({ parentRecipeId: 'rOther00000000000000' })));
    await assertSucceeds(setDoc(ref('alice'), edit({ parentRecipeId: R_CAKE })));
    // A recipe without a parent cannot gain one later.
    const orig = doc(db('bob'), rPath(FAM_A, R_CAKE));
    await assertFails(setDoc(orig, recipeDoc('bob', {}, { createdBy: USERS.alice.uid, createdAt: created, version: 4, parentRecipeId: id })));
    expect(((await getDoc(orig)).data() as { version: number }).version).toBe(3);
  });
});

describe('recipe versions stay within the rules evaluation budget', () => {
  it('a page-editor save of a recipe with a cover, scans, step photos and a new layout is accepted', async () => {
    const id = 'rPhotos0000000000001';
    const img = (name: string) => `families/${FAM_A}/${name}`;
    const content: Partial<RecipeContent> = {
      story: 'סבתא שושנה הייתה אופה את העוגה הזאת לשבועות, ואת המתכון כתבה על גב מעטפה מ-1974.',
      fromPerson: 'סבתא שושנה',
      ingredientGroups: [
        { id: 'gBase0000001', title: 'לבסיס', items: [{ id: 'iBase0000001', qty: 200, unitId: null, name: 'ביסקוויטים', note: '' }, { id: 'iBase0000002', qty: 100, unitId: null, name: 'חמאה', note: 'מומסת' }] },
        { id: 'gFill0000001', title: 'למילוי', items: [{ id: 'iFill0000001', qty: 750, unitId: null, name: 'גבינה לבנה 5%', note: '' }] },
      ],
      steps: [
        { id: 'sStep0000001', text: 'מועכים את הביסקוויטים.', timerSec: null, imageId: img('e2e_tall_step') },
        { id: 'sStep0000002', text: 'מערבבים.', timerSec: null, imageId: null },
        { id: 'sStep0000003', text: 'אופים 60 דקות.', timerSec: 3600, imageId: null },
      ],
      coverImageId: img('e2e_wide_cover'),
      originalScanIds: [img('e2e_scan_1')],
      makeAhead: true,
      servedCold: true,
    };
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, rPath(FAM_A, id)), { ...recipeDoc('alice', content), createdAt: created, updatedAt: created });
    });
    const layout = JSON.parse(JSON.stringify((await import('../../src/model/layout')).defaultLayout('classic'))) as Record<string, unknown>;
    const edit = recipeDoc('bob', content, { createdBy: USERS.alice.uid, createdAt: created, version: 2, layout });
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, id)), edit));
  });
});

// ---------------------------------------------------------------------------------------------
describe('the aisle option list (Phase 6)', () => {
  it('family creation seeds all seven lists, aisles included, in one batch', async () => {
    expect(LIST_IDS).toContain('aisle');
    const d = db('erin');
    const fid = 'fNewSeed6aaaaaaaaaaa';
    const b = writeBatch(d);
    b.set(doc(d, `families/${fid}`), { name: 'משפחת לוי', ownerUid: USERS.erin.uid, createdAt: serverTimestamp(), schemaVersion: 1, kitniyotOnPassover: false });
    b.set(doc(d, `families/${fid}/members/${USERS.erin.uid}`), { uid: USERS.erin.uid, email: USERS.erin.email, displayName: 'ארין', role: 'owner', joinedAt: serverTimestamp() });
    for (const list of LIST_IDS) {
      b.set(doc(d, `families/${fid}/options/${list}`), { seededAt: serverTimestamp(), schemaVersion: 1 });
      for (const s of seedItems(list)) b.set(doc(collection(d, `families/${fid}/options/${list}/items`)), s);
    }
    await assertSucceeds(b.commit());
  });
  it('an existing family gets the missing aisle list from an editor (with system keys), not from a viewer', async () => {
    const seedAisles = (who: Who) => {
      const d = db(who);
      const b = writeBatch(d);
      b.set(doc(d, `families/${FAM_A}/options/aisle`), { seededAt: serverTimestamp(), schemaVersion: 1 });
      for (const s of seedItems('aisle')) b.set(doc(collection(d, `families/${FAM_A}/options/aisle/items`)), s);
      return b.commit();
    };
    await assertFails(seedAisles('carol'));
    await assertSucceeds(seedAisles('bob'));
    // Once seeded, nobody adds another system key.
    await assertFails(setDoc(doc(db('bob'), `families/${FAM_A}/options/aisle/items/aX${newId(12)}`), { ...seedItems('aisle')[0], systemKey: 'produce' }));
  });
});

// ---------------------------------------------------------------------------------------------
describe('shopping lists: who may read and write', () => {
  it('members read lists and items; strangers and other families do not', async () => {
    for (const who of ['alice', 'bob', 'carol'] as const) {
      await assertSucceeds(getDoc(doc(db(who), listPath())));
      await assertSucceeds(getDocs(collection(db(who), `${listPath()}/items`)));
    }
    await assertFails(getDoc(doc(db('mallory'), listPath())));
    await assertFails(getDocs(collection(db('dana'), `${listPath()}/items`)));
  });
  it('editors and owners create, rename and delete lists; viewers cannot', async () => {
    const make = (who: Who, id: string, extra: Record<string, unknown> = {}) =>
      setDoc(doc(db(who), listPath(FAM_A, id)), { name: 'קניות לחג', createdBy: USERS[who].uid, createdAt: serverTimestamp(), schemaVersion: 1, ...extra });
    await assertSucceeds(make('bob', 'lNew1aaaaaaaaaaaaaaa'));
    await assertSucceeds(make('alice', 'lNew2aaaaaaaaaaaaaaa'));
    await assertFails(make('carol', 'lNew3aaaaaaaaaaaaaaa'));
    await assertFails(make('mallory', 'lNew4aaaaaaaaaaaaaaa'));
    await assertSucceeds(updateDoc(doc(db('alice'), listPath()), { name: 'קניות לשבת הבאה' }));
    await assertFails(updateDoc(doc(db('carol'), listPath()), { name: 'שלי' }));
    await assertFails(deleteDoc(doc(db('carol'), listPath())));
    await assertSucceeds(deleteDoc(doc(db('bob'), listPath())));
  });
  it('list fields: name 1–60, createdBy is me, createdAt now, schemaVersion 1, nothing else', async () => {
    const make = (extra: Record<string, unknown>) =>
      setDoc(doc(db('bob'), listPath(FAM_A, `l${newId(16)}`)), { name: 'קניות', createdBy: USERS.bob.uid, createdAt: serverTimestamp(), schemaVersion: 1, ...extra });
    await assertFails(make({ name: '' }));
    await assertFails(make({ name: '   ' }));
    await assertFails(make({ name: 'א'.repeat(61) }));
    await assertSucceeds(make({ name: 'א'.repeat(60) }));
    await assertFails(make({ createdBy: USERS.alice.uid }));
    await assertFails(make({ createdAt: Timestamp.fromMillis(0) }));
    await assertFails(make({ schemaVersion: 2 }));
    await assertFails(make({ owner: 'x' }));
    await assertFails(updateDoc(doc(db('bob'), listPath()), { createdBy: USERS.alice.uid, name: 'x' }));
    await assertFails(updateDoc(doc(db('bob'), listPath()), { name: '' }));
  });
});

describe('shopping list items', () => {
  const add = (who: Who, extra: Record<string, unknown> = {}, id = `i${newId(16)}`) => setDoc(doc(db(who), itemPath(id)), itemDoc(who, extra));
  it('editors add items; viewers and strangers cannot', async () => {
    await assertSucceeds(add('bob'));
    await assertSucceeds(add('alice', { name: 'נייר אפייה', qty: null, unitId: null, aisleId: null, fromRecipeIds: [] }));
    await assertFails(add('carol'));
    await assertFails(add('mallory'));
  });
  it('item fields are validated with sizes', async () => {
    await assertFails(add('bob', { name: '' }));
    await assertFails(add('bob', { name: 'א'.repeat(121) }));
    await assertSucceeds(add('bob', { name: 'א'.repeat(120) }));
    await assertFails(add('bob', { qty: -1 }));
    await assertFails(add('bob', { qty: 100_001 }));
    await assertFails(add('bob', { qty: '3' }));
    await assertSucceeds(add('bob', { qty: 1.5 }));
    await assertFails(add('bob', { unitId: '../x' }));
    await assertFails(add('bob', { aisleId: 5 }));
    await assertFails(add('bob', { checked: 'yes' }));
    await assertFails(add('bob', { fromRecipeIds: Array(21).fill(R_CAKE) }));
    await assertFails(add('bob', { fromRecipeIds: 'rC8mWq2Lp5Zx1Vb7Nk3T' }));
    await assertFails(add('bob', { addedBy: USERS.alice.uid }));
    await assertFails(add('bob', { addedAt: Timestamp.fromMillis(0) }));
    await assertFails(add('bob', { schemaVersion: 2 }));
    await assertFails(add('bob', { price: 12 }));
  });
  it('an item needs its list (no orphans), except when the list is created in the same batch', async () => {
    await assertFails(setDoc(doc(db('bob'), itemPath(`i${newId(16)}`, FAM_A, 'lMissing000000000000')), itemDoc('bob')));
    const d = db('bob');
    const b = writeBatch(d);
    b.set(doc(d, listPath(FAM_A, 'lBatch00000000000000')), { name: 'מהמתכון', createdBy: USERS.bob.uid, createdAt: serverTimestamp(), schemaVersion: 1 });
    b.set(doc(d, itemPath('iBatch00000000000000', FAM_A, 'lBatch00000000000000')), itemDoc('bob'));
    await assertSucceeds(b.commit());
  });
  it('editors change items (merge quantities, rename, move aisle) but not who added them', async () => {
    const ref = doc(db('alice'), itemPath());
    await assertSucceeds(updateDoc(ref, { qty: 5, fromRecipeIds: [R_CAKE, 'rOther00000000000000'], aisleId: null, name: 'קמח לבן' }));
    await assertFails(updateDoc(ref, { addedBy: USERS.alice.uid }));
    await assertFails(updateDoc(ref, { addedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { qty: 'הרבה' }));
    await assertSucceeds(deleteDoc(doc(db('bob'), itemPath())));
  });
  it('viewers may toggle "already have it" (checked) and nothing else', async () => {
    const ref = doc(db('carol'), itemPath());
    await assertSucceeds(updateDoc(ref, { checked: true }));
    await assertSucceeds(updateDoc(ref, { checked: false }));
    await assertFails(updateDoc(ref, { checked: 'yes' }));
    await assertFails(updateDoc(ref, { checked: true, qty: 99 }));
    await assertFails(updateDoc(ref, { name: 'שוקולד' }));
    await assertFails(deleteDoc(ref));
    await assertFails(updateDoc(doc(db('mallory'), itemPath()), { checked: true }));
  });
});
