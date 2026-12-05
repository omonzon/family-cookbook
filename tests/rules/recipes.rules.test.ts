import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIST_IDS, seedItems } from '../../src/model/options';
import { defaultLayout } from '../../src/model/layout';
import { EMPTY_CONTENT, MANUAL_SOURCE, buildSearchText, newId, type RecipeContent } from '../../src/model/recipe';

// Phase 2: recipes (full model, version, soft delete) and family option lists.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D';
const R_CAKE = 'rC8mWq2Lp5Zx1Vb7Nk3T';
const R_STUB = 'rS3tUb9Qw1Ez5Rx7Yc2V';
const R_TRASH_NEW = 'rT1nEw4Qa8Zs2Wx6Ed0C';
const R_TRASH_OLD = 'rT2oLd5Rf9Tg3Yh7Uj1M';
const R_B = 'rB6bFm3Kj7Lh1Gf5Ds9A';
const O_SOUP = 'oS0uP4mN8bV2cX6zL1kJ';
const O_VEGAN = 'oV3gAn7Hy1Tr5Ew9Qa2S';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A, viewer in B
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // owner of B
  erin: { uid: 'uErin1sT5mK9eBv1', email: 'erin@example.com' }, // allowlisted creator, no family
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;
const DAY = 86_400_000;

let env: RulesTestEnvironment;
const db = (who: Who) =>
  env.authenticatedContext(USERS[who].uid, { email: USERS[who].email, email_verified: true }).firestore() as unknown as Firestore;

const cake: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה',
  story: 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים.',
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
  steps: [{ id: 'sLk8Jh6Gf4D2', text: 'מערבבים ולשים 10 דקות', timerSec: 600, imageId: `families/${FAM_A}/step_Qw8Er7Ty` }],
  dietIds: [],
  occasionIds: ['oShbEv1Qw2Er'],
  courseIds: ['oCake3Ty4Ui5'],
  shabbatKeepWarm: false,
  makeAhead: true,
  servedCold: false,
  passover: 'no',
};

/** A full recipe document as the client writes it on create. */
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

/** The full document for an edit of an existing recipe (setDoc replaces it). */
function editDoc(who: Who, base: { createdBy: string; createdAt: Timestamp; version: number }, content: Partial<RecipeContent> = {}, extra: Record<string, unknown> = {}) {
  return recipeDoc(who, content, { createdBy: base.createdBy, createdAt: base.createdAt, version: base.version + 1, ...extra });
}

const items = (n: number) => Array.from({ length: n }, () => ({ id: newId(), qty: 1, unitId: null, name: 'מלח', note: '' }));
const group = (n: number) => ({ id: newId(), title: '', items: items(n) });
const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ id: newId(), text: `שלב ${i + 1}`, timerSec: null, imageId: null }));

