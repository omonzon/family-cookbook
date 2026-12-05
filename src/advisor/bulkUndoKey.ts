// The sessionStorage key of "ביטול השינויים האחרונים" (./bulkUndo.ts). Kept apart, with no Zod, so sign-out
// (src/auth/deviceData.ts, main bundle) can remove every copy without loading the bulk update's chunk.

export const BULK_UNDO_PREFIX = 'cookbook.bulkUndo.';
export const bulkUndoKey = (familyId: string): string => `${BULK_UNDO_PREFIX}${familyId}`;

/** Removes the undo copy of every family from this tab (sign-out, account deletion). */
export function clearAllBulkUndo(storage?: Storage): void {
  try {
    const s = storage ?? sessionStorage;
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(BULK_UNDO_PREFIX)) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  } catch {
    /* no storage: nothing is kept either */
  }
}
