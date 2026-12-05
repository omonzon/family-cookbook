import type { User } from 'firebase/auth';
import { collection, deleteDoc, doc, getDoc, getDocsFromServer, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { db as defaultDb } from '../firebase/db';
import { labelKey } from '../model/normalize';
import { ORDER_STEP, type OptionItem } from '../model/options';
import { imageIdsOf, isValidSharedPublicId, type Recipe, type RecipeContent } from '../model/recipe';
import { prepareContent } from '../model/recipeSchema';
import { buildTransferRecipe } from '../model/transferSchema';
import { addOption, readAllOptions } from '../options/api';
import type { OptionLists } from '../options/hooks';
import { writeCachedOptions } from '../pwa/localSnapshot';
import { startCreateRecipe } from '../recipes/api';
import { attributedSource, remapContent } from './save';

/** Maps a Cloudinary `public_id` to a valid single-segment Firestore document id. */
export function sharedImageRefId(publicId: string): string {
  return publicId.replace(/\//g, '__');
}

function familiesOf(snap: { exists(): boolean; data(): Record<string, unknown> | undefined }): string[] {
  const list = snap.exists() ? snap.data()?.families : undefined;
  return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string') : [];
}

function isPermissionDenied(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'permission-denied';
}

/**
 * Registers every valid shared recipe photo in `sharedImageRefs/{refId}` so the Worker and
 * `purgeRecipe` know which family books still point to the same Cloudinary asset.
 * `familyIds[0]` is the source book of the copy. The Rules accept only a write that adds books the
 * writer is a member of (the source book, read with any role, and the target book they edit), and
 * (F1) only on the word of the list's first book: one the writer belongs to that is already listed
 * or is the photo's origin. So the source goes first, the other listed books keep their places, the
 * new ones follow, and a ref that already lists them all is left alone.
 * Returns the photos the Rules refused (an old copy whose book no ref lists); any other failure throws.
 */
export async function registerSharedImagesIn(
  db: Firestore,
  publicIds: readonly string[],
  familyIds: readonly string[],
): Promise<string[]> {
  const validIds = [...new Set(publicIds.filter(isValidSharedPublicId))];
  const uniqueFamilies = [...new Set(familyIds.filter(Boolean))];
  const refused: string[] = [];
  const source = uniqueFamilies[0];
  if (validIds.length === 0 || source === undefined) return refused;

  for (const publicId of validIds) {
    const ref = doc(db, 'sharedImageRefs', sharedImageRefId(publicId));
    const existingFamilies = familiesOf(await getDoc(ref));
    const added = uniqueFamilies.filter((f) => !existingFamilies.includes(f));
    if (added.length === 0) continue;
    const families = [source, ...existingFamilies.filter((f) => f !== source), ...added.filter((f) => f !== source)];
    try {
      await setDoc(ref, { publicId, families, updatedAt: serverTimestamp() });
    } catch (e) {
      if (!isPermissionDenied(e)) throw e;
      refused.push(publicId);
    }
  }
  return refused;
}

/** Whether a stored recipe (raw Firestore data) shows `publicId` as its cover, a step photo or a scan. */
function recipeUsesPhoto(data: Record<string, unknown> | undefined, publicId: string): boolean {
  if (!data) return false;
  if (data.coverImageId === publicId) return true;
  if (Array.isArray(data.originalScanIds) && data.originalScanIds.includes(publicId)) return true;
  return Array.isArray(data.steps) && data.steps.some((s) => typeof s === 'object' && s !== null && (s as { imageId?: unknown }).imageId === publicId);
}

/**
 * F2: the ref lists books, not recipes. Whether another recipe of `familyId` (the trash included,
 * since it can be restored) still shows the photo, read from the server. `exceptRecipeId` is the
 * recipe letting the photo go (purged, or saved without it), whose server copy may still lag.
 */
async function otherRecipeUses(db: Firestore, familyId: string, publicId: string, exceptRecipeId?: string): Promise<boolean> {
  const snap = await getDocsFromServer(collection(db, 'families', familyId, 'recipes'));
  return snap.docs.some((d) => d.id !== exceptRecipeId && recipeUsesPhoto(d.data(), publicId));
}

/**
 * Removes `familyId` from a shared image's reference list. Returns `true` only when no other
 * family book still references the image (safe to destroy in Cloudinary); returns `false` when
 * another book, or another recipe of this book, still points to it.
 */
export async function releaseSharedImageIn(db: Firestore, publicId: string, familyId: string, exceptRecipeId?: string): Promise<boolean> {
  const ref = doc(db, 'sharedImageRefs', sharedImageRefId(publicId));
  const snap = await getDoc(ref);
  if (!snap.exists()) return true;
  const existingFamilies = familiesOf(snap);
  // Not listed: nothing to remove (the Rules refuse a no-op write); the photo is free only if no book is left.
  if (!existingFamilies.includes(familyId)) return existingFamilies.length === 0;
  // Another recipe of this book still shows it: the book stays listed and the photo stays.
  if (await otherRecipeUses(db, familyId, publicId, exceptRecipeId)) return false;
  const remaining = existingFamilies.filter((f) => f !== familyId);
  if (remaining.length > 0) {
    await setDoc(ref, { publicId, families: remaining, updatedAt: serverTimestamp() });
    return false;
  }
  await deleteDoc(ref);
  return true;
}

/**
 * What purge and the recipe editor ask before destroying a photo in Cloudinary: releases this book's
 * use of it and says whether no book is left. Any failure (offline, a Rules refusal) answers `false`,
 * so the photo is kept when unsure; the Worker checks the ref again before destroying.
 */
export function mayDestroyAfterRelease(db: Firestore, publicId: string, familyId: string, exceptRecipeId?: string): Promise<boolean> {
  return releaseSharedImageIn(db, publicId, familyId, exceptRecipeId).catch(() => false);
}

/** The content without the given photos (cover, step photos and scans set to none). */
function withoutPhotos(c: RecipeContent, drop: ReadonlySet<string>): RecipeContent {
  const keep = (id: string | null) => (id !== null && drop.has(id) ? null : id);
  return {
    ...c,
    coverImageId: keep(c.coverImageId),
    originalScanIds: c.originalScanIds.filter((id) => !drop.has(id)),
    steps: c.steps.map((s) => ({ ...s, imageId: keep(s.imageId) })),
  };
}

/**
 * Directly copies recipes into another family book owned or edited by the same user, using
 * Copy-on-Write image references instead of duplicating Cloudinary assets.
 */
export async function copyRecipesToMyFamilyIn(
  db: Firestore,
  user: User,
  fromFamily: { id: string; name: string },
  toFamilyId: string,
  recipes: readonly Recipe[],
  fromOptions: OptionLists,
  toOptions: OptionLists,
): Promise<{ copied: number; skipped: number; photosDropped: number }> {
  let copied = 0;
  let skipped = 0;
  let photosDropped = 0;
  const units: OptionItem[] = [...(toOptions.unit ?? [])];
  let maxOrder = units.reduce((m, u) => Math.max(m, u.order), 0);

  for (const r of recipes) {
    const built = buildTransferRecipe(r, fromOptions, { includeStory: true });
    let mapped = remapContent(built, { ...toOptions, unit: units });

    if (mapped.missingUnits.length > 0) {
      for (const u of mapped.missingUnits) {
        const trimmed = u.label.trim();
        if (!trimmed) continue;
        try {
          maxOrder += ORDER_STEP;
          const id = await addOption(toFamilyId, 'unit', trimmed, maxOrder);
          units.push({ id, label: trimmed, normLabel: labelKey(trimmed), order: maxOrder, systemKey: null, archived: false });
        } catch {
          // Leave unitId null if creating the missing unit fails.
        }
      }
      mapped = remapContent(built, { ...toOptions, unit: units });
      writeCachedOptions(toFamilyId, { ...toOptions, unit: units });
    }

    const content: RecipeContent = {
      ...mapped.content,
      coverImageId: r.coverImageId,
      steps: mapped.content.steps.map((st, idx) => ({ ...st, imageId: st.imageId ?? r.steps[idx]?.imageId ?? null })),
    };

    let valid: RecipeContent;
    try {
      valid = prepareContent(content, toFamilyId, { allowSharedImages: true });
    } catch {
      skipped += 1;
      continue;
    }

    const imageIds = imageIdsOf(valid);
    if (imageIds.length > 0) {
      const refused = await registerSharedImagesIn(db, imageIds, [fromFamily.id, toFamilyId]);
      if (refused.length > 0) {
        // The Rules would refuse the recipe with these photos too (S11): copy it without them.
        photosDropped += refused.length;
        valid = withoutPhotos(valid, new Set(refused));
      }
    }

    await startCreateRecipe(
      user,
      toFamilyId,
      valid,
      attributedSource(built.source, {
        fromName: user.displayName ?? '',
        fromEmail: user.email ?? '',
        fromFamilyName: fromFamily.name,
      }),
    ).done;
    copied += 1;
  }

  return { copied, skipped, photosDropped };
}

/** Loads the target book's option lists and copies the given recipes directly into it. */
export async function copyRecipesToMyFamily(
  user: User,
  fromFamily: { id: string; name: string },
  toFamilyId: string,
  recipes: readonly Recipe[],
  fromOptions: OptionLists,
): Promise<{ copied: number; skipped: number; photosDropped: number }> {
  const toOptions = await readAllOptions(toFamilyId);
  return copyRecipesToMyFamilyIn(defaultDb, user, fromFamily, toFamilyId, recipes, fromOptions, toOptions);
}
