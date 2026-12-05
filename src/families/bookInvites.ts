import { collection, doc, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';
import { InviteGoneError, InviteUsedError, inviteExpiry } from './invites';

// "Open a book of your own": a manager of any book invites a person (by email) to a NEW book where that
// person is the manager and the inviter is not a member. Documents: familyInvites/{id} (the invite) and
// familyInviteQuota/{uid} (how many invites this manager created in the current 24 hours; the Rules
// cannot count documents, so the count lives here and is written in the same transaction).

export const BOOK_INVITE_LIMIT = 10;
const WINDOW_MS = 24 * 60 * 60 * 1000;

export class BookInviteLimitError extends Error {
  constructor() {
    super(`אפשר ליצור עד ${BOOK_INVITE_LIMIT} הזמנות לפתיחת ספר ב-24 שעות. נסו שוב מאוחר יותר.`);
  }
}

export class BookInviteSelfError extends Error {
  constructor() {
    super('אי אפשר להזמין את הכתובת שלכם עצמכם. מי שמזמין/ה אינו/ה חבר/ה בספר החדש.');
  }
}

export const normalizeInviteEmail = (raw: string) => raw.trim().toLowerCase();

/**
 * Creates an invite to open a new book, or, with `replace`, deletes that unused invite and creates a
 * new one for the same email in the same transaction ("שליחה מחדש"). Both count against the quota.
 * Returns the new invite's id (the token in the link).
 */
export async function sendBookInviteIn(
  db: Firestore,
  me: { uid: string; email: string | null },
  viaFamilyId: string,
  rawEmail: string,
  opts: { replace?: string } = {},
): Promise<string> {
  const newRef = doc(collection(db, 'familyInvites')); // a random 20-char id = the token
  const quotaRef = doc(db, 'familyInviteQuota', me.uid);
  const oldRef = opts.replace ? doc(db, 'familyInvites', opts.replace) : null;
  await runTransaction(db, async (tx) => {
    const quota = await tx.get(quotaRef);
    let email = normalizeInviteEmail(rawEmail);
    if (oldRef) {
      const old = await tx.get(oldRef);
      if (!old.exists()) throw new InviteGoneError();
      if (old.data().usedBy != null) throw new InviteUsedError();
      email = String(old.data().email);
    }
    if (email === (me.email ?? '').toLowerCase()) throw new BookInviteSelfError();
    const q = quota.data();
    const now = Date.now();
    const open = quota.exists() && q !== undefined && now - (q.windowStart as { toMillis(): number }).toMillis() < WINDOW_MS;
    if (open && Number(q?.count) >= BOOK_INVITE_LIMIT) throw new BookInviteLimitError();
    tx.set(
      quotaRef,
      open && q ? { windowStart: q.windowStart, count: Number(q.count) + 1, lastInviteId: newRef.id } : { windowStart: serverTimestamp(), count: 1, lastInviteId: newRef.id },
    );
    if (oldRef) tx.delete(oldRef);
    tx.set(newRef, {
      email,
      viaFamilyId,
      createdBy: me.uid,
      createdAt: serverTimestamp(),
      expiresAt: inviteExpiry(),
      usedBy: null,
      usedAt: null,
      familyId: null,
    });
  });
  return newRef.id;
}