let created: Timestamp;

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    created = Timestamp.fromMillis(Date.now() - 5 * DAY);
    await setDoc(doc(s, 'config/app'), { creators: ['alice@example.com', 'erin@example.com'] });
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    const member = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: who, role, joinedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), member('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), member('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), member('carol', 'viewer'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), member('dana', 'owner'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.bob.uid}`), member('bob', 'viewer'));

    const saved = (who: Who, extra: Record<string, unknown> = {}) => ({
      ...recipeDoc(who),
      createdAt: created,
      updatedAt: created,
      ...extra,
    });
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_CAKE}`), saved('alice', { version: 3 }));
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_STUB}`), {
      title: 'מרק עוף', createdBy: USERS.alice.uid, createdAt: created, updatedBy: USERS.alice.uid, updatedAt: created, schemaVersion: 1,
    });
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_TRASH_NEW}`), saved('bob', { version: 2, deletedAt: Timestamp.fromMillis(Date.now() - 2 * DAY), deletedBy: USERS.bob.uid }));
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_TRASH_OLD}`), saved('bob', { version: 2, deletedAt: Timestamp.fromMillis(Date.now() - 31 * DAY), deletedBy: USERS.bob.uid }));
    await setDoc(doc(s, `families/${FAM_B}/recipes/${R_B}`), saved('dana'));

    await setDoc(doc(s, `families/${FAM_A}/options/course`), { seededAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_A}/options/diet`), { seededAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_A}/options/course/items/${O_SOUP}`), {
      label: 'מרקים', normLabel: 'מרק', order: 3000, systemKey: null, archived: false, schemaVersion: 1,
    });
    await setDoc(doc(s, `families/${FAM_A}/options/diet/items/${O_VEGAN}`), {
      label: 'טבעוני', normLabel: 'טבעוני', order: 1000, systemKey: 'vegan', archived: false, schemaVersion: 1,
    });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-my-family-cooks-rules-p2',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const rPath = (f: string, id: string) => `families/${f}/recipes/${id}`;
const cakeBase = () => ({ createdBy: USERS.alice.uid, createdAt: created, version: 3 });

// ---------------------------------------------------------------------------------------------
describe('recipes: who can write', () => {
  it('owners and editors create recipes; viewers and strangers cannot', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), rPath(FAM_A, 'rNew1aaaaaaaaaaaaaaa')), recipeDoc('alice')));
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, 'rNew2aaaaaaaaaaaaaaa')), recipeDoc('bob')));
    await assertFails(setDoc(doc(db('carol'), rPath(FAM_A, 'rNew3aaaaaaaaaaaaaaa')), recipeDoc('carol')));
    await assertFails(setDoc(doc(db('mallory'), rPath(FAM_A, 'rNew4aaaaaaaaaaaaaaa')), recipeDoc('mallory')));
  });
  it('an editor in A who is a viewer in B cannot write in B (cross-family)', async () => {
    await assertFails(setDoc(doc(db('bob'), rPath(FAM_B, 'rNew5aaaaaaaaaaaaaaa')), recipeDoc('bob')));
    await assertFails(setDoc(doc(db('bob'), rPath(FAM_B, R_B)), editDoc('bob', { createdBy: USERS.dana.uid, createdAt: created, version: 1 })));
    await assertFails(getDoc(doc(db('alice'), rPath(FAM_B, R_B))));
  });
  it('members read recipes, including the trash; viewers cannot edit', async () => {
    await assertSucceeds(getDoc(doc(db('carol'), rPath(FAM_A, R_CAKE))));
    await assertSucceeds(getDocs(collection(db('carol'), `families/${FAM_A}/recipes`)));
    await assertFails(setDoc(doc(db('carol'), rPath(FAM_A, R_CAKE)), editDoc('carol', cakeBase(), { title: 'חדש' })));
    await assertFails(updateDoc(doc(db('carol'), rPath(FAM_A, R_CAKE)), { dietIds: [O_VEGAN] }));
  });
});

describe('recipes: field allowlist and types', () => {
  const put = (data: Record<string, unknown>) => setDoc(doc(db('alice'), rPath(FAM_A, `rTyp${newId(16)}`)), data);
  it('rejects unknown fields and missing fields', async () => {
    await assertFails(put(recipeDoc('alice', {}, { html: '<b>x</b>' })));
    await assertFails(put(recipeDoc('alice', {}, { isPublic: true })));
    const noStory: Record<string, unknown> = { ...recipeDoc('alice') };
    delete noStory.story;
    await assertFails(put(noStory));
  });
  it('rejects wrong types', async () => {
    await assertFails(put(recipeDoc('alice', {}, { servings: '4' })));
    await assertFails(put(recipeDoc('alice', {}, { servings: 4.5 })));
    await assertFails(put(recipeDoc('alice', {}, { prepMin: -1 })));
    await assertFails(put(recipeDoc('alice', {}, { kashrut: 'halal' })));
    await assertFails(put(recipeDoc('alice', {}, { passover: 'maybe' })));
    await assertFails(put(recipeDoc('alice', {}, { dietIds: 'vegan' })));
    await assertFails(put(recipeDoc('alice', {}, { shabbatKeepWarm: 'yes' })));
    await assertFails(put(recipeDoc('alice', {}, { ingredientGroups: { a: 1 } })));
    await assertFails(put(recipeDoc('alice', {}, { coverImageId: 42 })));
    await assertFails(put(recipeDoc('alice', {}, { source: { ...MANUAL_SOURCE, kind: 'evil' } })));
    await assertFails(put(recipeDoc('alice', {}, { source: { ...MANUAL_SOURCE, script: 'x' } })));
    await assertSucceeds(put(recipeDoc('alice', { servings: null, prepMin: null, cookMin: null, kashrut: null, passover: null })));
  });
  it('accepts a nutrition map with every field including the stale flag (8 keys), and rejects a 9th (N1)', async () => {
    const nutrition = {
      calories: 1450,
      proteinG: 31,
      carbsG: 330,
      fatG: 4.2,
      fiberG: 9,
      ingredientsFingerprint: 'קמח לבן:uG:300|סוכר:uG:100',
      source: 'ai',
      stale: true,
    };
    await assertSucceeds(put(recipeDoc('alice', { nutrition } as Partial<RecipeContent>)));
    await assertSucceeds(put(recipeDoc('alice', { nutrition: { ...nutrition, stale: false } } as Partial<RecipeContent>)));
    await assertFails(put(recipeDoc('alice', { nutrition: { ...nutrition, extra: 1 } } as Partial<RecipeContent>)));
  });
  it('requires authorship, server timestamps, version 1 and schemaVersion 2 on create', async () => {
    await assertFails(put(recipeDoc('alice', {}, { createdBy: USERS.bob.uid })));
    await assertFails(put(recipeDoc('alice', {}, { updatedBy: USERS.bob.uid })));
    await assertFails(put(recipeDoc('alice', {}, { createdAt: Timestamp.fromMillis(0) })));
    await assertFails(put(recipeDoc('alice', {}, { version: 2 })));
    await assertFails(put(recipeDoc('alice', {}, { schemaVersion: 1 })));
    await assertFails(put(recipeDoc('alice', {}, { deletedAt: serverTimestamp(), deletedBy: USERS.alice.uid })));
  });
});

describe('recipes: lengths', () => {
  // A fresh id per write, so every success is a create (a second write would be an update).
  const put = (c: Partial<RecipeContent>, extra: Record<string, unknown> = {}) =>
    setDoc(doc(db('bob'), rPath(FAM_A, `rLen${newId(16)}`)), recipeDoc('bob', c, extra));
  it('title is 1–200 characters and not blank', async () => {
    await assertSucceeds(put({ title: 'א'.repeat(200) }));
    await assertFails(put({ title: 'א'.repeat(201) }));
    await assertFails(put({ title: '' }));
    await assertFails(put({ title: '   ' }));
  });
  it('story ≤5000, fromPerson ≤80', async () => {
    await assertFails(put({ story: 'א'.repeat(5001) }));
    await assertFails(put({ fromPerson: 'א'.repeat(81) }));
    await assertSucceeds(put({ story: '', fromPerson: '' }));
  });
  it('at most 100 ingredients across at most 10 groups', async () => {
    await assertSucceeds(put({ ingredientGroups: [group(50), group(50)] }));
    await assertFails(put({ ingredientGroups: [group(50), group(51)] }));
    await assertFails(put({ ingredientGroups: [group(101)] }));
    await assertSucceeds(put({ ingredientGroups: Array.from({ length: 10 }, () => group(10)) }));
    await assertFails(put({ ingredientGroups: Array.from({ length: 11 }, () => group(1)) }));
  });
  it('at most 60 steps and 20 tags per axis', async () => {
    await assertSucceeds(put({ steps: steps(60) }));
    await assertFails(put({ steps: steps(61) }));
    const ids = (n: number) => Array.from({ length: n }, () => newId());
    await assertSucceeds(put({ courseIds: ids(20) }));
    await assertFails(put({ courseIds: ids(21) }));
    await assertFails(put({ occasionIds: ids(21) }));
  });
  it('searchText is capped', async () => {
    await assertFails(put({}, { searchText: 'א'.repeat(30_001) }));
  });
});

describe('recipes: images (Phase 3, Cloudinary public_ids)', () => {
  const put = (c: Partial<RecipeContent>, extra: Record<string, unknown> = {}) =>
    setDoc(doc(db('bob'), rPath(FAM_A, `rImg${newId(16)}`)), recipeDoc('bob', c, extra));
  const mine = (name: string) => `families/${FAM_A}/${name}`;
  it('a cover in the family folder is accepted, also in a subfolder', async () => {
    await assertSucceeds(put({ coverImageId: mine('cover_x9Kq2LmZ') }));
    await assertSucceeds(put({ coverImageId: mine('2026/cover-Ab_9') }));
    await assertSucceeds(put({ coverImageId: null }));
  });
  it('a cover in another family’s folder, outside families/, a URL or traversal is rejected', async () => {
    await assertFails(put({ coverImageId: `families/${FAM_B}/cover_x9Kq2LmZ` }));
    await assertFails(put({ coverImageId: 'samples/dog' }));
    await assertFails(put({ coverImageId: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' }));
    await assertFails(put({ coverImageId: `families/${FAM_A}/../${FAM_B}/x` }));
    await assertFails(put({ coverImageId: `families/${FAM_A}/` }));
    await assertFails(put({ coverImageId: `families/${FAM_A}/${'a'.repeat(300)}` }));
    await assertFails(put({}, { coverImageId: 42 }));
  });
  it('originalScanIds is a list of at most 20', async () => {
    await assertSucceeds(put({ originalScanIds: [mine('scan_1'), mine('scan_2')] }));
    await assertSucceeds(put({ originalScanIds: Array.from({ length: 20 }, (_, i) => mine(`scan_${i}`)) }));
    await assertFails(put({ originalScanIds: Array.from({ length: 21 }, (_, i) => mine(`scan_${i}`)) }));
    await assertFails(put({}, { originalScanIds: mine('scan_1') }));
  });
  it('originalScanIds is required (full documents only)', async () => {
    const noScans: Record<string, unknown> = { ...recipeDoc('bob') };
    delete noScans.originalScanIds;
    await assertFails(setDoc(doc(db('bob'), rPath(FAM_A, `rImg${newId(16)}`)), noScans));
  });
  it('a viewer cannot set a cover', async () => {
    await assertFails(setDoc(doc(db('carol'), rPath(FAM_A, R_CAKE)), editDoc('carol', cakeBase(), { coverImageId: mine('cover_x9Kq2LmZ') })));
  });
});

describe('recipes: page layout (Phase 4b)', () => {
  const ref = () => doc(db('bob'), rPath(FAM_A, R_CAKE));
  const withLayout = (who: Who, layout: unknown) => editDoc(who, cakeBase(), {}, { layout });
  /** A brand-new recipe per check, so one accepted write never changes what the next one tests. */
  const put = (layout: unknown) => setDoc(doc(db('bob'), rPath(FAM_A, `rLay${newId(16)}`)), recipeDoc('bob', {}, { layout }));
  const base = () => JSON.parse(JSON.stringify(defaultLayout('magazine'))) as Record<string, unknown> & { blocks: unknown[]; theme: Record<string, unknown> };
  const decor = { decorationId: 'lemon', target: { kind: 'heading', id: 'story' }, anchor: 'top-end', size: 's', rotate: 0 };
  const image = { imageId: `families/${FAM_A}/cover_x9Kq2LmZ`, placement: 'hero', aspect: '3:2', focal: { x: 0.5, y: 0.5 } };

  it('a recipe without a layout stays valid (no migration), and editors add one', async () => {
    await assertSucceeds(setDoc(ref(), editDoc('bob', cakeBase())));
    await assertSucceeds(setDoc(ref(), editDoc('bob', { ...cakeBase(), version: 4 }, {}, { layout: base() })));
  });
  it('a viewer cannot change the layout', async () => {
    await assertFails(setDoc(doc(db('carol'), rPath(FAM_A, R_CAKE)), withLayout('carol', base())));
  });
  it('a new recipe may be created with a layout', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), rPath(FAM_A, 'rLay1aaaaaaaaaaaaaaa')), recipeDoc('alice', {}, { layout: base() })));
  });
  it('the layout is a map with exactly its six keys; null is not a layout', async () => {
    await assertSucceeds(put(base()));
    await assertFails(put(null));
    await assertFails(put('magazine'));
    await assertFails(put({ ...base(), css: 'body{display:none}' }));
    const noTheme: Record<string, unknown> = base();
    delete noTheme.theme;
    await assertFails(put(noTheme));
  });
  it('size limits: ≤20 blocks, ≤40 images, ≤12 decorations', async () => {
    const l = base();
    const blocks = Array.from({ length: 20 }, (_, i) => ({ ...(l.blocks[0] as object), id: `b${i}` }));
    await assertSucceeds(put({ ...l, blocks }));
    await assertFails(put({ ...l, blocks: [...blocks, { ...(l.blocks[0] as object), id: 'b20' }] }));
    await assertSucceeds(put({ ...l, images: Array(40).fill(image), decor: Array(12).fill(decor) }));
    await assertFails(put({ ...l, images: Array(41).fill(image) }));
    await assertFails(put({ ...l, decor: Array(13).fill(decor) }));
    await assertFails(put({ ...l, blocks: 'all' }));
  });
  it('theme: exactly five short ids; templateId is a short string; schemaVersion 1', async () => {
    const l = base();
    await assertFails(put({ ...l, theme: { ...l.theme, fontFamily: 'Comic Sans' } }));
    await assertFails(put({ ...l, theme: { ...l.theme, accentPaletteId: 'x'.repeat(41) } }));
    await assertFails(put({ ...l, theme: { ...l.theme, accentPaletteId: 7 } }));
    // A retired template id is still a valid string: the app falls back to the default (no rules deploy).
    await assertSucceeds(put({ ...l, templateId: 'retired-2025' }));
    await assertFails(put({ ...l, templateId: 'x'.repeat(41) }));
    await assertFails(put({ ...l, templateId: 3 }));
    await assertFails(put({ ...l, schemaVersion: 2 }));
  });
});

describe('recipes: version (conflicting edits)', () => {
  const ref = () => doc(db('bob'), rPath(FAM_A, R_CAKE));
  it('an edit must increment version by exactly one', async () => {
    await assertSucceeds(setDoc(ref(), editDoc('bob', cakeBase(), { title: 'עוגת שמרים מתוקנת' })));
  });
  it('a stale edit (same version) is rejected, so a second editor cannot overwrite silently', async () => {
    await assertFails(setDoc(ref(), editDoc('bob', { ...cakeBase(), version: 2 }, { title: 'ישן' })));
    await assertFails(setDoc(ref(), editDoc('bob', { ...cakeBase(), version: 4 }, { title: 'קפיצה' })));
    await assertFails(updateDoc(ref(), { title: 'בלי גרסה', updatedBy: USERS.bob.uid, updatedAt: serverTimestamp() }));
  });
  it('createdBy and createdAt never change; updatedBy is me; updatedAt is now', async () => {
    await assertFails(setDoc(ref(), editDoc('bob', { ...cakeBase(), createdBy: USERS.bob.uid })));
    await assertFails(setDoc(ref(), editDoc('bob', { ...cakeBase(), createdAt: Timestamp.fromMillis(0) })));
    await assertFails(setDoc(ref(), editDoc('bob', cakeBase(), {}, { updatedBy: USERS.alice.uid })));
    await assertFails(setDoc(ref(), editDoc('bob', cakeBase(), {}, { updatedAt: created })));
  });
  it('a Phase 1 stub (no version) is upgraded by its first full save, to version 1', async () => {
    const stub = doc(db('bob'), rPath(FAM_A, R_STUB));
    await assertSucceeds(setDoc(stub, editDoc('bob', { createdBy: USERS.alice.uid, createdAt: created, version: 0 }, { title: 'מרק עוף' })));
  });
});

describe('recipes: soft delete and 30-day trash', () => {
  const trash = (who: Who, id: string, version: number, extra: Record<string, unknown> = {}) =>
    updateDoc(doc(db(who), rPath(FAM_A, id)), {
      deletedAt: serverTimestamp(),
      deletedBy: USERS[who].uid,
      version: version + 1,
      updatedBy: USERS[who].uid,
      updatedAt: serverTimestamp(),
      ...extra,
    });
  const restore = (who: Who, id: string, version: number) =>
    updateDoc(doc(db(who), rPath(FAM_A, id)), {
      deletedAt: null,
      deletedBy: null,
      version: version + 1,
      updatedBy: USERS[who].uid,
      updatedAt: serverTimestamp(),
    });

  it('editors move a recipe to the trash; viewers cannot', async () => {
    await assertFails(trash('carol', R_CAKE, 3));
    await assertSucceeds(trash('bob', R_CAKE, 3));
  });
  it('deletedAt must be now and deletedBy must be me', async () => {
    await assertFails(trash('bob', R_CAKE, 3, { deletedAt: Timestamp.fromMillis(Date.now() - 40 * DAY) }));
    await assertFails(trash('bob', R_CAKE, 3, { deletedBy: USERS.alice.uid }));
  });
  it('editors restore from the trash; viewers cannot', async () => {
    await assertFails(restore('carol', R_TRASH_NEW, 2));
    await assertSucceeds(restore('bob', R_TRASH_NEW, 2));
  });
  it('nobody hard-deletes a recipe that is not in the trash', async () => {
    await assertFails(deleteDoc(doc(db('alice'), rPath(FAM_A, R_CAKE))));
  });
  it('hard delete: an editor only after 30 days, the owner any time from the trash', async () => {
    await assertFails(deleteDoc(doc(db('bob'), rPath(FAM_A, R_TRASH_NEW))));
    await assertFails(deleteDoc(doc(db('carol'), rPath(FAM_A, R_TRASH_OLD))));
    await assertSucceeds(deleteDoc(doc(db('bob'), rPath(FAM_A, R_TRASH_OLD))));
    await assertSucceeds(deleteDoc(doc(db('alice'), rPath(FAM_A, R_TRASH_NEW))));
  });
});

// ---------------------------------------------------------------------------------------------
describe('option lists', () => {
  const itemPath = (f: string, list: string, id: string) => `families/${f}/options/${list}/items/${id}`;
  const item = (label: string, extra: Record<string, unknown> = {}) => ({
    label,
    normLabel: label,
    order: 5000,
    systemKey: null,
    archived: false,
    schemaVersion: 1,
    ...extra,
  });

  it('members read; owners and editors add items; viewers and other families cannot', async () => {
    await assertSucceeds(getDocs(collection(db('carol'), `families/${FAM_A}/options/course/items`)));
    await assertFails(getDocs(collection(db('dana'), `families/${FAM_A}/options/course/items`)));
    await assertSucceeds(setDoc(doc(db('bob'), itemPath(FAM_A, 'course', 'oNew1aaaaaaaaaaaaaaa')), item('פשטידות')));
    await assertSucceeds(setDoc(doc(db('alice'), itemPath(FAM_A, 'cuisine', 'oNew2aaaaaaaaaaaaaaa')), item('גאורגי')));
    await assertFails(setDoc(doc(db('carol'), itemPath(FAM_A, 'course', 'oNew3aaaaaaaaaaaaaaa')), item('פשטידות')));
    await assertFails(setDoc(doc(db('bob'), itemPath(FAM_B, 'course', 'oNew4aaaaaaaaaaaaaaa')), item('פשטידות')));
  });
  it('validates list ids, labels (1–40), fields and types', async () => {
    const put = (list: string, data: Record<string, unknown>) => setDoc(doc(db('bob'), itemPath(FAM_A, list, 'oVal1aaaaaaaaaaaaaaa')), data);
    await assertFails(put('secrets', item('x')));
    await assertFails(put('course', item('א'.repeat(41))));
    await assertSucceeds(put('course', item('א'.repeat(40))));
    await assertFails(put('course', item('  ')));
    await assertFails(put('course', item('מרק', { normLabel: '' })));
    await assertFails(put('course', item('מרק', { order: '1' })));
    await assertFails(put('course', item('מרק', { archived: 'no' })));
    await assertFails(put('course', item('מרק', { color: 'red' })));
  });
  it('a systemKey can only be set while the list is being seeded', async () => {
    await assertFails(setDoc(doc(db('bob'), itemPath(FAM_A, 'diet', 'oFake1aaaaaaaaaaaaaa')), item('טבעוני 2', { systemKey: 'vegan' })));
  });
  it('rename, reorder and archive by editors; the systemKey is immutable', async () => {
    const vegan = doc(db('bob'), itemPath(FAM_A, 'diet', O_VEGAN));
    await assertSucceeds(updateDoc(vegan, { label: 'טבעוני 🌱', normLabel: 'טבעוני', order: 500 }));
    await assertSucceeds(updateDoc(vegan, { archived: true }));
    await assertFails(updateDoc(vegan, { systemKey: 'vegetarian' }));
    await assertFails(updateDoc(vegan, { systemKey: null }));
    await assertFails(updateDoc(doc(db('carol'), itemPath(FAM_A, 'diet', O_VEGAN)), { archived: true }));
  });
  it('items without a systemKey may be deleted by editors; system items are archived instead', async () => {
    await assertFails(deleteDoc(doc(db('carol'), itemPath(FAM_A, 'course', O_SOUP))));
    await assertSucceeds(deleteDoc(doc(db('bob'), itemPath(FAM_A, 'course', O_SOUP))));
    await assertFails(deleteDoc(doc(db('alice'), itemPath(FAM_A, 'diet', O_VEGAN))));
  });
  it('a seeded list marker cannot be rewritten or removed', async () => {
    await assertFails(setDoc(doc(db('alice'), `families/${FAM_A}/options/course`), { seededAt: serverTimestamp(), schemaVersion: 1 }));
    await assertFails(deleteDoc(doc(db('alice'), `families/${FAM_A}/options/course`)));
  });
  it('an editor seeds a missing list (marker + items with system keys) in one batch', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    b.set(doc(d, `families/${FAM_A}/options/unit`), { seededAt: serverTimestamp(), schemaVersion: 1 });
    for (const s of seedItems('unit')) b.set(doc(collection(d, `families/${FAM_A}/options/unit/items`)), s);
    await assertSucceeds(b.commit());
  });
  it('a viewer cannot seed a list', async () => {
    const d = db('carol');
    const b = writeBatch(d);
    b.set(doc(d, `families/${FAM_A}/options/unit`), { seededAt: serverTimestamp(), schemaVersion: 1 });
    await assertFails(b.commit());
  });
});

// ---------------------------------------------------------------------------------------------
describe('family creation seeds every option list in the same batch', () => {
  it('family + owner + 6 list markers + all starting items commit together', async () => {
    const d = db('erin');
    const fid = 'fNewSeed1aaaaaaaaaaa';
    const b = writeBatch(d);
    b.set(doc(d, `families/${fid}`), { name: 'משפחת לוי', ownerUid: USERS.erin.uid, createdAt: serverTimestamp(), schemaVersion: 1, kitniyotOnPassover: false });
    b.set(doc(d, `families/${fid}/members/${USERS.erin.uid}`), {
      uid: USERS.erin.uid, email: USERS.erin.email, displayName: 'ארין', role: 'owner', joinedAt: serverTimestamp(),
    });
    for (const list of LIST_IDS) {
      b.set(doc(d, `families/${fid}/options/${list}`), { seededAt: serverTimestamp(), schemaVersion: 1 });
      for (const s of seedItems(list)) b.set(doc(collection(d, `families/${fid}/options/${list}/items`)), s);
    }
    await assertSucceeds(b.commit());
  });
});

describe('family settings: kitniyotOnPassover', () => {
  it('the owner sets it to a boolean; editors cannot', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), `families/${FAM_A}`), { kitniyotOnPassover: true }));
    await assertFails(updateDoc(doc(db('alice'), `families/${FAM_A}`), { kitniyotOnPassover: 'yes' }));
    await assertFails(updateDoc(doc(db('bob'), `families/${FAM_A}`), { kitniyotOnPassover: false }));
  });
});

// ---------------------------------------------------------------------------------------------
describe('recipes: import source (Phase 5, PLAN.md §13ב)', () => {
  const put = (who: Who, source: Record<string, unknown>) => setDoc(doc(db(who), rPath(FAM_A, `rImp${newId(16)}`)), recipeDoc(who, {}, { source }));
  const reel = (who: Who) => ({
    kind: 'reel',
    platform: 'instagram',
    url: 'https://www.instagram.com/reel/C9xYz12AbCd/',
    urlHash: 'a3f1c2d4e5b6978877665544332211aa00ffeeddccbbaa998877665544332211',
    author: 'savta_cooks',
    authorUrl: 'https://www.instagram.com/savta_cooks',
    importedAt: serverTimestamp(),
    importedBy: USERS[who].uid,
    extractedFrom: ['caption'],
    originalText: 'עוגת שוקולד בחושה 🍫\n2 כוסות קמח\n#עוגה',
  });
  it('an editor saves an imported recipe with its credit and original text', async () => {
    await assertSucceeds(put('bob', reel('bob')));
    await assertSucceeds(put('alice', { ...reel('alice'), kind: 'website', platform: null, author: null, authorUrl: null, extractedFrom: ['website'] }));
  });
  it('a viewer cannot import', async () => {
    await assertFails(put('carol', reel('carol')));
  });
  it('links are https only; the hash is 64 hex; the platform is a known one', async () => {
    await assertFails(put('bob', { ...reel('bob'), url: 'javascript:alert(1)' }));
    await assertFails(put('bob', { ...reel('bob'), url: 'http://www.instagram.com/reel/x' }));
    await assertFails(put('bob', { ...reel('bob'), authorUrl: 'data:text/html,<script>' }));
    await assertFails(put('bob', { ...reel('bob'), urlHash: 'not-a-hash' }));
    await assertFails(put('bob', { ...reel('bob'), platform: 'myspace' }));
    await assertFails(put('bob', { ...reel('bob'), url: `https://x.co/${'a'.repeat(2050)}` }));
  });
  it('size limits on author and original text', async () => {
    await assertFails(put('bob', { ...reel('bob'), author: 'א'.repeat(101) }));
    await assertFails(put('bob', { ...reel('bob'), originalText: 'א'.repeat(20_001) }));
    await assertSucceeds(put('bob', { ...reel('bob'), originalText: 'א'.repeat(20_000) }));
  });
  it('importedBy is the saver and importedAt is now', async () => {
    await assertFails(put('bob', { ...reel('bob'), importedBy: USERS.alice.uid }));
    await assertFails(put('bob', { ...reel('bob'), importedAt: Timestamp.fromMillis(0) }));
  });
  it('the source never changes on later edits (another editor can still edit the recipe)', async () => {
    const id = `rImp${newId(16)}`;
    const ref = (who: Who) => doc(db(who), rPath(FAM_A, id));
    const src = reel('bob');
    await assertSucceeds(setDoc(ref('bob'), recipeDoc('bob', {}, { source: src })));
    const stored = (await getDoc(ref('alice'))).data() as { createdAt: Timestamp; source: Record<string, unknown> };
    const base = { createdBy: USERS.bob.uid, createdAt: stored.createdAt, version: 1 };
    await assertSucceeds(setDoc(ref('alice'), editDoc('alice', base, { title: 'עוגת שוקולד של סבתא' }, { source: stored.source })));
    const again = { ...base, version: 2 };
    await assertFails(setDoc(ref('alice'), editDoc('alice', again, {}, { source: { ...stored.source, author: 'someone_else' } })));
    await assertFails(setDoc(ref('alice'), editDoc('alice', again, {}, { source: MANUAL_SOURCE })));
    // The page editor saves the same source with a layout (the rules' evaluation budget holds).
    const layout = JSON.parse(JSON.stringify(defaultLayout('magazine'))) as unknown;
    await assertSucceeds(setDoc(ref('alice'), editDoc('alice', again, {}, { source: stored.source, layout })));
  });
  it('a "manual" source carries no import data: no forged urlHash, author, importer or origin', async () => {
    await assertFails(put('bob', { ...MANUAL_SOURCE, urlHash: 'a3f1c2d4e5b6978877665544332211aa00ffeeddccbbaa998877665544332211' }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, author: 'א'.repeat(200_000) }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, author: 'savta_cooks' }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, importedBy: USERS.bob.uid }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, importedAt: serverTimestamp() }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, extractedFrom: ['website'] }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, extractedFrom: 'x'.repeat(10) }));
  });
  it('a pasted-text import (kind manual + originalText) is checked as an import', async () => {
    const text = { ...MANUAL_SOURCE, extractedFrom: ['text'], originalText: 'עוגת שוקולד: 2 כוסות קמח', importedBy: USERS.bob.uid, importedAt: serverTimestamp() };
    await assertSucceeds(put('bob', text));
    await assertFails(put('bob', { ...text, importedBy: USERS.alice.uid }));
    await assertFails(put('bob', { ...text, author: 'א'.repeat(101) }));
  });
  it('a hand-typed recipe cannot smuggle links in a "manual" source', async () => {
    await assertFails(put('bob', { ...MANUAL_SOURCE, url: 'javascript:alert(1)' }));
    await assertFails(put('bob', { ...MANUAL_SOURCE, authorUrl: 'http://evil.example' }));
    await assertSucceeds(put('bob', MANUAL_SOURCE));
  });
});

