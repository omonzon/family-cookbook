import { BULK_CONTENT_FIELDS, BulkCurrentSchema } from '../model/bulkSchema';
import { readProfile } from '../model/profile';
import { ID_RE, LIMITS } from '../model/recipe';
import type { UndoEntry } from './bulkRunner';
import { bulkUndoKey as keyOf } from './bulkUndoKey';

// "ביטול השינויים האחרונים": the previous values of the last bulk update, kept in this tab (sessionStorage) so a
// reload does not lose them. Read back like any stored data: only whitelisted content fields, a readable
// profile, a recipe id and a version; anything else is dropped. Every access is in try/catch (private mode,
// a full or blocked storage): without storage the undo works for as long as the screen stays open.

const MAX_ENTRIES = 2000;
const ContentSchema = BulkCurrentSchema.pick(Object.fromEntries(BULK_CONTENT_FIELDS.map((f) => [f, true])) as { [K in (typeof BULK_CONTENT_FIELDS)[number]]: true })
  .partial()
  .strict();

const store = (s?: Storage): Storage | null => {
  try {
    return s ?? sessionStorage;
  } catch {
    return null;
  }
};

export function saveUndo(familyId: string, entries: readonly UndoEntry[], storage?: Storage): void {
  const s = store(storage);
  try {
    if (!entries.length) s?.removeItem(keyOf(familyId));
    else s?.setItem(keyOf(familyId), JSON.stringify({ v: 1, entries: entries.slice(0, MAX_ENTRIES) }));
  } catch {
    /* no storage: the copy in memory still works */
  }
}

export function clearUndo(familyId: string, storage?: Storage): void {
  try {
    store(storage)?.removeItem(keyOf(familyId));
  } catch {
    /* nothing to clear */
  }
}

function readEntry(v: unknown): UndoEntry | null {
  if (typeof v !== 'object' || v === null) return null;
  const e = v as Record<string, unknown>;
  if (typeof e.recipeId !== 'string' || !ID_RE.test(e.recipeId)) return null;
  if (typeof e.title !== 'string' || e.title.length > LIMITS.title) return null;
  if (typeof e.appliedVersion !== 'number' || !Number.isInteger(e.appliedVersion) || e.appliedVersion < 1) return null;
  const content = ContentSchema.safeParse(e.content);
  if (!content.success) return null;
  let profile: UndoEntry['profile'];
  if (e.profile !== undefined) {
    const p = e.profile as { before?: unknown } | null;
    if (typeof p !== 'object' || p === null || !('before' in p)) return null;
    const before = p.before === null ? null : readProfile(p.before);
    if (p.before !== null && before === null) return null;
    profile = { before };
  }
  return { recipeId: e.recipeId, title: e.title, appliedVersion: e.appliedVersion, content: content.data as UndoEntry['content'], ...(profile ? { profile } : {}) };
}

export function loadUndo(familyId: string, storage?: Storage): UndoEntry[] {
  try {
    const raw = store(storage)?.getItem(keyOf(familyId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { entries?: unknown };
    if (!Array.isArray(parsed?.entries)) return [];
    return parsed.entries
      .slice(0, MAX_ENTRIES)
      .map(readEntry)
      .filter((e): e is UndoEntry => e !== null);
  } catch {
    return [];
  }
}
