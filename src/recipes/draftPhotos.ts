import { imageIdsOf, type RecipeContent } from '../model/recipe';
import { clearDraftIf, loadDraft, type EditorDraft } from './editorDraft';
import type { RecipeForm } from './editorForm';

// Fable final review L8: choosing "מחיקת הטיוטה" throws away an old session's unsaved form. The photos that session
// uploaded (a cover, step photos, scan pages) are in Cloudinary but in no recipe, so they go too, best effort.
// Never anything a saved recipe references, never another family's folder, never a path that is not one of ours.

/** The photo ids a draft's form refers to that the stored recipe does not (`keep`), under `families/<familyId>/`. */
export function orphanPhotoIds(form: Pick<RecipeForm, 'coverImageId' | 'originalScanIds' | 'steps'>, familyId: string, keep: readonly string[]): string[] {
  const folder = `families/${familyId}/`;
  const kept = new Set(keep);
  const ids = [form.coverImageId, ...form.originalScanIds, ...form.steps.map((s) => s.imageId)];
  const own = ids.filter((id): id is string => typeof id === 'string' && id.startsWith(folder) && id.length > folder.length && !id.includes('..') && !kept.has(id));
  return [...new Set(own)].sort();
}

/**
 * Destroys the draft's orphan photos through `destroy` (the Worker call, injected). `canDestroy` is a last
 * look before anything goes: it resolves false when the draft's recipe may be saved after all (a new
 * recipe's draft whose save reached the server), and a rejection (offline) counts as "do not". A failure on
 * one photo does not stop the rest and nothing throws. Returns the ids it tried.
 */
export async function destroyDiscardedDraftPhotos(
  form: Pick<RecipeForm, 'coverImageId' | 'originalScanIds' | 'steps'>,
  familyId: string,
  keep: readonly string[],
  destroy: (id: string) => Promise<unknown>,
  canDestroy?: () => Promise<boolean>,
): Promise<string[]> {
  const ids = orphanPhotoIds(form, familyId, keep);
  if (ids.length === 0) return [];
  if (canDestroy) {
    try {
      if (!(await canDestroy())) return [];
    } catch {
      return [];
    }
  }
  await Promise.all(ids.map((id) => Promise.resolve().then(() => destroy(id)).catch(() => {})));
  return ids;
}

export interface DiscardDeps {
  uid: string;
  familyId: string;
  /** Where the offered draft was found (see editorDraft.ts `draftKey`). */
  slot: string | null;
  offered: EditorDraft;
  /** Every recipe the book has loaded (the trash too): none of their photos is ever destroyed. */
  recipes: readonly Pick<RecipeContent, 'coverImageId' | 'originalScanIds' | 'steps'>[];
  /** The Worker call; absent when the book has no photo service. */
  destroy?: (id: string) => Promise<unknown>;
  /** Does the server have the recipe a draft with a save id was saved as? A failed answer counts as yes. */
  serverHas?: (recipeId: string) => Promise<boolean>;
  now?: number;
}

/**
 * Fable fix-release review F1: "מחיקת הטיוטה". The draft is removed only if it is still the very one that was offered
 * (another tab may have continued it, saved it, or typed a newer one under the same key); its photos are destroyed
 * only in that case too, and never one that any loaded recipe uses (a save whose draft could not be moved, because
 * the storage was full, leaves a stale draft whose photos belong to a saved recipe). Returns the ids it tried.
 */
export function discardOfferedDraft(d: DiscardDeps): Promise<string[]> {
  const ours = loadDraft(d.uid, d.familyId, d.slot, d.now)?.savedAt === d.offered.savedAt;
  clearDraftIf(d.uid, d.familyId, d.slot, d.offered.savedAt);
  if (!d.destroy || !ours) return Promise.resolve([]);
  const pendingId = d.offered.pendingId;
  const serverHas = d.serverHas;
  return destroyDiscardedDraftPhotos(
    d.offered.form,
    d.familyId,
    d.recipes.flatMap((r) => imageIdsOf(r)),
    d.destroy,
    pendingId && serverHas ? async () => !(await serverHas(pendingId)) : undefined,
  );
}
