import type { User } from 'firebase/auth';
import { Timestamp, collection, doc, getDocFromCache, getDocFromServer, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { entriesOf } from '../community/api';
import { ratingRefsOf } from '../stars/api';
import { db } from '../firebase/db';
import { idToken, photoConfig } from '../images/config';
import { destroyImage } from '../images/upload';
import { sanitizeLayout, type RecipeLayout } from '../model/layout';
import { LIMITS, MANUAL_SOURCE, RECIPE_SCHEMA_VERSION, buildSearchText, contentOf, imageIdsOf, parseRecipe, type Recipe, type RecipeContent, type Source } from '../model/recipe';
import { contentForVersion } from '../versions/diff';
import { keepStoredProfile, splitRatings, type RecipeRatings } from './ratings';
import { CreateNotConfirmedError, awaitsServerTimes, settledRecipe } from './saveOrchestrator';

// Writes take content that is already valid: the editor runs prepareContent (src/model/
// recipeSchema.ts, Zod) first, and trash/restore re-write what was stored. The rules check again.

export const recipesRef = (f: string) => collection(db, 'families', f, 'recipes');
export const recipeRef = (f: string, id: string) => doc(db, 'families', f, 'recipes', id);

/**
 * A stored server time, ready to be written back. A recipe served from the local snapshot cache
 * (src/pwa/localSnapshot.ts, JSON in localStorage) carries Firestore Timestamps as plain
 * {seconds, nanoseconds} maps; written as such they no longer equal the stored value, and the
 * rules refuse the save. Anything else (a Timestamp, null) passes through unchanged.
 */
export function storedTime(v: unknown): unknown {
  if (v instanceof Timestamp || v === null || typeof v !== 'object') return v;
  const { seconds, nanoseconds } = v as { seconds?: unknown; nanoseconds?: unknown };
  return typeof seconds === 'number' && typeof nanoseconds === 'number' ? new Timestamp(seconds, nanoseconds) : v;
}

/** The stored source, with its import time restored (the rules compare the source exactly). */
function storedSource(s: Source): Source {
  return s.importedAt === null ? s : { ...s, importedAt: storedTime(s.importedAt) };
}

/**
 * `layout`: undefined keeps the stored one (content edits, trash, restore), cleaned of references
 * to steps or photos the content no longer has; a value replaces it (the page editor).
 */
function body(user: User, content: RecipeContent, existing: Recipe | null, layout?: RecipeLayout | null, source?: Source, versionLabel?: string) {
  const kept = layout === undefined ? (existing?.layout ?? null) : layout;
  const finalLayout = kept ? sanitizeLayout(kept, content) : null;
  // Phase 7: kept on every save; written as '' when cleared (the rules compare it with the stored one).
  const label = (versionLabel ?? existing?.versionLabel ?? '').trim().slice(0, LIMITS.versionLabel);
  return {
    ...content,
    ...(finalLayout ? { layout: finalLayout } : {}),
    // A version keeps pointing at its original on every later save (the rules compare it).
    ...(existing?.parentRecipeId ? { parentRecipeId: existing.parentRecipeId } : {}),
    ...(label || versionLabel !== undefined ? { versionLabel: label } : {}),
    // The source is set once (an import sets it; the rules keep it unchanged afterwards).
    source: existing ? storedSource(existing.source) : (source ?? MANUAL_SOURCE),
    searchText: buildSearchText(content),
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
    schemaVersion: RECIPE_SCHEMA_VERSION,
  };
}

/** What an import knows about its source; the save adds who imported it and when. */
export type ImportedSource = Omit<Source, 'importedAt' | 'importedBy'>;

/**
 * `parentRecipeId` (Phase 6): the new recipe is a version of that one ("save as a new version").
 * The original is never written; the link is set once and the rules keep it unchanged.
 */
export async function createRecipe(
  user: User,
  familyId: string,
  content: RecipeContent,
  imported?: ImportedSource,
  parentRecipeId?: string,
  versionLabel?: string,
): Promise<string> {
  const started = startCreateRecipe(user, familyId, content, imported, parentRecipeId, versionLabel);
  await started.done;
  return started.id;
}

/**
 * UX C3: starts the create and returns its id at once (a client-generated document id); `done`
 * settles when the server has answered. Firestore's local cache shows the recipe straight away,
 * so the editor can open the new page without waiting for `done`.
 */
export function startCreateRecipe(
  user: User,
  familyId: string,
  content: RecipeContent,
  imported?: ImportedSource,
  parentRecipeId?: string,
  versionLabel?: string,
  /** A document id made ahead with `newRecipeId` (the editor stores it in the draft before the write starts). */
  id?: string,
): { id: string; done: Promise<void> } {
  const ref = id ? recipeRef(familyId, id) : doc(recipesRef(familyId));
  const source: Source | undefined = imported ? { ...imported, importedAt: serverTimestamp(), importedBy: user.uid } : undefined;
  // The ratings profile and the nutrition extras never ride in a create (the rules' budget, ./ratings.ts):
  // the create writes the rest, and a ratings-only write (version 2) is queued right behind it.
  const { base, ratings } = splitRatings(content);
  const created = setDoc(ref, {
    ...body(user, base, null, undefined, source, versionLabel || undefined),
    ...(parentRecipeId ? { parentRecipeId } : {}),
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    version: 1,
    deletedAt: null,
    deletedBy: null,
  });
  if (!ratings) return { id: ref.id, done: created };
  // Never fails the save: the recipe is there either way, only without its ratings (they can be estimated again).
  const followed = updateDoc(ref, ratingsBody(user, ratings, 2)).catch((e: unknown) => {
    console.warn(JSON.stringify({ stage: 'ratings-after-create', code: (e as { code?: unknown } | null)?.code ?? 'unknown' }));
  });
  return { id: ref.id, done: Promise.all([created, followed]).then(() => undefined) };
}

function ratingsBody(user: User, ratings: RecipeRatings, version: number) {
  return { ...ratings, version, updatedBy: user.uid, updatedAt: serverTimestamp() };
}

/**
 * Saves only the ratings (the profile and/or the whole nutrition map, extras included) as one version up:
 * a person setting a rating by hand, an AI estimate (src/recipes/profileRecompute.ts) or "חשב מחדש". The
 * rules check such a write on its own (firestore.rules → ratingsOnly), so it fits the budget whatever the
 * recipe holds. Never put a changed profile into a full save (saveRecipe) of a large recipe: that write may
 * exceed the rules' budget. `baseVersion` as for saveRecipe (a stale copy is refused).
 */
export function saveRecipeRatings(user: User, familyId: string, existing: Recipe, ratings: RecipeRatings, baseVersion: number): Promise<void> {
  return updateDoc(recipeRef(familyId, existing.id), ratingsBody(user, ratings, baseVersion + 1));
}

/**
 * The editor's save of an existing recipe. Ratings a person changed (the profile in `content`) never ride in the
 * full write (the rules' budget, see saveRecipeRatings): the full save carries the stored profile unchanged, and
 * the new one follows at once as a ratings-only write (version + 2), issued in the same tick so the two apply in
 * order (ratingsVersionsAdded says how many versions that is, for the editor's conflict check).
 */
export function saveRecipeWithRatings(user: User, familyId: string, existing: Recipe, content: RecipeContent, baseVersion: number, layout?: RecipeLayout | null): Promise<void> {
  const { content: full, changed } = keepStoredProfile(existing.profile, content);
  const write = (r: Recipe): Promise<void> => {
    const main = writeRecipe(user, familyId, r, full, baseVersion, 'none', layout);
    if (!changed) return main;
    return Promise.all([main, saveRecipeRatings(user, familyId, r, { profile: changed }, baseVersion + 1)]).then(() => undefined);
  };
  return awaitsServerTimes(existing) ? settled(familyId, existing).then(write) : write(existing);
}

/** A fresh document id for a recipe of this family (client-made, like `doc()` does it). */
export const newRecipeId = (familyId: string): string => doc(recipesRef(familyId)).id;

/**
 * The server's copy of a recipe's content (UX C2): null when the server has none; rejects when it can't be
 * reached. A snapshot with `hasPendingWrites` is the device's own unconfirmed write laid over the server's
 * answer (getDocFromServer applies local writes): that is not the server having it, so it counts as null.
 */
export async function fetchServerContent(familyId: string, id: string): Promise<RecipeContent | null> {
  const snap = await getDocFromServer(recipeRef(familyId, id));
  return snap.exists() && !snap.metadata.hasPendingWrites ? contentOf(parseRecipe(id, snap.data())) : null;
}

/**
 * Does the server hold this recipe, created by `uid` (at any version by now)? For a bulk save that was told a write
 * failed (IMPORT_PLAN F6): the database's client can blame the wrong write when another one in the same stream is
 * refused, so the server is asked before a failure is believed. A recipe with a write of this device still on its
 * way, or a server that cannot be reached, is "no".
 */
export async function recipeLanded(familyId: string, id: string, uid: string): Promise<boolean> {
  try {
    const snap = await getDocFromServer(recipeRef(familyId, id));
    if (!snap.exists() || snap.metadata.hasPendingWrites) return false;
    // Created by this person: whatever its version is by now (someone may have edited it since).
    return snap.data().createdBy === uid;
  } catch {
    return false;
  }
}

/**
 * The recipe once the server has confirmed every write of it this device sent (CI 43589050351: an
 * edit of a just-created recipe needs the create's server times). Resolves with the confirmed copy,
 * null when the server refused the create (the local copy is gone); rejects with
 * CreateNotConfirmedError after `timeoutMs` (a slow or lost connection), or with the listener's error.
 */
export function confirmedRecipe(familyId: string, id: string, timeoutMs = 20_000): Promise<Recipe | null> {
  return new Promise((resolve, reject) => {
    let stop: (() => void) | null = null;
    let settled = false;
    const finish = (then: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      stop?.();
      then();
    };
    const timer = window.setTimeout(() => finish(() => reject(new CreateNotConfirmedError())), timeoutMs);
    stop = onSnapshot(
      recipeRef(familyId, id),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        finish(() => resolve(snap.exists() ? parseRecipe(id, snap.data()) : null));
      },
      (e) => finish(() => reject(e)),
    );
    if (settled) stop();
  });
}