// ---------------------------------------------------------------------------------------------
// S11a: a cover from another book's folder (a copy between books keeps the source's photo,
// Copy-on-Write) is allowed only when sharedImageRefs/{publicId with '/' → '__'} names that very
// photo and lists this book. The client-written 'family-transfer' marker no longer counts.
const SHARED_COVER = `families/${FAM_B}/cover_Gq7Lm2Xa`;
const sharedRefPath = (publicId: string) => `sharedImageRefs/${publicId.replace(/\//g, '__')}`;
const seedSharedRef = (publicId: string, families: string[], storedId = publicId) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore() as unknown as Firestore, sharedRefPath(publicId)), { publicId: storedId, families, updatedAt: created });
  });

describe('recipes: a cover from another book needs its shared photo ref (S11a)', () => {
  /** The source a direct copy writes (attributedSource in src/transfers/save.ts). */
  const copySource = (who: Who) => ({
    kind: 'website',
    platform: null,
    url: 'https://savta-recipes.co.il/shmarim',
    urlHash: null,
    author: 'דנה · הצד של אבא',
    authorUrl: null,
    importedAt: serverTimestamp(),
    importedBy: USERS[who].uid,
    extractedFrom: ['jsonld', 'family-transfer'],
  });
  const put = (cover: string, source: Record<string, unknown> = copySource('bob'), id = `rCow${newId(16)}`) =>
    setDoc(doc(db('bob'), rPath(FAM_A, id)), recipeDoc('bob', { coverImageId: cover }, { source }));

  it('ATTACK: the family-transfer marker alone no longer lets a cover from another book in', async () => {
    await assertFails(put(SHARED_COVER));
    await assertFails(put(SHARED_COVER, MANUAL_SOURCE));
  });
  it('a direct copy: the ref listing both books is written first (registerSharedImagesIn), then the recipe', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), sharedRefPath(SHARED_COVER)), { publicId: SHARED_COVER, families: [FAM_B, FAM_A], updatedAt: serverTimestamp() }));
    await assertSucceeds(put(SHARED_COVER));
    // The marker is not what lets it in: any recipe of this book may use a photo listed for it.
    await assertSucceeds(put(SHARED_COVER, MANUAL_SOURCE));
  });
  it('the ref and the recipe in one batch pass too', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    b.set(doc(d, sharedRefPath(SHARED_COVER)), { publicId: SHARED_COVER, families: [FAM_B, FAM_A], updatedAt: serverTimestamp() });
    b.set(doc(d, rPath(FAM_A, `rCow${newId(16)}`)), recipeDoc('bob', { coverImageId: SHARED_COVER }, { source: copySource('bob') }));
    await assertSucceeds(b.commit());
  });
  it('ATTACK: a ref that does not list this book, or that names another photo, is refused', async () => {
    await seedSharedRef(SHARED_COVER, [FAM_B]);
    await assertFails(put(SHARED_COVER));
    // 'album/x' and 'album__x' map to the same ref id: the ref must name this very photo.
    const nested = `families/${FAM_B}/album/cover_Gq7Lm2Xa`;
    const flat = `families/${FAM_B}/album__cover_Gq7Lm2Xa`;
    await seedSharedRef(nested, [FAM_B, FAM_A]);
    await assertFails(put(flat));
    await assertSucceeds(put(nested));
  });
  it('a stored copy keeps its cover on later edits without a ref; a new cover from another book needs one', async () => {
    const id = 'rCowOld0000000000001';
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, id)), {
        ...recipeDoc('bob', { coverImageId: SHARED_COVER }),
        createdAt: created,
        updatedAt: created,
        version: 2,
      });
    });
    const base = { createdBy: USERS.bob.uid, createdAt: created, version: 2 };
    const edit = (version: number, c: Partial<RecipeContent>) => setDoc(doc(db('alice'), rPath(FAM_A, id)), editDoc('alice', { ...base, version }, c));
    await assertSucceeds(edit(2, { coverImageId: SHARED_COVER, title: 'עוגת שמרים של דודה רחל' }));
    const other = `families/${FAM_B}/step_Hn4Kp8Wz`;
    await assertFails(edit(3, { coverImageId: other }));
    await seedSharedRef(other, [FAM_B, FAM_A]);
    await assertSucceeds(edit(3, { coverImageId: other }));
    // Back to a photo of this book's own folder needs no ref.
    await assertSucceeds(edit(4, { coverImageId: `families/${FAM_A}/cover_x9Kq2LmZ` }));
  });
  it('ATTACK: a viewer of this book cannot use a listed photo, and a ref for this book does not open another', async () => {
    await seedSharedRef(SHARED_COVER, [FAM_B, FAM_A]);
    await assertFails(setDoc(doc(db('carol'), rPath(FAM_A, `rCow${newId(16)}`)), recipeDoc('carol', { coverImageId: SHARED_COVER })));
    const mineInA = `families/${FAM_A}/cover_x9Kq2LmZ`;
    await seedSharedRef(mineInA, [FAM_A]);
    await assertFails(setDoc(doc(db('dana'), rPath(FAM_B, `rCow${newId(16)}`)), recipeDoc('dana', { coverImageId: mineInA })));
  });
});

