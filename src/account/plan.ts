import type { Member, Role } from '../families/api';

// "Delete my account" (Phase 7 item 6, PLAN.md §12.9): what happens in each family. Pure.
// A viewer/editor leaves; an owner with other members hands the family over first (an editor if
// there is one); a sole owner deletes the family (recipes to the trash, then purged).

export interface MyFamily {
  familyId: string;
  familyName: string;
  role: Role;
  /** Whether `family.ownerUid` is me. Only a creator has to hand the book over when other managers stay. */
  isCreator?: boolean;
}

export type FamilyAction =
  | (MyFamily & { action: 'leave' })
  | (MyFamily & { action: 'transfer'; to: Member; candidates: Member[] })
  | (MyFamily & { action: 'delete' });

const byName = (a: Member, b: Member) => (a.displayName || a.email).localeCompare(b.displayName || b.email, 'he');

export function planAccountDeletion(mine: readonly MyFamily[], othersByFamily: Readonly<Record<string, readonly Member[]>>): FamilyAction[] {
  return mine.map((f) => {
    if (f.role !== 'owner') return { ...f, action: 'leave' as const };
    const others = othersByFamily[f.familyId] ?? [];
    const managers = others.filter((o) => o.role === 'owner').sort(byName);
    // Another manager stays: a manager who did not create the book just leaves. The creator hands the
    // book (ownerUid) to a manager first. (`isCreator` unknown counts as the creator: the safe side.)
    if (managers.length > 0 && f.isCreator === false) return { ...f, action: 'leave' as const };
    const candidates = [...managers, ...others.filter((o) => o.role === 'editor').sort(byName), ...others.filter((o) => o.role === 'viewer').sort(byName)];
    const to = candidates[0];
    return to ? { ...f, action: 'transfer' as const, to, candidates } : { ...f, action: 'delete' as const };
  });
}

/** Someone joined a family I was about to delete as its only member. */
export class FamilyNotEmptyError extends Error {
  readonly familyId: string;
  constructor(familyId: string, familyName: string) {
    super(`מישהו הצטרף ל${familyName} בזמן המחיקה, ולכן הספר לא נמחק. רעננו את הדף: הניהול יעבור אליו/ה, ורק אז תצאו.`);
    this.familyId = familyId;
  }
}

/**
 * Checked right before the last batch of a family deletion: the rules can't count members, so a
 * family is deleted only if the member list, read just now, holds nobody but me.
 */
export function assertAlone(familyId: string, familyName: string, memberUids: readonly string[], uid: string): void {
  if (memberUids.some((u) => u !== uid)) throw new FamilyNotEmptyError(familyId, familyName);
}

/** Firebase asks for a sign-in within the last five minutes before deleting an account. */
export const RECENT_LOGIN_MS = 5 * 60 * 1000;
export const needsRecentLogin = (lastSignIn: Date | null, now: Date) => !lastSignIn || now.getTime() - lastSignIn.getTime() > RECENT_LOGIN_MS;

/**
 * A list read that may meet rules which do not have it yet (deployed later, or rolled back): a
 * permission refusal reads as "nothing there", any other failure (offline) still throws. Used for
 * `families/{f}/blocked` while deleting a book, so deleting an account never stops on it.
 */
export async function docsOrNoneIfDenied<T>(read: Promise<{ docs: T[] }>): Promise<T[]> {
  try {
    return (await read).docs;
  } catch (e) {
    if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'permission-denied') return [];
    throw e;
  }
}