/** The recipe a write builds on: the server-confirmed copy of one whose create is still on its way (see awaitsServerTimes). */
function settled(familyId: string, r: Recipe): Promise<Recipe> {
  return settledRecipe(r, () => confirmedRecipe(familyId, r.id));
}

/** Is the recipe in the device's cache (a write that is on its way counts)? */
export async function recipeInLocalCache(familyId: string, id: string): Promise<boolean> {
  try {
    return (await getDocFromCache(recipeRef(familyId, id))).exists();
  } catch {
    return false;
  }
}

/**
 * Saves a full new version. `baseVersion` is the version the editor started from: the rules only
 * accept baseVersion + 1, so if someone else saved in between, this write is rejected.
 */
export function saveRecipe(
  user: User,
  familyId: string,
  existing: Recipe,
  content: RecipeContent,
  baseVersion: number,
  trash: 'none' | 'trash' = 'none',
  layout?: RecipeLayout | null,
): Promise<void> {
  // A recipe created a moment ago (the server hasn't confirmed it): wait for its server times first.
  // Only then: in the normal case the write starts now, so the local cache shows it straight away.
  if (awaitsServerTimes(existing)) {
    return settled(familyId, existing).then((r) => writeRecipe(user, familyId, r, content, baseVersion, trash, layout));
  }
  return writeRecipe(user, familyId, existing, content, baseVersion, trash, layout);
}