// S11b: nutrition (src/model/recipeSchema.ts → RecipeNutritionSchema) is checked key by key, with the
// same limits as the client schema, whenever it changes. Every key is optional.
const NUTRITION = {
  calories: 1450,
  proteinG: 31,
  carbsG: 330.5,
  fatG: 4.2,
  fiberG: 9,
  ingredientsFingerprint: 'קמח לבן:uG7hJ5kL3mN1:300|סוכר:uG7hJ5kL3mN1:100',
  source: 'local',
  stale: true,
};
describe('recipes: nutrition values (S11b)', () => {
  const put = (nutrition: unknown) =>
    setDoc(doc(db('bob'), rPath(FAM_A, `rNut${newId(16)}`)), recipeDoc('bob', { nutrition } as unknown as Partial<RecipeContent>));

  it('what the app writes passes: a local estimate, an AI one without fiber, a manual one, fiber null, the limits', async () => {
    await assertSucceeds(put(NUTRITION));
    await assertSucceeds(put({ calories: 2100, proteinG: 48, carbsG: 260, fatG: 92, ingredientsFingerprint: 'ביצים:-:3', source: 'ai' }));
    await assertSucceeds(put({ calories: 0, proteinG: 0, carbsG: 0, fatG: 0, source: 'manual' }));
    await assertSucceeds(put({ ...NUTRITION, fiberG: null, stale: false }));
    await assertSucceeds(put({ calories: 200_000, proteinG: 20_000, carbsG: 20_000, fatG: 20_000, fiberG: 10_000, ingredientsFingerprint: 'א'.repeat(500) }));
    await assertSucceeds(put({ calories: 1450, proteinG: 31, carbsG: 330.5, fatG: 4.2 }));
    await assertSucceeds(put(null));
  });
  it('the four totals are required, as in the client schema (the app reads a map without them as none)', async () => {
    await assertFails(put({}));
    for (const key of ['calories', 'proteinG', 'carbsG', 'fatG']) {
      await assertFails(put(Object.fromEntries(Object.entries(NUTRITION).filter(([k]) => k !== key))));
    }
  });
  it('ATTACK: each amount is a number from 0 up to its limit', async () => {
    const caps: [string, number][] = [['calories', 200_000], ['proteinG', 20_000], ['carbsG', 20_000], ['fatG', 20_000], ['fiberG', 10_000]];
    for (const [key, cap] of caps) {
      await assertFails(put({ ...NUTRITION, [key]: -1 }));
      await assertFails(put({ ...NUTRITION, [key]: cap + 0.1 }));
      await assertFails(put({ ...NUTRITION, [key]: '1450' }));
      await assertFails(put({ ...NUTRITION, [key]: NaN }));
      await assertFails(put({ ...NUTRITION, [key]: Infinity }));
      await assertFails(put({ ...NUTRITION, [key]: [1] }));
    }
    for (const key of ['calories', 'proteinG', 'carbsG', 'fatG']) await assertFails(put({ ...NUTRITION, [key]: null }));
  });
  it('ATTACK: the fingerprint is text of at most 500 characters; source and stale are from their sets', async () => {
    await assertFails(put({ ...NUTRITION, ingredientsFingerprint: 'א'.repeat(501) }));
    await assertFails(put({ ...NUTRITION, ingredientsFingerprint: 42 }));
    await assertFails(put({ ...NUTRITION, ingredientsFingerprint: null }));
    await assertFails(put({ ...NUTRITION, source: 'gemini' }));
    await assertFails(put({ ...NUTRITION, source: null }));
    await assertFails(put({ ...NUTRITION, stale: 'כן' }));
    await assertFails(put({ ...NUTRITION, stale: 1 }));
    await assertFails(put({ ...NUTRITION, extra: 1 }));
    await assertFails(put('1450 קלוריות'));
    await assertFails(put([NUTRITION]));
  });
  it('a stored value is not checked again when a save carries it unchanged; a changed one is', async () => {
    const id = 'rNutOld0000000000001';
    const legacy = { ...NUTRITION, calories: 250_000 };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, id)), {
        ...recipeDoc('bob', { nutrition: legacy } as unknown as Partial<RecipeContent>),
        createdAt: created,
        updatedAt: created,
        version: 1,
      });
    });
    const save = (version: number, nutrition: unknown) =>
      setDoc(
        doc(db('alice'), rPath(FAM_A, id)),
        editDoc('alice', { createdBy: USERS.bob.uid, createdAt: created, version }, { title: 'עוגה', nutrition } as unknown as Partial<RecipeContent>),
      );
    await assertSucceeds(save(1, legacy));
    await assertFails(save(2, { ...legacy, stale: false }));
    await assertSucceeds(save(2, NUTRITION));
  });
});

