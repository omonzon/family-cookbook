import { ID_RE, KASHRUT, LIMITS, MAX_SCANS, PASSOVER } from '../model/recipe';
import { z } from '../model/z';
import type { RecipeContent } from '../model/recipe';
import { DRAFT_MAX_AGE_MS, EDITOR_DRAFT_PREFIX } from './editorDraftKey';
import type { RecipeForm } from './editorForm';

// UX C2: the recipe editor's unsaved form, kept in localStorage so a killed tab doesn't lose it.
// It is the person's own text on a possibly shared device: the key carries their uid, an invalid
// or old value is discarded, and sign-out removes every one (clearEditorDrafts, auth/deviceData.ts).
// Photos are referenced by id (already uploaded); no image bytes are stored.

export { DRAFT_MAX_AGE_MS };
/** Far beyond any recipe (the form's own limits come to about 200 KB): a bigger value isn't ours. */
const MAX_RAW_CHARS = 600_000;

export interface EditorDraft {
  form: RecipeForm;
  /** ms since the epoch */
  savedAt: number;
  /** The recipe's version the editor was started from (0 for a new recipe). */
  baseVersion: number;
  /** A new recipe's client-made id, set when it was saved: the editor can tell that save went through. */
  pendingId?: string;
}

const Id = z.string().regex(ID_RE);
const Tags = z.array(z.string().max(128)).max(200);
const Item = z.object({
  id: Id,
  qtyText: z.string().max(40),
  unitId: z.string().max(128).nullable(),
  name: z.string().max(LIMITS.ingredientName),
  note: z.string().max(LIMITS.ingredientNote),
  optional: z.boolean().optional(),
});
const DraftSchema = z.object({
  form: z.object({
    title: z.string().max(LIMITS.title),
    story: z.string().max(LIMITS.story),
    fromPerson: z.string().max(LIMITS.fromPerson),
    servings: z.string().max(12),
    prepMin: z.string().max(12),
    cookMin: z.string().max(12),
    kashrut: z.enum(KASHRUT).nullable(),
    groups: z.array(z.object({ id: Id, title: z.string().max(LIMITS.groupTitle), items: z.array(Item).max(LIMITS.ingredients) })).max(LIMITS.groups),
    steps: z
      .array(z.object({ id: Id, text: z.string().max(LIMITS.stepText), timerMin: z.string().max(12), imageId: z.string().max(300).nullable() }))
      .max(LIMITS.steps),
    dietIds: Tags,
    occasionIds: Tags,
    courseIds: Tags,
    mainIngredientIds: Tags,
    cuisineIds: Tags,
    shabbatKeepWarm: z.boolean(),
    makeAhead: z.boolean(),
    servedCold: z.boolean(),
    passover: z.enum(PASSOVER).nullable(),
    coverImageId: z.string().max(300).nullable(),
    originalScanIds: z.array(z.string().max(300)).max(MAX_SCANS),
  }),
  savedAt: z.number().finite(),
  baseVersion: z.number().int().min(0).max(1_000_000_000),
  pendingId: Id.optional(),
});

export const draftKey = (uid: string, familyId: string, recipeId: string | null): string => `${EDITOR_DRAFT_PREFIX}${uid}.${familyId}.${recipeId ?? 'new'}`;

/**
 * Fable final review M2: a new recipe whose save has started keeps its draft under a key of its own,
 * `new.<pendingId>`, so the next new recipe (key `new`) neither overwrites it nor gets offered in
 * its place if the server refuses the first. Used as the `recipeId` argument of the functions here.
 */
export const pendingDraftSlot = (pendingId: string): string => `new.${pendingId}`;