function writeRecipe(user: User, familyId: string, existing: Recipe, content: RecipeContent, baseVersion: number, trash: 'none' | 'trash', layout?: RecipeLayout | null): Promise<void> {
  return setDoc(recipeRef(familyId, existing.id), {
    ...body(user, content, existing, layout),
    createdBy: existing.createdBy,
    createdAt: storedTime(existing.createdAtRaw),
    version: baseVersion + 1,
    deletedAt: trash === 'trash' ? serverTimestamp() : null,
    deletedBy: trash === 'trash' ? user.uid : null,
  });
}

/** Moves to the trash (a full write, so Phase 1 stubs are upgraded on the way). */
export function trashRecipe(user: User, familyId: string, r: Recipe): Promise<void> {
  const content = r.title.trim() ? contentOf(r) : { ...contentOf(r), title: 'ללא שם' };
  return saveRecipe(user, familyId, r, content, r.version, 'trash');
}

export function restoreRecipe(user: User, familyId: string, r: Recipe): Promise<void> {
  return saveRecipe(user, familyId, r, contentOf(r), r.version, 'none');
}

/**
 * Deletes for good, with its "הכנתי את זה" entries, comments and star ratings in the same batch (the rules let
 * an editor remove others' entries only together with the recipe), then destroys the photos in
 * Cloudinary (best effort).
 */