// "חשב מחדש" (src/recipes/recompute.ts): the app saves the AI's values with the normal recipe save, a full
// document at version + 1 whose only change is `nutrition`: source 'ai', the new fingerprint, no `stale` key.
// Editors and owners may; viewers and strangers may not, whatever is in the map.
describe('recipes: recomputing nutrition (חשב מחדש)', () => {
  const ID = 'rRecompute000000001';
  const AI_VALUES = {
    calories: 2150,
    proteinG: 48.3,
    carbsG: 262,
    fatG: 92,
    fiberG: 9.5,
    ingredientsFingerprint: 'קמח לבן:uG7hJ5kL3mN1:300|חמאה:uG7hJ5kL3mN1:100',
    source: 'ai',
  };
  const stored = (nutrition: unknown) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, ID)), {
        ...recipeDoc('alice', { nutrition } as unknown as Partial<RecipeContent>),
        createdAt: created,
        updatedAt: created,
        version: 2,
      });
    });
  /** The write the app makes: the recipe as stored, one version up, with only the nutrition changed. */
  const recompute = (who: Who, nutrition: unknown, version = 3) =>
    setDoc(
      doc(db(who), rPath(FAM_A, ID)),
      editDoc(who, { createdBy: USERS.alice.uid, createdAt: created, version: version - 1 }, { nutrition } as unknown as Partial<RecipeContent>),
    );
  const STALE_AI = { calories: 1000, proteinG: 30, carbsG: 120, fatG: 40, ingredientsFingerprint: 'old', source: 'ai', stale: true };

  it('an editor replaces stale values with a fresh AI estimate (the stale key is simply gone)', async () => {
    await stored(STALE_AI);
    await assertSucceeds(recompute('bob', AI_VALUES));
    let after: Record<string, unknown> | undefined;
    await env.withSecurityRulesDisabled(async (ctx) => {
      after = (await getDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, ID)))).data();
    });
    expect(after?.nutrition).toEqual(AI_VALUES);
    expect(after?.version).toBe(3);
  });
  it('the owner may too, and so for a local estimate or a hand-typed value being replaced', async () => {
    await stored({ ...STALE_AI, source: 'manual' });
    await assertSucceeds(recompute('alice', AI_VALUES));
    await stored({ calories: 700, proteinG: 20, carbsG: 90, fatG: 15, fiberG: 4, ingredientsFingerprint: 'old', source: 'local' });
    await assertSucceeds(recompute('bob', AI_VALUES));
  });
  it('a fiber-less answer (the key left out) and a recipe with no nutrition yet both pass', async () => {
    const { fiberG: _fiber, ...noFiber } = AI_VALUES;
    void _fiber;
    await stored(STALE_AI);
    await assertSucceeds(recompute('bob', noFiber));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, ID)), { ...recipeDoc('alice'), createdAt: created, updatedAt: created, version: 2 });
    });
    await assertSucceeds(recompute('bob', AI_VALUES));
  });
  it('a viewer cannot save it, nor a stranger, nor an editor of another book only', async () => {
    await stored(STALE_AI);
    await assertFails(recompute('carol', AI_VALUES));
    await assertFails(recompute('mallory', AI_VALUES));
    await assertFails(setDoc(doc(db('dana'), rPath(FAM_A, ID)), editDoc('dana', { createdBy: USERS.alice.uid, createdAt: created, version: 2 }, { nutrition: AI_VALUES } as unknown as Partial<RecipeContent>)));
    await assertFails(updateDoc(doc(db('carol'), rPath(FAM_A, ID)), { nutrition: AI_VALUES }));
  });
  it('the write must be the next version, so a stale editor is refused instead of overwriting a newer save', async () => {
    await stored(STALE_AI);
    await assertFails(recompute('bob', AI_VALUES, 2));
    await assertFails(recompute('bob', AI_VALUES, 4));
    await assertSucceeds(recompute('bob', AI_VALUES, 3));
  });
  it('ATTACK: an editor still cannot put anything but the nutrition keys or an out-of-range value in', async () => {
    await stored(STALE_AI);
    await assertFails(recompute('bob', { ...AI_VALUES, stale: 'לא' }));
    await assertFails(recompute('bob', { ...AI_VALUES, source: 'gemini' }));
    await assertFails(recompute('bob', { ...AI_VALUES, calories: 200_001 }));
    await assertFails(recompute('bob', { ...AI_VALUES, extra: 1 }));
    await assertFails(recompute('bob', { ...AI_VALUES, fatG: -1 }));
  });
});

