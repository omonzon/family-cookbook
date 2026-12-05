// Kept apart from editorDraft.ts (which needs Zod, an editor-chunk dependency): the sign-out
// cleanup in src/auth/deviceData.ts lives in the initial bundle and imports only this file.

/** Every recipe draft in localStorage starts with this: `cookbook.editorDraft.<uid>.<familyId>.<recipeId|new>`. */
export const EDITOR_DRAFT_PREFIX = 'cookbook.editorDraft.';

/** A draft older than this is discarded, not offered. */
export const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Housekeeping, run when an editor opens: removes drafts with no usable time, that are not JSON,
 * or that are older than 14 days, whoever's they are (a draft nobody opens again would otherwise
 * stay for ever). Plain JSON.parse: it only needs `savedAt`; the editor validates a draft it loads.
 */
export function pruneEditorDrafts(now: number): void {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(EDITOR_DRAFT_PREFIX)) continue;
      let savedAt: unknown;
      try {
        savedAt = (JSON.parse(localStorage.getItem(k) ?? 'null') as { savedAt?: unknown } | null)?.savedAt;
      } catch {
        savedAt = undefined;
      }
      if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || now - savedAt > DRAFT_MAX_AGE_MS) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
  } catch {
    /* no storage: nothing is kept either */
  }
}

/**
 * Removes every editor draft on this device, whoever's it is. A draft is the person's own unsaved
 * text: sign-out, account deletion and another person signing in all call this (UX C2).
 */
export function clearEditorDrafts(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(EDITOR_DRAFT_PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    /* no storage: nothing is kept either */
  }
}