export async function purgeRecipe(familyId: string, r: Recipe): Promise<void> {
  const [entries, ratings] = await Promise.all([
    entriesOf(familyId, r.id).catch(() => ({ madeIt: [], comments: [] })),
    ratingRefsOf(familyId, r.id).catch(() => []),
  ]);
  const b = writeBatch(db);
  b.delete(recipeRef(familyId, r.id));
  const madeIt = entries.madeIt.slice(0, 240);
  const comments = entries.comments.slice(0, 240);
  for (const m of madeIt) b.delete(doc(db, 'families', familyId, 'recipes', r.id, 'madeIt', m.id));
  for (const c of comments) b.delete(doc(db, 'families', familyId, 'recipes', r.id, 'comments', c.id));
  // Star ratings (one per member) go with the recipe too; any beyond the batch's 500 writes follow
  // in their own batches (the rules let an editor remove them once the recipe is gone).
  const room = 500 - 1 - madeIt.length - comments.length;
  for (const ref of ratings.slice(0, room)) b.delete(ref);
  await b.commit();
  for (let i = room; i < ratings.length; i += 500) {
    const more = writeBatch(db);
    for (const ref of ratings.slice(i, i + 500)) more.delete(ref);
    await more.commit();
  }
  if (!photoConfig) return;
  const { mayDestroyAfterRelease } = await import('../transfers/directCopy');
  const photos = [...new Set([...imageIdsOf(r), ...entries.madeIt.map((m) => m.imageId).filter((x): x is string => !!x)])];
  for (const publicId of photos) {
    // When the shared-photo check fails, the photo is kept (another book may still show it).
    const shouldDestroy = await mayDestroyAfterRelease(db, publicId, familyId, r.id);
    if (shouldDestroy) {
      const ownerFamilyId = publicId.startsWith('families/') ? (publicId.split('/')[1] || familyId) : familyId;
      void destroyImage(photoConfig.workerUrl, idToken, ownerFamilyId, publicId).catch(() => {});
    }
  }
}

/**
 * "Create a version" (Phase 7): a copy without photos, linked to `parentId`: the group's original
 * while it still exists (versions of a version point at the same original, so a group stays one
 * level deep; the rules require the parent to exist). Returns the new id.
 */
export function createVersion(user: User, familyId: string, from: Recipe, parentId: string, label: string, title: string): Promise<string> {
  const content = { ...contentForVersion(from), title: title.trim().slice(0, LIMITS.title) || from.title };
  return createRecipe(user, familyId, content, undefined, parentId, label);
}

/** Renames a version (a full write with version + 1, like every recipe save). */
export function setVersionLabel(user: User, familyId: string, r: Recipe, label: string): Promise<void> {
  if (awaitsServerTimes(r)) return settled(familyId, r).then((s) => writeVersionLabel(user, familyId, s, label));
  return writeVersionLabel(user, familyId, r, label);
}

function writeVersionLabel(user: User, familyId: string, r: Recipe, label: string): Promise<void> {
  return setDoc(recipeRef(familyId, r.id), {
    ...body(user, contentOf(r), r, undefined, undefined, label),
    createdBy: r.createdBy,
    createdAt: storedTime(r.createdAtRaw),
    version: r.version + 1,
    deletedAt: null,
    deletedBy: null,
  });
}

/** Saves a new page layout (the page editor). Content is written back unchanged. */
export function saveLayout(user: User, familyId: string, existing: Recipe, layout: RecipeLayout, baseVersion: number): Promise<void> {
  return saveRecipe(user, familyId, existing, contentOf(existing), baseVersion, 'none', layout);
}