// The rules' evaluation budget (1000 expressions) on the most expensive writes the app makes, with
// both S11 checks. Before S11 the first three were already refused for the budget (the nutrition and
// ref checks were paid for by cheaper, equivalent checks elsewhere in the recipe rules).
describe('recipes: the S11 checks stay within the evaluation budget', () => {
  /** Every optional field filled, as an AI import or a full edit leaves it. */
  const filled = (groups: number, cover: string): Partial<RecipeContent> => ({
    title: 'עוגת שמרים של סבתא רוחמה',
    story: 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים. '.repeat(10),
    fromPerson: 'סבתא רוחמה',
    servings: 12,
    prepMin: 40,
    cookMin: 35,
    kashrut: 'dairy',
    makeAhead: true,
    passover: 'no',
    ingredientGroups: Array.from({ length: groups }, (_, i) => ({ id: newId(), title: i ? `למלית ${i}` : 'לבצק', items: items(6) })),
    steps: Array.from({ length: 12 }, (_, i) => ({ id: newId(), text: `שלב ${i + 1}: מערבבים היטב ומעבירים לתבנית`, timerSec: i % 2 ? 600 : null, imageId: null })),
    occasionIds: [newId()],
    courseIds: [newId()],
    coverImageId: cover,
    nutrition: { ...NUTRITION, source: 'ai' } as RecipeContent['nutrition'],
  });
  const reel = (who: Who) => ({
    kind: 'reel',
    platform: 'instagram',
    url: 'https://www.instagram.com/reel/Cx1abcDEF23/',
    urlHash: 'a'.repeat(64),
    author: 'השפית של השכונה',
    authorUrl: 'https://www.instagram.com/hashefit/',
    importedAt: serverTimestamp(),
    importedBy: USERS[who].uid,
    extractedFrom: ['caption'],
    originalText: 'מתכון לעוגת שמרים: 3 כוסות קמח, שמרים, חלב…'.repeat(10),
  });
  /** attributedSource of a copy of that recipe: the links kept, no original text, the marker added. */
  const copied = (who: Who) => {
    const { originalText: _text, ...rest } = reel(who);
    void _text;
    return { ...rest, extractedFrom: ['caption', 'family-transfer'] };
  };
  const own = `families/${FAM_A}/cover_x9Kq2LmZ`;
  beforeEach(async () => {
    await seedSharedRef(SHARED_COVER, [FAM_B, FAM_A]);
  });

  it('an AI reel import with 10 ingredient groups, a cover and nutrition', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, `rBud${newId(16)}`)), recipeDoc('bob', filled(10, own), { source: reel('bob') })));
  });
  it('a direct copy of a reel-imported recipe with its shared cover and nutrition', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, `rBud${newId(16)}`)), recipeDoc('bob', filled(2, SHARED_COVER), { source: copied('bob') })));
  });
  it('an editor save of an imported version with a layout: groups, nutrition, label and a shared cover change', async () => {
    const id = 'rBudOld0000000000001';
    const layout = JSON.parse(JSON.stringify(defaultLayout('magazine'))) as unknown;
    const storedSource = { ...copied('bob'), importedAt: created };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, id)), {
        ...recipeDoc('bob', { ...filled(2, own), nutrition: { ...NUTRITION, calories: 2100 } } as Partial<RecipeContent>),
        source: storedSource,
        layout,
        parentRecipeId: R_CAKE,
        versionLabel: 'הגרסה של אמא',
        createdAt: created,
        updatedAt: created,
        version: 5,
      });
    });
    const save = editDoc('bob', { createdBy: USERS.bob.uid, createdAt: created, version: 5 }, filled(2, SHARED_COVER), {
      source: storedSource,
      layout,
      parentRecipeId: R_CAKE,
      versionLabel: 'הגרסה של אבא',
    });
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, id)), save));
  });
  it('a 6-group AI reel import with a cover and nutrition, and a page-editor save of it', async () => {
    const id = `rBud${newId(16)}`;
    const ref = doc(db('bob'), rPath(FAM_A, id));
    await assertSucceeds(setDoc(ref, recipeDoc('bob', filled(6, own), { source: reel('bob') })));
    const stored = (await getDoc(ref)).data() as { createdAt: Timestamp; source: Record<string, unknown>; ingredientGroups: unknown };
    const layout = JSON.parse(JSON.stringify(defaultLayout('festive'))) as unknown;
    await assertSucceeds(
      setDoc(ref, editDoc('bob', { createdBy: USERS.bob.uid, createdAt: stored.createdAt, version: 1 }, { ...filled(6, own), ingredientGroups: stored.ingredientGroups } as Partial<RecipeContent>, { source: stored.source, layout })),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Ratings ("דירוגים", src/model/profile.ts → RecipeProfile, validProfile in firestore.rules) and the
// nutrition extras. ADDITIVE: every document the app wrote before still passes (no profile, no extras).
const PROFILE = {
  difficulty: 2,
  kidsCanHelp: false,
  waitMin: 480,
  spice: 1,
  freezable: true,
  allergens: ['gluten', 'eggs', 'dairy', 'sesame'],
  equipment: ['oven', 'standMixer', 'springform'],
  clarity: { score: 3, fixes: ['לא צוין גודל התבנית.', 'לא צוין כמה זמן להקציף את החלבונים.'] },
  manual: ['spice'],
  basis: 'k3x9q2m7a1zb',
};
const EXTRAS = { sugarG: 180.5, satFatG: 52.1, sodiumMg: 1900, weightG: 1450 };

describe('recipes: ratings profile', () => {
  const put = (profile: unknown, more: Record<string, unknown> = {}) =>
    setDoc(doc(db('bob'), rPath(FAM_A, `rPrf${newId(16)}`)), recipeDoc('bob', { profile, ...more } as unknown as Partial<RecipeContent>));

  it('what the app writes passes: an AI estimate, one with hand-set fields, all unknown, none at all', async () => {
    await assertSucceeds(put(PROFILE));
    await assertSucceeds(put({ ...PROFILE, manual: [], basis: null, clarity: null }));
    await assertSucceeds(put({ difficulty: null, kidsCanHelp: null, waitMin: null, spice: null, freezable: null, allergens: [], equipment: [], clarity: null, manual: [], basis: null }));
    await assertSucceeds(
      put({
        ...PROFILE,
        difficulty: 3,
        spice: 0,
        waitMin: 10_080,
        allergens: ['gluten', 'eggs', 'dairy', 'peanuts', 'treeNuts', 'sesame', 'soy', 'fish', 'shellfish', 'celery', 'mustard'],
        equipment: ['oven', 'mixer', 'standMixer', 'foodProcessor', 'blender', 'immersionBlender', 'pressureCooker', 'slowCooker', 'grill', 'airFryer', 'deepFryer', 'thermometer', 'springform'],
        clarity: { score: 1, fixes: Array.from({ length: 5 }, () => 'ח'.repeat(120)) },
        manual: ['difficulty', 'kidsCanHelp', 'waitMin', 'spice', 'freezable', 'allergens', 'equipment', 'clarity'],
        basis: 'a'.repeat(32),
      }),
    );
    await assertSucceeds(put(null));
    // An old recipe: no profile key at all (existing documents and older apps).
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, `rPrf${newId(16)}`)), recipeDoc('bob')));
  });
  it('ATTACK: each enum takes only the app\'s values', async () => {
    for (const bad of [
      { difficulty: 0 },
      { difficulty: 4 },
      { difficulty: 1.5 },
      { difficulty: 'קל' },
      { spice: 4 },
      { spice: -1 },
      { kidsCanHelp: 'כן' },
      { freezable: 1 },
      { allergens: ['gluten', 'lupin'] },
      { allergens: 'gluten' },
      { equipment: ['oven', 'thermomix'] },
      { equipment: [{ oven: true }] },
      { manual: ['title'] },
      { manual: 'spice' },
    ]) {
      await assertFails(put({ ...PROFILE, ...bad }));
    }
  });
  it('ATTACK: waiting minutes are a whole number from 0 to a week; basis is a short lowercase hash', async () => {
    for (const waitMin of [-1, 10_081, 30.5, '30', [30]]) await assertFails(put({ ...PROFILE, waitMin }));
    for (const basis of ['ABC', 'abc-def', 'a'.repeat(33), '', 42]) await assertFails(put({ ...PROFILE, basis }));
  });
  it('ATTACK: clarity has a score of 1-5 and at most 5 notes of 1-120 characters', async () => {
    await assertFails(put({ ...PROFILE, clarity: { score: 0, fixes: [] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 6, fixes: [] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: Array.from({ length: 6 }, () => 'חסר פרט') } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: ['ח'.repeat(121)] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: ['תקין', 'תקין', 'תקין', 'תקין', 'ח'.repeat(121)] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: [''] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: [{ note: 'חסר' }] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: '3', fixes: [] } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: 'לא צוין' } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3, fixes: [], note: 'x' } }));
    await assertFails(put({ ...PROFILE, clarity: { score: 3 } }));
  });
  it('ATTACK: no extra keys, no missing keys, never a string or a list', async () => {
    await assertFails(put({ ...PROFILE, extra: 'נתון זר' }));
    const { basis: _b, ...noBasis } = PROFILE;
    void _b;
    await assertFails(put(noBasis));
    await assertFails(put('קל'));
    await assertFails(put([PROFILE]));
  });
  it('a stored profile is not checked again when a save carries it unchanged; a changed one is', async () => {
    const id = 'rPrfOld0000000000001';
    const legacy = { ...PROFILE, allergens: ['lupin'] };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, id)), {
        ...recipeDoc('bob', { profile: legacy } as unknown as Partial<RecipeContent>),
        createdAt: created,
        updatedAt: created,
        version: 1,
      });
    });
    const save = (version: number, profile: unknown) =>
      setDoc(doc(db('alice'), rPath(FAM_A, id)), editDoc('alice', { createdBy: USERS.bob.uid, createdAt: created, version }, { title: 'עוגה', profile } as unknown as Partial<RecipeContent>));
    await assertSucceeds(save(1, legacy));
    await assertFails(save(2, { ...legacy, spice: 2 }));
    await assertSucceeds(save(2, PROFILE));
    // A person sets a field by hand: the edit of an existing recipe is checked and passes.
    await assertSucceeds(save(3, { ...PROFILE, spice: 3, manual: ['spice', 'difficulty'] }));
  });
  it('an old recipe without a profile is edited as before, and may gain one', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, R_CAKE)), editDoc('bob', cakeBase(), { title: 'עוגת שמרים' })));
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, R_CAKE)), editDoc('bob', { ...cakeBase(), version: 4 }, { profile: PROFILE } as unknown as Partial<RecipeContent>)));
  });
  it('viewers and strangers cannot write a profile', async () => {
    await assertFails(setDoc(doc(db('carol'), rPath(FAM_A, R_CAKE)), editDoc('carol', cakeBase(), { profile: PROFILE } as unknown as Partial<RecipeContent>)));
    await assertFails(setDoc(doc(db('mallory'), rPath(FAM_A, R_CAKE)), editDoc('mallory', cakeBase(), { profile: PROFILE } as unknown as Partial<RecipeContent>)));
  });
});

