import type { Member } from './api';

// Several managers per family (role 'owner', "מנהל/ת"). `family.ownerUid` is the creator and always
// names a member who is a manager: the Firestore Rules rely on that, so the checks here mirror them.

const byName = (a: Member, b: Member) => (a.displayName || a.email).localeCompare(b.displayName || b.email, 'he');

/** Every manager, in name order. */
export const managersOf = (members: readonly Member[]): Member[] => members.filter((x) => x.role === 'owner').sort(byName);

export type LeaveCheck =
  | { ok: true; newOwnerUid: string | null; candidates?: Member[] }
  | { ok: false; reason: string };

export type LeaveDecision = LeaveCheck;

export const NO_OTHER_MANAGER = 'אי אפשר לעזוב כל עוד אין מנהל/ת נוסף/ת בספר. אפשר למנות מנהל/ת מבין החברים, ואז לעזוב.';

/**
 * May `me` leave? Editors and viewers always; a manager only when another manager stays. A creator
 * who leaves hands `ownerUid` to one of the other managers (`newOwnerUid`, defaulting to the first
 * in name order from `candidates`), in the same batch.
 */
export function checkLeave(me: string, ownerUid: string, members: readonly Member[]): LeaveCheck {
  const mine = members.find((x) => x.uid === me);
  if (!mine) return { ok: false, reason: 'אינכם חברים בספר הזה.' };
  if (mine.role !== 'owner') return { ok: true, newOwnerUid: null };
  const candidates = managersOf(members).filter((x) => x.uid !== me);
  const next = candidates[0];
  if (!next) return { ok: false, reason: NO_OTHER_MANAGER };
  if (me === ownerUid) return { ok: true, newOwnerUid: next.uid, candidates };
  return { ok: true, newOwnerUid: null };
}

/** Another manager (never the creator, never myself) can be turned back into an editor. */
export const canDemote = (target: Member, me: string, ownerUid: string): boolean => target.role === 'owner' && target.uid !== me && target.uid !== ownerUid;
