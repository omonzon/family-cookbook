import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, cloudinaryIdsOf, planImport, toPlain, validateBackup, type FamilyBackup } from './format';

const F = 'fOld7kQ2mZ9xLp3Rt8Wv';
const ts = (iso: string) => ({ __ts: iso });
const manual = { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] };
function recipe(title: string, extra: Record<string, unknown> = {}) {
  return {
    title,
    story: 'סבתא רבקה הכינה את זה בכל שבת',
    fromPerson: 'סבתא רבקה',
    servings: 6,
    prepMin: 20,
    cookMin: 60,
    kashrut: 'meat',
    ingredientGroups: [{ id: 'gA1b2c3d4e5f', title: '', items: [{ id: 'iA1b2c3d4e5f', qty: 1, unitId: 'uKg00000000000000001', name: 'בשר בקר', note: '' }] }],
    steps: [{ id: 'sA1b2c3d4e5f', text: 'מבשלים כל הלילה', timerSec: null, imageId: `families/${F}/step1` }],
    dietIds: [],
    occasionIds: ['oShabbat000000000001'],
    courseIds: ['cMain000000000000001'],
    mainIngredientIds: [],
    cuisineIds: [],
    shabbatKeepWarm: true,
    makeAhead: false,
    servedCold: false,
    passover: null,
    coverImageId: `families/${F}/cover1`,
    originalScanIds: [`families/${F}/scan1`],
    source: manual,
    searchText: 'חמין',
    createdBy: 'uOldOwner00000000001',
    createdAt: ts('2026-01-01T10:00:00Z'),
    updatedBy: 'uOldOwner00000000001',
    updatedAt: ts('2026-02-01T10:00:00Z'),
    version: 4,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  };
}

function backup(extra: Partial<FamilyBackup> = {}): FamilyBackup {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: '2026-11-07T12:00:00.000Z',
    family: { id: F, data: { name: 'משפחת כהן', ownerUid: 'uOldOwner00000000001', kitniyotOnPassover: true, schemaVersion: 1, createdAt: ts('2025-12-01T00:00:00Z') } },
    members: [{ id: 'uOldOwner00000000001', data: { uid: 'uOldOwner00000000001', email: 'ima@example.com', role: 'owner' } }],
    recipes: [
      {
        id: 'rChamin0000000000001',
        data: recipe('חמין של שבת'),
        madeIt: [{ id: 'm1', data: { uid: 'uX', note: 'מצוין', imageId: `families/${F}/madeit/uX/p1` } }],
        comments: [{ id: 'c1', data: { uid: 'uX', text: 'טעים!' } }],
        ratings: [
          { id: 'uX', data: { uid: 'uX', stars: 5, updatedAt: ts('2026-11-01T10:00:00Z') } },
          { id: 'uOldOwner00000000001', data: { uid: 'uOldOwner00000000001', stars: 4, updatedAt: ts('2026-11-02T10:00:00Z') } },
        ],
      },
      { id: 'rChaminV000000000001', data: recipe('חמין בלי בשר', { parentRecipeId: 'rChamin0000000000001', versionLabel: 'הגרסה של אמא', coverImageId: null, originalScanIds: [] }), madeIt: [], comments: [] },
      { id: 'rTrash00000000000001', data: recipe('ישנה', { deletedAt: ts('2026-10-01T00:00:00Z'), deletedBy: 'uOldOwner00000000001' }), madeIt: [], comments: [] },
    ],
    options: [
      {
        id: 'course',
        data: { seededAt: ts('2025-12-01T00:00:00Z'), schemaVersion: 1 },
        items: [{ id: 'cMain000000000000001', data: { label: 'עיקריות', normLabel: 'עיקריות', order: 1000, systemKey: 'main', archived: false, schemaVersion: 1 } }],
      },
    ],
    plans: [{ id: '2026-W46', data: { slots: { friDinner: ['rChamin0000000000001', 'rGone000000000000001'] }, updatedBy: 'uOldOwner00000000001', schemaVersion: 1 } }],
    shoppingLists: [
      {
        id: 'lWeek000000000000001',
        data: { name: 'קניות לשבת', createdBy: 'uOldOwner00000000001', schemaVersion: 1 },
        items: [{ id: 'iFlour00000000000001', data: { name: 'קמח', qty: 2, unitId: null, aisleId: null, checked: true, fromRecipeIds: ['rChamin0000000000001'], addedBy: 'uX', schemaVersion: 1 } }],
      },
    ],
    favorites: { id: 'uOldOwner00000000001', data: { recipeIds: ['rChamin0000000000001', 'rTrash00000000000001'] } },
    ...extra,
  };
}

describe('the backup file format', () => {
  it('turns Firestore values into plain JSON (timestamps tagged)', () => {
    const t = { toDate: () => new Date('2026-11-07T12:00:00Z') };
    expect(toPlain({ a: t, b: [t, 1, 'שלום', null], c: { d: true } })).toEqual({ a: { __ts: '2026-11-07T12:00:00.000Z' }, b: [{ __ts: '2026-11-07T12:00:00.000Z' }, 1, 'שלום', null], c: { d: true } });
  });
  it('lists every Cloudinary public_id the family uses (recipes and "I made this")', () => {
    expect(cloudinaryIdsOf(backup()).sort()).toEqual([`families/${F}/cover1`, `families/${F}/madeit/uX/p1`, `families/${F}/scan1`, `families/${F}/step1`].sort());
  });
});

