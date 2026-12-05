import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, collectionGroup, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, buildSearchText, newId, type RecipeContent } from '../../src/model/recipe';

// Phase 7: version labels, "I made this", comments, favourites, the weekly planner and account deletion.
const FAM_A = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const FAM_B = 'fB4hN8cY2eUb6Ls0Qj5D';
const R_CAKE = 'rC8mWq2Lp5Zx1Vb7Nk3T';
const R_VER = 'rV3rSi0nMm7Lp5Zx1Vb7';
const R_B = 'rB6bFm3Kj7Lh1Gf5Ds9A';

const USERS = {
  alice: { uid: 'uAlice8f2LmZ0aTq', email: 'alice@example.com' }, // owner of A
  bob: { uid: 'uBob9kX93pWv1RdS', email: 'bob@example.com' }, // editor in A
  carol: { uid: 'uCarol7hNc4Ye2Ub', email: 'carol@example.com' }, // viewer in A
  dana: { uid: 'uDana60qJr8LsPz6', email: 'dana@example.com' }, // owner of B (alone)
  mallory: { uid: 'uMal7cRf4Yz1Ot7', email: 'mallory@example.com' }, // stranger
} as const;
type Who = keyof typeof USERS;
/** Display names on the member docs (what an entry's displayName must match). */
const NAMES: Record<Who, string> = { alice: 'אמא', bob: 'דוד יוסי', carol: 'סבא משה', dana: 'דנה', mallory: 'מלורי' };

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
async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore() as unknown as Firestore;
    created = Timestamp.fromMillis(Date.now() - 86_400_000);
    await setDoc(doc(s, `families/${FAM_A}`), { name: 'משפחת כהן', ownerUid: USERS.alice.uid, createdAt: created, schemaVersion: 1 });
    await setDoc(doc(s, `families/${FAM_B}`), { name: 'הצד של אבא', ownerUid: USERS.dana.uid, createdAt: created, schemaVersion: 1 });
    const member = (who: Who, role: string) => ({ uid: USERS[who].uid, email: USERS[who].email, displayName: NAMES[who], role, joinedAt: created });
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.alice.uid}`), member('alice', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.bob.uid}`), member('bob', 'editor'));
    await setDoc(doc(s, `families/${FAM_A}/members/${USERS.carol.uid}`), member('carol', 'viewer'));
    await setDoc(doc(s, `families/${FAM_B}/members/${USERS.dana.uid}`), member('dana', 'owner'));
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_CAKE}`), { ...recipeDoc('alice'), createdAt: created, updatedAt: created, version: 3 });
    await setDoc(doc(s, `families/${FAM_A}/recipes/${R_VER}`), {
      ...recipeDoc('bob', { title: 'עוגת גבינה בלי סוכר' }),
      parentRecipeId: R_CAKE,
      versionLabel: 'הגרסה של אמא',
      createdAt: created,
      updatedAt: created,
    });
    await setDoc(doc(s, `families/${FAM_B}/recipes/${R_B}`), { ...recipeDoc('dana'), createdAt: created, updatedAt: created });
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-my-family-cooks-rules-p7', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const rPath = (f: string, id: string) => `families/${f}/recipes/${id}`;

// ---------------------------------------------------------------------------------------------
describe('version labels (Phase 7 item 1)', () => {
  const create = (who: Who, extra: Record<string, unknown>) => setDoc(doc(db(who), rPath(FAM_A, `rVer${newId(16)}`)), recipeDoc(who, { title: 'עוגת גבינה טבעונית' }, extra));
  const edit = (who: Who, extra: Record<string, unknown>) =>
    setDoc(doc(db(who), rPath(FAM_A, R_VER)), recipeDoc(who, { title: 'עוגת גבינה בלי סוכר' }, { createdBy: USERS.bob.uid, createdAt: created, version: 2, parentRecipeId: R_CAKE, ...extra }));

  it('a new version may carry a short label', async () => {
    await assertSucceeds(create('bob', { parentRecipeId: R_CAKE, versionLabel: 'הגרסה של אמא' }));
    await assertSucceeds(create('bob', { parentRecipeId: R_CAKE, versionLabel: '' }));
  });
  it('an original may be labelled too (e.g. "המקור של סבתא")', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), rPath(FAM_A, R_CAKE)), recipeDoc('bob', {}, { createdBy: USERS.alice.uid, createdAt: created, version: 4, versionLabel: 'המקור של סבתא' })));
  });
  it('a label is text of at most 60 characters', async () => {
    await assertFails(create('bob', { parentRecipeId: R_CAKE, versionLabel: 'א'.repeat(61) }));
    await assertFails(create('bob', { parentRecipeId: R_CAKE, versionLabel: 7 }));
    await assertFails(create('bob', { parentRecipeId: R_CAKE, versionLabel: null }));
  });
  it('an editor renames a label; a viewer cannot', async () => {
    await assertSucceeds(edit('bob', { versionLabel: 'הגרסה של אבא' }));
    await assertFails(edit('carol', { versionLabel: 'שלי' }));
  });
  it('an unchanged label is kept on later saves, and a too-long rename is refused', async () => {
    await assertSucceeds(edit('alice', { versionLabel: 'הגרסה של אמא' }));
    await assertFails(edit('alice', { versionLabel: 'ב'.repeat(61) }));
    expect(((await getDoc(doc(db('alice'), rPath(FAM_A, R_VER)))).data() as { versionLabel: string }).versionLabel).toBe('הגרסה של אמא');
  });
  it('a page-editor save of a labelled version with photos and a layout stays within the evaluation budget', async () => {
    const img = (name: string) => `families/${FAM_A}/${name}`;
    const content: Partial<RecipeContent> = {
      title: 'עוגת גבינה בלי סוכר',
      story: 'אמא שינתה את המתכון של סבתא כשאבא התחיל לשמור על הסוכר.',
      fromPerson: 'אמא',
      steps: [
        { id: 'sStep0000001', text: 'מועכים את הביסקוויטים.', timerSec: null, imageId: img('e2e_tall_step') },
        { id: 'sStep0000002', text: 'אופים 60 דקות.', timerSec: 3600, imageId: null },
      ],
      coverImageId: img('e2e_wide_cover'),
      originalScanIds: [img('e2e_scan_1')],
    };
    const id = 'rPhotoVer00000000001';
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, rPath(FAM_A, id)), { ...recipeDoc('bob', content), parentRecipeId: R_CAKE, versionLabel: 'הגרסה של אמא', createdAt: created, updatedAt: created });
    });
    const layout = JSON.parse(JSON.stringify((await import('../../src/model/layout')).defaultLayout('classic'))) as Record<string, unknown>;
    const save = recipeDoc('alice', content, { createdBy: USERS.bob.uid, createdAt: created, version: 2, layout, parentRecipeId: R_CAKE, versionLabel: 'הגרסה של אמא' });
    await assertSucceeds(setDoc(doc(db('alice'), rPath(FAM_A, id)), save));
  });
});

// ---------------------------------------------------------------------------------------------
describe('"הכנתי את זה" (madeIt), comments and favourites (Phase 7 item 2)', () => {
  const madePath = (id: string, r = R_CAKE, f = FAM_A) => `families/${f}/recipes/${r}/madeIt/${id}`;
  const commentPath = (id: string, r = R_CAKE, f = FAM_A) => `families/${f}/recipes/${r}/comments/${id}`;
  const favPath = (who: Who, f = FAM_A) => `families/${f}/favorites/${USERS[who].uid}`;
  const made = (who: Who, extra: Record<string, unknown> = {}) => ({
    uid: USERS[who].uid,
    displayName: NAMES[who],
    date: '2026-11-06',
    note: 'יצא מצוין, הוספתי עוד קצת לימון',
    imageId: null,
    createdAt: serverTimestamp(),
    schemaVersion: 1,
    ...extra,
  });
  const comment = (who: Who, extra: Record<string, unknown> = {}) => ({
    uid: USERS[who].uid,
    displayName: NAMES[who],
    text: 'בפעם הבאה עם פחות סוכר?',
    createdAt: serverTimestamp(),
    editedAt: null,
    schemaVersion: 1,
    ...extra,
  });
  async function seedEntries() {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, madePath('mBob000000000000001')), { ...made('bob'), createdAt: created });
      await setDoc(doc(s, madePath('mCarol0000000000001')), { ...made('carol'), createdAt: created });
      await setDoc(doc(s, commentPath('cBob000000000000001')), { ...comment('bob'), createdAt: created });
      await setDoc(doc(s, commentPath('cCarol0000000000001')), { ...comment('carol'), createdAt: created });
    });
  }

  it('every member, viewers included, records that they made it, with an optional photo in their own madeit folder', async () => {
    await assertSucceeds(setDoc(doc(db('carol'), madePath('mNew0000000000000001')), made('carol')));
    await assertSucceeds(setDoc(doc(db('alice'), madePath('mNew0000000000000002')), made('alice', { imageId: `families/${FAM_A}/madeit/${USERS.alice.uid}/p1` })));
    await assertSucceeds(setDoc(doc(db('bob'), madePath('mNew0000000000000003')), made('bob', { note: '' })));
  });
  it('a madeIt entry is mine, now, on an existing recipe, with a valid date, note and photo', async () => {
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000001')), made('carol'))); // someone else's uid
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000002')), made('bob', { createdAt: created })));
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000003', 'rNoSuchRecipe0000001')), made('bob')));
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000004')), made('bob', { note: 'א'.repeat(501) })));
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000005')), made('bob', { date: '6.11.2026' })));
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000006')), made('bob', { imageId: `families/${FAM_A}/cover1` }))); // not the madeit folder
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000007')), made('bob', { imageId: `families/${FAM_A}/madeit/${USERS.carol.uid}/p1` }))); // another member's folder
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000008')), made('bob', { imageId: 'https://evil.example/x.jpg' })));
    await assertFails(setDoc(doc(db('bob'), madePath('mBad0000000000000009')), made('bob', { extra: true })));
    await assertFails(setDoc(doc(db('mallory'), madePath('mBad0000000000000010')), made('mallory')));
    await assertFails(setDoc(doc(db('dana'), madePath('mBad0000000000000011')), made('dana')));
  });
  it('members read entries; strangers cannot', async () => {
    await seedEntries();
    await assertSucceeds(getDoc(doc(db('carol'), madePath('mBob000000000000001'))));
    await assertSucceeds(getDoc(doc(db('carol'), commentPath('cBob000000000000001'))));
    await assertFails(getDoc(doc(db('mallory'), madePath('mBob000000000000001'))));
    await assertFails(getDoc(doc(db('dana'), commentPath('cBob000000000000001'))));
  });
  it('the author edits only their note, date and photo; nobody edits anyone else', async () => {
    await seedEntries();
    await assertSucceeds(updateDoc(doc(db('carol'), madePath('mCarol0000000000001')), { note: 'בפעם השנייה עוד יותר טוב', date: '2026-11-07' }));
    await assertFails(updateDoc(doc(db('carol'), madePath('mCarol0000000000001')), { uid: USERS.bob.uid }));
    await assertFails(updateDoc(doc(db('carol'), madePath('mCarol0000000000001')), { note: 'א'.repeat(501) }));
    await assertFails(updateDoc(doc(db('alice'), madePath('mCarol0000000000001')), { note: 'המנהלת שינתה' }));
    await assertFails(updateDoc(doc(db('bob'), madePath('mCarol0000000000001')), { note: 'העורך שינה' }));
  });
  it('the author deletes their own; the owner moderates anyone’s; an editor cannot delete others’', async () => {
    await seedEntries();
    await assertFails(deleteDoc(doc(db('bob'), madePath('mCarol0000000000001'))));
    await assertFails(deleteDoc(doc(db('carol'), commentPath('cBob000000000000001'))));
    await assertSucceeds(deleteDoc(doc(db('carol'), madePath('mCarol0000000000001'))));
    await assertSucceeds(deleteDoc(doc(db('alice'), madePath('mBob000000000000001'))));
    await assertSucceeds(deleteDoc(doc(db('alice'), commentPath('cCarol0000000000001'))));
    await assertSucceeds(deleteDoc(doc(db('bob'), commentPath('cBob000000000000001'))));
  });
  it('an editor purging a recipe removes its entries in the same batch', async () => {
    await seedEntries();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await updateDoc(doc(s, rPath(FAM_A, R_CAKE)), { deletedAt: Timestamp.fromMillis(Date.now() - 31 * 86_400_000), deletedBy: USERS.alice.uid });
    });
    const d = db('bob');
    const lonely = writeBatch(d);
    lonely.delete(doc(d, madePath('mCarol0000000000001')));
    await assertFails(lonely.commit());
    const b = writeBatch(d);
    b.delete(doc(d, rPath(FAM_A, R_CAKE)));
    b.delete(doc(d, madePath('mCarol0000000000001')));
    b.delete(doc(d, commentPath('cCarol0000000000001')));
    await assertSucceeds(b.commit());
  });
  it('an entry carries the author’s own member name: a viewer cannot post as the owner', async () => {
    await assertFails(setDoc(doc(db('carol'), commentPath('cForged000000000001')), comment('carol', { displayName: NAMES.alice })));
    await assertFails(setDoc(doc(db('carol'), madePath('mForged000000000001')), made('carol', { displayName: NAMES.alice })));
    await assertFails(setDoc(doc(db('carol'), commentPath('cForged000000000002')), comment('carol', { displayName: '' })));
    await assertSucceeds(setDoc(doc(db('carol'), commentPath('cOwnName00000000001')), comment('carol')));
  });
  it('comments: members write their own text (1–1000); edits mark editedAt', async () => {
    await assertSucceeds(setDoc(doc(db('carol'), commentPath('cNew0000000000000001')), comment('carol')));
    await assertFails(setDoc(doc(db('carol'), commentPath('cNew0000000000000002')), comment('carol', { text: '' })));
    await assertFails(setDoc(doc(db('carol'), commentPath('cNew0000000000000003')), comment('carol', { text: 'א'.repeat(1001) })));
    await assertFails(setDoc(doc(db('carol'), commentPath('cNew0000000000000004')), comment('bob')));
    await assertFails(setDoc(doc(db('carol'), commentPath('cNew0000000000000005')), comment('carol', { editedAt: serverTimestamp() })));
    await seedEntries();
    await assertSucceeds(updateDoc(doc(db('carol'), commentPath('cCarol0000000000001')), { text: 'עם פחות סוכר ועם יותר לימון', editedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('carol'), commentPath('cCarol0000000000001')), { text: 'בלי חותמת זמן' }));
    await assertFails(updateDoc(doc(db('bob'), commentPath('cCarol0000000000001')), { text: 'לא שלי', editedAt: serverTimestamp() }));
  });
  it('favourites: only I read and write my own list in a family I belong to', async () => {
    const fav = (ids: string[]) => ({ recipeIds: ids, updatedAt: serverTimestamp(), schemaVersion: 1 });
    await assertSucceeds(setDoc(doc(db('carol'), favPath('carol')), fav([R_CAKE, R_VER])));
    await assertSucceeds(getDoc(doc(db('carol'), favPath('carol'))));
    await assertFails(getDoc(doc(db('alice'), favPath('carol'))));
    await assertFails(setDoc(doc(db('alice'), favPath('carol')), fav([])));
    await assertFails(setDoc(doc(db('mallory'), favPath('mallory')), fav([R_CAKE])));
    await assertFails(setDoc(doc(db('carol'), favPath('carol')), fav(Array.from({ length: 501 }, (_, i) => `r${i}`))));
    await assertFails(setDoc(doc(db('carol'), favPath('carol')), { ...fav([]), note: 'x' }));
    await assertSucceeds(deleteDoc(doc(db('carol'), favPath('carol'))));
  });
  it('I list my own entries across families (collection group, for account deletion), not anyone else’s', async () => {
    await seedEntries();
    const mine = (who: Who, coll: string) => getDocs(query(collectionGroup(db(who), coll), where('uid', '==', USERS[who].uid)));
    await assertSucceeds(mine('carol', 'madeIt'));
    await assertSucceeds(mine('carol', 'comments'));
    await assertFails(getDocs(query(collectionGroup(db('carol'), 'madeIt'), where('uid', '==', USERS.bob.uid))));
    await assertFails(getDocs(collectionGroup(db('carol'), 'comments')));
  });
});

// ---------------------------------------------------------------------------------------------
describe('restoring a backup (Phase 7 item 5) stays within the evaluation budget', () => {
  it('a recipe is restored without its layout first, then the layout is saved like a page-editor save', async () => {
    const layout = JSON.parse(JSON.stringify((await import('../../src/model/layout')).defaultLayout('festive'))) as Record<string, unknown>;
    const source = {
      kind: 'reel',
      platform: 'instagram',
      url: 'https://www.instagram.com/reel/Cx1abcDEF23/',
      urlHash: 'a'.repeat(64),
      author: 'השפית של השכונה',
      authorUrl: 'https://www.instagram.com/hashefit/',
      importedAt: serverTimestamp(),
      importedBy: USERS.alice.uid,
      extractedFrom: ['caption'],
      originalText: 'מתכון לעוגת גבינה פירורים: 500 גרם גבינה, 3 ביצים…'.repeat(20),
    };
    const content: Partial<RecipeContent> = {
      title: 'עוגת גבינה פירורים',
      story: 'מהריל של השפית, עם שינויים של סבתא.',
      steps: Array.from({ length: 12 }, (_, i) => ({ id: `sStep${String(i).padStart(7, '0')}`, text: `שלב ${i + 1}: מערבבים היטב ומעבירים לתבנית`, timerSec: i % 3 ? null : 600, imageId: null })),
    };
    const ref = doc(db('alice'), rPath(FAM_A, 'rRestored00000000001'));
    // A create with a layout costs too much of the 1000-expression budget (the import-credit check
    // runs field by field on create), so the restore writes the layout as a second save.
    await assertSucceeds(setDoc(ref, recipeDoc('alice', content, { source, parentRecipeId: R_CAKE, versionLabel: 'הגרסה של סבתא' })));
    const stored = (await getDoc(ref)).data() as { createdAt: Timestamp; source: Record<string, unknown> };
    await assertSucceeds(
      setDoc(ref, recipeDoc('alice', content, { source: stored.source, createdAt: stored.createdAt, version: 2, layout, parentRecipeId: R_CAKE, versionLabel: 'הגרסה של סבתא' })),
    );
  });
});

// ---------------------------------------------------------------------------------------------
describe('weekly meal planner: families/{f}/plans/{weekId} (Phase 7 item 3)', () => {
  const planPath = (week = '2026-W46', f = FAM_A) => `families/${f}/plans/${week}`;
  const plan = (who: Who, slots: Record<string, unknown> = { friDinner: [R_CAKE], sun: [R_VER] }, extra: Record<string, unknown> = {}) => ({
    slots,
    updatedBy: USERS[who].uid,
    updatedAt: serverTimestamp(),
    schemaVersion: 1,
    ...extra,
  });

  it('editors and the owner write a week; viewers and strangers cannot', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), plan('bob')));
    await assertSucceeds(setDoc(doc(db('alice'), planPath('2026-W47')), plan('alice', {})));
    await assertFails(setDoc(doc(db('carol'), planPath('2026-W48')), plan('carol')));
    await assertFails(setDoc(doc(db('mallory'), planPath('2026-W48')), plan('mallory')));
    await assertFails(setDoc(doc(db('dana'), planPath('2026-W48')), plan('dana')));
  });
  it('members read; strangers do not', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, planPath()), { ...plan('bob'), updatedAt: created });
    });
    await assertSucceeds(getDoc(doc(db('carol'), planPath())));
    await assertFails(getDoc(doc(db('mallory'), planPath())));
  });
  it('a week id is ISO-style YYYY-Www', async () => {
    await assertFails(setDoc(doc(db('bob'), planPath('2026-46')), plan('bob')));
    await assertFails(setDoc(doc(db('bob'), planPath('2026-W60')), plan('bob')));
    await assertFails(setDoc(doc(db('bob'), planPath('next-week')), plan('bob')));
  });
  it('only the seven known slots, each a list of at most 8 recipes', async () => {
    await assertFails(setDoc(doc(db('bob'), planPath()), plan('bob', { breakfast: [R_CAKE] })));
    await assertFails(setDoc(doc(db('bob'), planPath()), plan('bob', { sun: Array.from({ length: 9 }, (_, i) => `r${i}`) })));
    await assertFails(setDoc(doc(db('bob'), planPath()), plan('bob', { sun: 'עוגה' })));
    await assertFails(setDoc(doc(db('bob'), planPath()), plan('bob', undefined, { note: 'x' })));
    await assertFails(setDoc(doc(db('bob'), planPath()), plan('bob', undefined, { updatedBy: USERS.alice.uid })));
    await assertFails(setDoc(doc(db('bob'), planPath()), plan('bob', undefined, { updatedAt: created })));
  });
  it('a merge write of one slot by a second editor keeps the other slots', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), plan('bob')));
    await assertSucceeds(setDoc(doc(db('alice'), planPath()), { slots: { satLunch: [R_CAKE] }, updatedBy: USERS.alice.uid, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true }));
    const stored = (await getDoc(doc(db('carol'), planPath()))).data() as { slots: Record<string, string[]> };
    expect(stored.slots).toEqual({ friDinner: [R_CAKE], sun: [R_VER], satLunch: [R_CAKE] });
  });
  it('editors delete a week; viewers cannot', async () => {
    await assertSucceeds(setDoc(doc(db('bob'), planPath()), plan('bob')));
    await assertFails(deleteDoc(doc(db('carol'), planPath())));
    await assertSucceeds(deleteDoc(doc(db('bob'), planPath())));
  });
});

// ---------------------------------------------------------------------------------------------
describe('"delete my account" (Phase 7 item 6): exactly the self-deletion steps', () => {
  const famA = (d: Firestore) => doc(d, `families/${FAM_A}`);
  const famB = (d: Firestore) => doc(d, `families/${FAM_B}`);
  const memberA = (d: Firestore, who: Who) => doc(d, `families/${FAM_A}/members/${USERS[who].uid}`);
  const memberB = (d: Firestore, who: Who) => doc(d, `families/${FAM_B}/members/${USERS[who].uid}`);
  async function seedB() {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = ctx.firestore() as unknown as Firestore;
      await setDoc(doc(s, `families/${FAM_B}/options/course`), { seededAt: created, schemaVersion: 1 });
      await setDoc(doc(s, `families/${FAM_B}/options/course/items/cMain000000000000001`), { label: 'עיקריות', normLabel: 'עיקריות', order: 1000, systemKey: 'main', archived: false, schemaVersion: 1 });
      await setDoc(doc(s, `families/${FAM_B}/favorites/${USERS.dana.uid}`), { recipeIds: [R_B], updatedAt: created, schemaVersion: 1 });
      await setDoc(doc(s, `users/${USERS.dana.uid}`), { theme: 'dark', updatedAt: created, schemaVersion: 1 });
      await setDoc(doc(s, `users/${USERS.carol.uid}`), { theme: 'light', updatedAt: created, schemaVersion: 1 });
    });
  }

  it('I delete my own profile doc, nobody else’s', async () => {
    await seedB();
    await assertFails(deleteDoc(doc(db('alice'), `users/${USERS.carol.uid}`)));
    await assertSucceeds(deleteDoc(doc(db('carol'), `users/${USERS.carol.uid}`)));
  });
  it('a viewer or editor leaves by deleting their own member doc (unchanged)', async () => {
    await assertSucceeds(deleteDoc(memberA(db('carol'), 'carol')));
    await assertSucceeds(deleteDoc(memberA(db('bob'), 'bob')));
  });
  it('the owner hands the family to an editor in one batch, then leaves as an editor', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.update(famA(d), { ownerUid: USERS.bob.uid });
    b.update(memberA(d, 'bob'), { role: 'owner' });
    b.update(memberA(d, 'alice'), { role: 'editor' });
    await assertSucceeds(b.commit());
    await assertSucceeds(deleteDoc(memberA(d, 'alice')));
    expect(((await getDoc(famA(db('bob')))).data() as { ownerUid: string }).ownerUid).toBe(USERS.bob.uid);
  });
  it('a hand-over is all three changes or nothing', async () => {
    const d = db('alice');
    const onlyFamily = writeBatch(d);
    onlyFamily.update(famA(d), { ownerUid: USERS.bob.uid });
    await assertFails(onlyFamily.commit());
    const noStepDown = writeBatch(d);
    noStepDown.update(famA(d), { ownerUid: USERS.bob.uid });
    noStepDown.update(memberA(d, 'bob'), { role: 'owner' });
    await assertFails(noStepDown.commit());
    const stepDownAlone = writeBatch(d);
    stepDownAlone.update(memberA(d, 'alice'), { role: 'editor' });
    await assertFails(stepDownAlone.commit());
    const toStranger = writeBatch(d);
    toStranger.update(famA(d), { ownerUid: USERS.mallory.uid });
    toStranger.update(memberA(d, 'alice'), { role: 'editor' });
    await assertFails(toStranger.commit());
  });
  it('nobody but the owner can hand the family over', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    b.update(famA(d), { ownerUid: USERS.bob.uid });
    b.update(memberA(d, 'bob'), { role: 'owner' });
    b.update(memberA(d, 'alice'), { role: 'editor' });
    await assertFails(b.commit());
  });
  it('the owner cannot just leave a family behind', async () => {
    await assertFails(deleteDoc(memberA(db('alice'), 'alice')));
    await assertFails(deleteDoc(famA(db('alice'))));
  });
  it('a sole owner deletes the family: lists, favourites, the family and their member doc in one final batch', async () => {
    await seedB();
    const d = db('dana');
    // The recipes go first (trash, then purge: the owner may purge at once).
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, rPath(FAM_B, R_B)), { deletedAt: Timestamp.now(), deletedBy: USERS.dana.uid });
    });
    await assertSucceeds(deleteDoc(doc(d, rPath(FAM_B, R_B))));
    // Option items with a system key can't be deleted on their own…
    await assertFails(deleteDoc(doc(d, `families/${FAM_B}/options/course/items/cMain000000000000001`)));
    await assertFails(deleteDoc(doc(d, `families/${FAM_B}/options/course`)));
    // …only together with the family and the owner's own member doc.
    const b = writeBatch(d);
    b.delete(doc(d, `families/${FAM_B}/options/course/items/cMain000000000000001`));
    b.delete(doc(d, `families/${FAM_B}/options/course`));
    b.delete(doc(d, `families/${FAM_B}/favorites/${USERS.dana.uid}`));
    b.delete(famB(d));
    b.delete(memberB(d, 'dana'));
    await assertSucceeds(b.commit());
    await assertSucceeds(deleteDoc(doc(d, `users/${USERS.dana.uid}`)));
  });
  it('the family can’t be deleted while the owner stays a member, nor by anyone else', async () => {
    await seedB();
    const d = db('dana');
    const keepMember = writeBatch(d);
    keepMember.delete(famB(d));
    await assertFails(keepMember.commit());
    const m = db('mallory');
    const stranger = writeBatch(m);
    stranger.delete(famB(m));
    stranger.delete(memberB(m, 'dana'));
    await assertFails(stranger.commit());
    const editor = db('bob');
    const notOwner = writeBatch(editor);
    notOwner.delete(famA(editor));
    notOwner.delete(memberA(editor, 'bob'));
    await assertFails(notOwner.commit());
  });
});