describe('recipes: nutrition extras (sugar, saturated fat, sodium, cooked weight)', () => {
  const put = (nutrition: unknown) =>
    setDoc(doc(db('bob'), rPath(FAM_A, `rNx${newId(16)}`)), recipeDoc('bob', { nutrition } as unknown as Partial<RecipeContent>));
  it('a map with all twelve keys passes, so do nulls, the limits, and an old map without them', async () => {
    await assertSucceeds(put({ ...NUTRITION, ...EXTRAS }));
    await assertSucceeds(put({ ...NUTRITION, sugarG: null, satFatG: null, sodiumMg: null, weightG: null }));
    await assertSucceeds(put({ ...NUTRITION, sugarG: 20_000, satFatG: 20_000, sodiumMg: 2_000_000, weightG: 1_000_000 }));
    await assertSucceeds(put(NUTRITION));
  });
  it('ATTACK: each extra is a number from 0 to its limit; a 13th key is refused', async () => {
    const caps: [string, number][] = [['sugarG', 20_000], ['satFatG', 20_000], ['sodiumMg', 2_000_000], ['weightG', 1_000_000]];
    for (const [key, cap] of caps) {
      await assertFails(put({ ...NUTRITION, [key]: -1 }));
      await assertFails(put({ ...NUTRITION, [key]: cap + 1 }));
      await assertFails(put({ ...NUTRITION, [key]: '100' }));
      await assertFails(put({ ...NUTRITION, [key]: [1] }));
    }
    await assertFails(put({ ...NUTRITION, ...EXTRAS, saltG: 4 }));
  });
});