describe('validating a backup before import (dry run)', () => {
  it('accepts a good file and summarises what will and will not be restored', () => {
    const v = validateBackup(JSON.parse(JSON.stringify(backup())));
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.summary).toEqual({ familyName: 'משפחת כהן', recipes: 2, versions: 1, trashSkipped: 1, optionItems: 1, plans: 1, shoppingLists: 1, shoppingItems: 1, madeItSkipped: 1, commentsSkipped: 1, ratingsSkipped: 2, photosNotCopied: 4, invalidRecipes: [] });
  });
  it('a backup from before star ratings (no "ratings" on its recipes) is still valid', () => {
    const old = backup();
    old.recipes = old.recipes.map((r) => {
      const copy = { ...r };
      delete copy.ratings;
      return copy;
    });
    const v = validateBackup(JSON.parse(JSON.stringify(old)));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.summary.ratingsSkipped).toBe(0);
  });
  it('refuses ratings with a bad id (ratings are keyed by the rater)', () => {
    const bad = backup();
    bad.recipes = bad.recipes.map((r) => ({ ...r, ratings: [{ id: '../uX', data: { stars: 5 } }] }));
    expect(validateBackup(JSON.parse(JSON.stringify(bad))).ok).toBe(false);
  });
  it('refuses files that are not cookbook backups, or from a newer version', () => {
    expect(validateBackup({ hello: 'world' }).ok).toBe(false);
    expect(validateBackup('not json at all').ok).toBe(false);
    const newer = validateBackup({ ...backup(), schemaVersion: BACKUP_SCHEMA_VERSION + 1 });
    expect(newer.ok).toBe(false);
    if (!newer.ok) expect(newer.errors.join(' ')).toMatch(/גרסה חדשה/);
    const newerRecipe = validateBackup(backup({ recipes: [{ id: 'rNew00000000000000001', data: recipe('חדש', { schemaVersion: 3 }), madeIt: [], comments: [] }] }));
    expect(newerRecipe.ok).toBe(true);
    if (newerRecipe.ok) expect(newerRecipe.summary.invalidRecipes).toEqual(['חדש']);
  });
  it('flags recipes that would not pass validation, by title, and refuses bad ids', () => {
    const v = validateBackup(backup({ recipes: [{ id: 'rBad000000000000001', data: recipe('', {}), madeIt: [], comments: [] }] }));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.summary.invalidRecipes).toEqual(['(ללא שם)']);
    expect(validateBackup(backup({ recipes: [{ id: '../x', data: recipe('א'), madeIt: [], comments: [] }] })).ok).toBe(false);
  });
});

describe('planning the import into a new family', () => {
  it('keeps ids and labels, drops photos and the trash, originals before versions', () => {
    const v = validateBackup(backup());
    if (!v.ok) throw new Error('invalid');
    const plan = planImport(v.backup);
    expect(plan.familyName).toBe('משפחת כהן');
    expect(plan.kitniyotOnPassover).toBe(true);
    expect(plan.originals.map((r) => r.id)).toEqual(['rChamin0000000000001']);
    expect(plan.versions.map((r) => [r.id, r.parentRecipeId, r.versionLabel])).toEqual([['rChaminV000000000001', 'rChamin0000000000001', 'הגרסה של אמא']]);
    const chamin = plan.originals[0];
    expect(chamin?.content.coverImageId).toBeNull();
    expect(chamin?.content.originalScanIds).toEqual([]);
    expect(chamin?.content.steps[0]?.imageId).toBeNull();
    expect(chamin?.content.story).toBe('סבתא רבקה הכינה את זה בכל שבת');
    expect(chamin?.source).toBeNull();
    expect(plan.optionLists).toEqual([{ listId: 'course', items: [{ id: 'cMain000000000000001', label: 'עיקריות', normLabel: 'עיקריות', order: 1000, systemKey: 'main', archived: false }] }]);
  });
  it('keeps plans, lists and favourites pointing only at restored recipes', () => {
    const v = validateBackup(backup());
    if (!v.ok) throw new Error('invalid');
    const plan = planImport(v.backup);
    expect(plan.plans).toEqual([{ weekId: '2026-W46', version: 1, slots: { friDinner: ['rChamin0000000000001'] } }]);
    // 1113b: a v2 week (every meal) keeps its meal keys; gone recipes are dropped the same way.
    const v2 = validateBackup({ ...backup(), plans: [{ id: '2026-W47', data: { slots: { 'sat_mLnC7hNc4Ye2UbQ56x1a': 'rChamin0000000000001,rGone000000000000001', 'mon_mDnR9kX93pWv1RdSzz34': 'rGone000000000000001' }, schemaVersion: 2 } }] });
    if (!v2.ok) throw new Error('invalid');
    expect(planImport(v2.backup).plans).toEqual([{ weekId: '2026-W47', version: 2, slots: { 'sat_mLnC7hNc4Ye2UbQ56x1a': ['rChamin0000000000001'] } }]);
    expect(plan.shoppingLists[0]?.items[0]).toMatchObject({ name: 'קמח', qty: 2, checked: true, fromRecipeIds: ['rChamin0000000000001'] });
    expect(plan.favorites).toEqual(['rChamin0000000000001']);
  });
  it('a version whose original is missing becomes an original', () => {
    const b = backup();
    const v = validateBackup({ ...b, recipes: b.recipes.slice(1, 2) });
    if (!v.ok) throw new Error('invalid');
    const plan = planImport(v.backup);
    expect(plan.versions).toEqual([]);
    expect(plan.originals[0]?.parentRecipeId).toBeNull();
  });
});
