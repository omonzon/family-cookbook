import type { User } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, serverTimestamp, writeBatch, type WriteBatch } from 'firebase/firestore';
import { normalizeEmail } from '../auth/service';
import { displayNameOf } from '../families/api';
import { expectBookSwitch } from '../families/bookSwitch';
import { db } from '../firebase/db';
import { LIST_IDS, OPTIONS_SCHEMA_VERSION, seedItems } from '../model/options';
import { MANUAL_SOURCE, RECIPE_SCHEMA_VERSION, buildSearchText, parseRecipe } from '../model/recipe';
import { saveLayout, saveRecipeRatings } from '../recipes/api';
import { hasRatingsToFollow, splitRatings } from '../recipes/ratings';
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, toPlain, type DocDump, type FamilyBackup, type ImportPlan, type PlannedRecipe } from './format';

// Reads a whole family for "ייצוא גיבוי" and writes an ImportPlan into a new family for
// "ייבוא מגיבוי" (Phase 7 item 5). Every write is one the rules accept from the person importing:
// they become the owner and the author of everything; photos and others' entries are not copied.

const dump = (id: string, data: Record<string, unknown>): DocDump => ({ id, data: toPlain(data) as Record<string, unknown> });
async function all(path: string[]): Promise<DocDump[]> {
  const snap = await getDocs(collection(db, path[0] ?? '', ...path.slice(1)));
  return snap.docs.map((d) => dump(d.id, d.data()));
}

/** At most `n` reads in flight (a family with hundreds of recipes has two subcollections each). */
async function pool<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T);
      }
    }),
  );
  return out;
}

export async function exportFamily(familyId: string, uid: string, onProgress?: (done: number, total: number) => void): Promise<FamilyBackup> {
  const f = ['families', familyId];
  const famSnap = await getDoc(doc(db, 'families', familyId));
  const [members, recipes, optionDocs, plans, lists, fav] = await Promise.all([
    all([...f, 'members']),
    all([...f, 'recipes']),
    all([...f, 'options']),
    all([...f, 'plans']),
    all([...f, 'shoppingLists']),
    getDoc(doc(db, 'families', familyId, 'favorites', uid)),
  ]);
  let done = 0;
  const withEntries = await pool(recipes, 6, async (r) => {
    const [madeIt, comments, ratings] = await Promise.all([
      all([...f, 'recipes', r.id, 'madeIt']),
      all([...f, 'recipes', r.id, 'comments']),
      // Star ratings, like "הכנתי את זה": in the file (with the rater's uid), not restored on import.
      all([...f, 'recipes', r.id, 'ratings']),
    ]);
    onProgress?.(++done, recipes.length);
    return { ...r, madeIt, comments, ratings };
  });
  const options = await Promise.all(optionDocs.map(async (o) => ({ ...o, items: await all([...f, 'options', o.id, 'items']) })));
  const shoppingLists = await Promise.all(lists.map(async (l) => ({ ...l, items: await all([...f, 'shoppingLists', l.id, 'items']) })));
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    family: dump(familyId, famSnap.data() ?? {}),
    members,
    recipes: withEntries,
    options,
    plans,
    shoppingLists,
    favorites: fav.exists() ? dump(fav.id, fav.data()) : null,
  };
}

export function downloadJson(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---- import ----

const BATCH = 400;
async function inBatches<T>(items: readonly T[], size: number, add: (b: WriteBatch, item: T) => void): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    const b = writeBatch(db);
    for (const item of items.slice(i, i + size)) add(b, item);
    await b.commit();
  }
}

/**
 * No layout, profile or nutrition extras here: a create with them can exceed the rules' evaluation budget
 * (see below; src/recipes/ratings.ts).
 */
function recipeBody(user: User, r: PlannedRecipe) {
  return {
    ...splitRatings(r.content).base,
    ...(r.parentRecipeId ? { parentRecipeId: r.parentRecipeId } : {}),
    ...(r.versionLabel ? { versionLabel: r.versionLabel } : {}),
    source: r.source ? { ...r.source, importedAt: serverTimestamp(), importedBy: user.uid } : MANUAL_SOURCE,
    searchText: buildSearchText(r.content),
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
    version: 1,
    schemaVersion: RECIPE_SCHEMA_VERSION,
    deletedAt: null,
    deletedBy: null,
  };
}

export type ImportStep = 'family' | 'options' | 'recipes' | 'versions' | 'plans' | 'lists' | 'done';