// The budget again, now with a full profile and nutrition extras on the most expensive writes.
describe('recipes: ratings stay within the evaluation budget', () => {
  const fullProfile = {
    ...PROFILE,
    allergens: ['gluten', 'eggs', 'dairy', 'peanuts', 'treeNuts', 'sesame', 'soy', 'fish', 'shellfish', 'celery', 'mustard'],
    equipment: ['oven', 'mixer', 'standMixer', 'foodProcessor', 'blender', 'immersionBlender', 'pressureCooker', 'slowCooker', 'grill', 'airFryer', 'deepFryer', 'thermometer', 'springform'],
    clarity: { score: 2, fixes: Array.from({ length: 5 }, (_, i) => `חסר פרט מספר ${i + 1}: ${'ח'.repeat(90)}`) },
    manual: ['difficulty', 'kidsCanHelp', 'waitMin', 'spice', 'freezable', 'allergens', 'equipment', 'clarity'],
  };
  const filled = (groups: number, cover: string): Partial<RecipeContent> =>
    ({
      title: 'עוגת שמרים של סבתא רוחמה',
      story: 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים. '.repeat(10),
      fromPerson: 'סבתא רוחמה',
      servings: 12,
      prepMin: 40,
      cookMin: 35,
      kashrut: 'dairy',
      makeAhead: true,
      passover: 'no',
      ingredientGroups: Array.from({ length: groups }, (_, i) => ({ id: newId(), title: i ? `למלית ${i}` : 'לבצק', items: items(6) })),
      steps: Array.from({ length: 12 }, (_, i) => ({ id: newId(), text: `שלב ${i + 1}: מערבבים היטב ומעבירים לתבנית`, timerSec: i % 2 ? 600 : null, imageId: null })),
      occasionIds: [newId()],
      courseIds: [newId()],
      coverImageId: cover,
      nutrition: { ...NUTRITION, ...EXTRAS, source: 'ai' },
      profile: fullProfile,
    }) as unknown as Partial<RecipeContent>;
  const reel = (who: Who) => ({
    kind: 'reel',
    platform: 'instagram',
    url: 'https://www.instagram.com/reel/Cx1abcDEF23/',
    urlHash: 'a'.repeat(64),
    author: 'השפית של השכונה',
    authorUrl: 'https://www.instagram.com/hashefit/',
    importedAt: serverTimestamp(),
    importedBy: USERS[who].uid,
    extractedFrom: ['caption'],
    originalText: 'מתכון לעוגת שמרים: 3 כוסות קמח, שמרים, חלב…'.repeat(10),
  });
  const copied = (who: Who) => {
    const { originalText: _text, ...rest } = reel(who);
    void _text;
    return { ...rest, extractedFrom: ['caption', 'family-transfer'] };
  };
  const own = `families/${FAM_A}/cover_x9Kq2LmZ`;
  beforeEach(async () => {
    await seedSharedRef(SHARED_COVER, [FAM_B, FAM_A]);
  });

  /**
   * What src/recipes/api.ts → startCreateRecipe writes: the create without the profile and with the nutrition's
   * eight older keys (splitRatings), then at once a ratings-only update (version 2) with the profile and the
   * whole nutrition map. The create alone is the most expensive write there is (at the budget's edge).
   */
  const createThenRatings = async (id: string, groups: number, cover: string, source: Record<string, unknown>) => {
    const ref = doc(db('bob'), rPath(FAM_A, id));
    const { profile, nutrition, ...rest } = filled(groups, cover) as Record<string, unknown>;
    await assertSucceeds(setDoc(ref, recipeDoc('bob', { ...rest, nutrition: { ...NUTRITION, source: 'ai' } } as Partial<RecipeContent>, { source })));
    await assertSucceeds(updateDoc(ref, { profile, nutrition, version: 2, updatedBy: USERS.bob.uid, updatedAt: serverTimestamp() }));
    return ref;
  };

  it('an AI reel import with 10 ingredient groups, a cover and nutrition, then its full profile and nutrition extras', async () => {
    await createThenRatings(`rBud${newId(16)}`, 10, own, reel('bob'));
  });
  it('the same import with the profile and the extras inside the create is too expensive (why they follow)', async () => {
    await assertFails(setDoc(doc(db('bob'), rPath(FAM_A, `rBud${newId(16)}`)), recipeDoc('bob', filled(10, own), { source: reel('bob') })));
  });
  it('a direct copy of a reel-imported recipe with its shared cover, then its ratings', async () => {
    await createThenRatings(`rBud${newId(16)}`, 2, SHARED_COVER, copied('bob'));
  });
  it('an editor save of an imported version with a layout where groups, nutrition (with extras), label and the shared cover change; the profile is carried', async () => {
    const id = 'rBudPrf000000000001';
    const layout = JSON.parse(JSON.stringify(defaultLayout('magazine'))) as unknown;
    const storedSource = { ...copied('bob'), importedAt: created };
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, id)), {
        ...recipeDoc('bob', { ...filled(2, own), nutrition: { ...NUTRITION, calories: 2100 } } as unknown as Partial<RecipeContent>),
        source: storedSource,
        layout,
        parentRecipeId: R_CAKE,
        versionLabel: 'הגרסה של אמא',
        createdAt: created,
        updatedAt: created,
        version: 5,
      });
    });
    const save = editDoc('bob', { createdBy: USERS.bob.uid, createdAt: created, version: 5 }, filled(2, SHARED_COVER), {
      source: storedSource,
      layout,
      parentRecipeId: R_CAKE,
      versionLabel: 'הגרסה של אבא',
    });
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, id)), save));
    // Then a person changes a rating by hand: a ratings-only write, however large the recipe.
    await assertSucceeds(
      updateDoc(doc(db('bob'), rPath(FAM_A, id)), { profile: { ...fullProfile, spice: 3 }, version: 7, updatedBy: USERS.bob.uid, updatedAt: serverTimestamp() }),
    );
  });
  it('a 6-group AI reel import with everything, then a page-editor save of it (the ratings carried unchanged)', async () => {
    const ref = await createThenRatings(`rBud${newId(16)}`, 6, own, reel('bob'));
    const stored = (await getDoc(ref)).data() as { createdAt: Timestamp; source: Record<string, unknown>; ingredientGroups: unknown };
    const layout = JSON.parse(JSON.stringify(defaultLayout('festive'))) as unknown;
    await assertSucceeds(
      setDoc(ref, editDoc('bob', { createdBy: USERS.bob.uid, createdAt: stored.createdAt, version: 2 }, { ...filled(6, own), ingredientGroups: stored.ingredientGroups } as Partial<RecipeContent>, { source: stored.source, layout })),
    );
  });
});

// The ratings-only write (src/recipes/api.ts → saveRecipeRatings; firestore.rules → ratingsOnly).
describe('recipes: ratings-only writes', () => {
  const ID = 'rRatings00000000001';
  const ref = (who: Who) => doc(db(who), rPath(FAM_A, ID));
  const store = (extra: Record<string, unknown> = {}) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_A, ID)), {
        ...recipeDoc('alice', { nutrition: NUTRITION } as unknown as Partial<RecipeContent>),
        createdAt: created,
        updatedAt: created,
        version: 3,
        ...extra,
      });
    });
  const ratings = (who: Who, r: Record<string, unknown>, version = 4) => updateDoc(ref(who), { ...r, version, updatedBy: USERS[who].uid, updatedAt: serverTimestamp() });

  it('an editor or the owner sets the profile, the nutrition with extras, or both', async () => {
    await store();
    await assertSucceeds(ratings('bob', { profile: PROFILE }));
    await assertSucceeds(ratings('alice', { nutrition: { ...NUTRITION, ...EXTRAS } }, 5));
    await assertSucceeds(ratings('bob', { profile: { ...PROFILE, manual: [] }, nutrition: { ...NUTRITION, ...EXTRAS, calories: 1500 } }, 6));
    await assertSucceeds(ratings('bob', { profile: null }, 7));
  });
  it('viewers and strangers cannot', async () => {
    await store();
    await assertFails(ratings('carol', { profile: PROFILE }));
    await assertFails(ratings('mallory', { profile: PROFILE }));
  });
  it('ATTACK: the values are checked whole (a bad profile or bad extras are refused)', async () => {
    await store();
    await assertFails(ratings('bob', { profile: { ...PROFILE, allergens: ['lupin'] } }));
    await assertFails(ratings('bob', { profile: { ...PROFILE, clarity: { score: 3, fixes: ['ח'.repeat(121)] } } }));
    await assertFails(ratings('bob', { nutrition: { ...NUTRITION, sodiumMg: -5 } }));
    await assertFails(ratings('bob', { nutrition: { ...NUTRITION, ...EXTRAS, saltG: 4 } }));
  });
  it('ATTACK: version + 1, by me, now; and nothing else may change through it', async () => {
    await store();
    await assertFails(ratings('bob', { profile: PROFILE }, 3));
    await assertFails(ratings('bob', { profile: PROFILE }, 5));
    await assertFails(updateDoc(ref('bob'), { profile: PROFILE, version: 4, updatedBy: USERS.alice.uid, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref('bob'), { profile: PROFILE, version: 4, updatedBy: USERS.bob.uid, updatedAt: Timestamp.fromMillis(0) }));
    await assertFails(ratings('bob', { profile: PROFILE, createdBy: USERS.bob.uid }));
    await assertFails(ratings('bob', { profile: PROFILE, source: { ...MANUAL_SOURCE, author: 'someone' } }));
    await assertFails(ratings('bob', { profile: PROFILE, searchText: 'x'.repeat(30_001) }));
  });
  it('a Phase 1 stub (no full recipe yet) gets no ratings this way', async () => {
    await assertFails(
      updateDoc(doc(db('alice'), rPath(FAM_A, R_STUB)), { profile: PROFILE, version: 1, updatedBy: USERS.alice.uid, updatedAt: serverTimestamp() }),
    );
  });
});