/** The valid pending drafts of this person in this family, as `{ slot, draft }` (slot for `loadDraft` and friends). */
export function listPendingDrafts(uid: string, familyId: string, now: number = Date.now()): { slot: string; draft: EditorDraft }[] {
  const prefix = `${EDITOR_DRAFT_PREFIX}${uid}.${familyId}.new.`;
  const slots: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix) && k.length > prefix.length) slots.push(k.slice(prefix.length - 4)); // "new.<id>"
    }
  } catch {
    return [];
  }
  const out: { slot: string; draft: EditorDraft }[] = [];
  for (const slot of slots) {
    const draft = loadDraft(uid, familyId, slot, now);
    // With or without a save id: a draft typed in an editor opened on a failed save's key (after "מחיקת הטיוטה")
    // is autosaved there without one, and `decideDraft` judges such a draft by its content.
    if (draft) out.push({ slot, draft });
  }
  return out;
}

/**
 * Stores the form. A full disk or blocked storage is ignored (the draft is a convenience), and
 * the result says so: false = nothing was kept, so nothing can be promised about it.
 */
export function saveDraft(
  uid: string,
  familyId: string,
  recipeId: string | null,
  form: RecipeForm,
  baseVersion: number,
  now: number = Date.now(),
  pendingId?: string,
): boolean {
  try {
    const value: EditorDraft = { form, savedAt: now, baseVersion, ...(pendingId ? { pendingId } : {}) };
    localStorage.setItem(draftKey(uid, familyId, recipeId), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes the draft only if it is still the one saved at `savedAt`. Every new recipe's draft has
 * the same key, so a save whose confirmation arrives late must not clear a newer draft.
 */
export function clearDraftIf(uid: string, familyId: string, recipeId: string | null, savedAt: number): void {
  try {
    const raw = localStorage.getItem(draftKey(uid, familyId, recipeId));
    if (raw === null) return;
    const stored = (JSON.parse(raw) as { savedAt?: unknown } | null)?.savedAt;
    if (stored === savedAt) localStorage.removeItem(draftKey(uid, familyId, recipeId));
  } catch {
    /* not JSON, or storage blocked: leave it */
  }
}

/** A recipe's content without its generated ids: what two copies of the same recipe have in common. */
export function contentFingerprint(c: RecipeContent): string {
  return JSON.stringify({
    ...c,
    // An untitled group with no ingredients is the editor's blank starter group, not content.
    ingredientGroups: c.ingredientGroups.filter((g) => g.title.trim() !== '' || g.items.length > 0).map((g) => ({ title: g.title, items: g.items.map(({ qty, unitId, name, note, optional }) => ({ qty, unitId, name, note, optional: optional === true })) })),
    steps: c.steps.map((s) => ({ text: s.text, timerSec: s.timerSec, imageId: s.imageId })),
  });
}

export function clearDraft(uid: string, familyId: string, recipeId: string | null): void {
  try {
    localStorage.removeItem(draftKey(uid, familyId, recipeId));
  } catch {
    /* ignore */
  }
}

/** The stored draft, or null. Anything invalid, too big, from the future or older than 14 days is removed. */
export function loadDraft(uid: string, familyId: string, recipeId: string | null, now: number = Date.now()): EditorDraft | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(draftKey(uid, familyId, recipeId));
  } catch {
    return null;
  }
  if (raw === null) return null;
  let draft: EditorDraft | null = null;
  if (raw.length <= MAX_RAW_CHARS) {
    try {
      const parsed = DraftSchema.safeParse(JSON.parse(raw));
      if (parsed.success && parsed.data.savedAt <= now + 60_000 && now - parsed.data.savedAt <= DRAFT_MAX_AGE_MS) draft = parsed.data as EditorDraft;
    } catch {
      /* not JSON */
    }
  }
  if (!draft) clearDraft(uid, familyId, recipeId);
  return draft;
}

/** The form's content without its generated ids: two untouched new recipes are the same form. */
export function formFingerprint(f: RecipeForm): string {
  return JSON.stringify({
    ...f,
    groups: f.groups.map((g) => ({ title: g.title, items: g.items.map((i) => ({ qtyText: i.qtyText, unitId: i.unitId, name: i.name, note: i.note, optional: i.optional === true })) })),
    steps: f.steps.map((s) => ({ text: s.text, timerMin: s.timerMin, imageId: s.imageId })),
  });
}