/** Creates a new family (I am its owner) from the plan. Returns the new family's id. */
export async function importFamily(user: User, plan: ImportPlan, name: string, onStep?: (s: ImportStep) => void): Promise<string> {
  const ref = doc(collection(db, 'families'));
  const f = ref.id;
  // The restore opens this book (lastFamilyId, below) and stays on its page to show "done".
  expectBookSwitch(f);
  onStep?.('family');
  const first = writeBatch(db);
  first.set(ref, { name: name.trim().slice(0, 60) || plan.familyName, ownerUid: user.uid, createdAt: serverTimestamp(), schemaVersion: 1, kitniyotOnPassover: plan.kitniyotOnPassover });
  first.set(doc(db, 'families', f, 'members', user.uid), { uid: user.uid, email: normalizeEmail(user.email ?? ''), displayName: displayNameOf(user), role: 'owner', joinedAt: serverTimestamp() });
  await first.commit();

  // Each option list with its items in one batch: system keys may only be set while seeding.
  onStep?.('options');
  for (const listId of LIST_IDS) {
    const stored = plan.optionLists.find((l) => l.listId === listId);
    const b = writeBatch(db);
    b.set(doc(db, 'families', f, 'options', listId), { seededAt: serverTimestamp(), schemaVersion: OPTIONS_SCHEMA_VERSION });
    if (stored) {
      for (const it of stored.items.slice(0, 450)) {
        const { id, ...data } = it;
        b.set(doc(db, 'families', f, 'options', listId, 'items', id), { ...data, schemaVersion: OPTIONS_SCHEMA_VERSION });
      }
    } else {
      for (const s of seedItems(listId)) b.set(doc(collection(db, 'families', f, 'options', listId, 'items')), s);
    }
    await b.commit();
  }

  // Originals first: a version's parent must already exist when the version is written.
  onStep?.('recipes');
  await inBatches(plan.originals, 50, (b, r) => b.set(doc(db, 'families', f, 'recipes', r.id), recipeBody(user, r)));
  onStep?.('versions');
  await inBatches(plan.versions, 50, (b, r) => b.set(doc(db, 'families', f, 'recipes', r.id), recipeBody(user, r)));
  // Page layouts go in as a second save, exactly like the page editor's (version 2): creating a
  // recipe with an import credit and a layout in one write exceeds the rules' 1000-expression budget.
  const withLayout = [...plan.originals, ...plan.versions].filter((r) => r.layout);
  await pool(withLayout, 4, async (r) => {
    const snap = await getDoc(doc(db, 'families', f, 'recipes', r.id));
    if (snap.exists() && r.layout) await saveLayout(user, f, parseRecipe(snap.id, snap.data()), r.layout, 1);
  });
  // Ratings (the profile and the nutrition extras) last, as a ratings-only write on the stored copy.
  const withRatings = [...plan.originals, ...plan.versions].filter((r) => hasRatingsToFollow(r.content));
  await pool(withRatings, 4, async (r) => {
    const ratings = splitRatings(r.content).ratings;
    const snap = await getDoc(doc(db, 'families', f, 'recipes', r.id));
    if (!snap.exists() || !ratings) return;
    const stored = parseRecipe(snap.id, snap.data());
    await saveRecipeRatings(user, f, stored, ratings, stored.version);
  });

  onStep?.('plans');
  await inBatches(plan.plans, BATCH, (b, p) =>
    b.set(doc(db, 'families', f, 'plans', p.weekId), {
      slots: p.version === 2 ? Object.fromEntries(Object.entries(p.slots).map(([k, list]) => [k, list.join(',')])) : p.slots,
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
      schemaVersion: p.version,
    }),
  );

  onStep?.('lists');
  for (const l of plan.shoppingLists) {
    const b = writeBatch(db);
    b.set(doc(db, 'families', f, 'shoppingLists', l.id), { name: l.name, createdBy: user.uid, createdAt: serverTimestamp(), schemaVersion: 1 });
    for (const it of l.items) {
      const { id, ...data } = it;
      b.set(doc(db, 'families', f, 'shoppingLists', l.id, 'items', id), { ...data, addedBy: user.uid, addedAt: serverTimestamp(), schemaVersion: 1 });
    }
    await b.commit();
  }

  const last = writeBatch(db);
  if (plan.favorites.length) last.set(doc(db, 'families', f, 'favorites', user.uid), { recipeIds: plan.favorites, updatedAt: serverTimestamp(), schemaVersion: 1 });
  last.set(doc(db, 'users', user.uid), { lastFamilyId: f, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
  await last.commit();
  onStep?.('done');
  return f;
}
