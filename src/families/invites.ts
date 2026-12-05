import { Timestamp, collection, doc, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';

export const INVITE_DAYS = 7;

/** A minute under 7 days, so client/server clock skew never pushes it over the rules' limit. */
export const inviteExpiry = (now = Date.now()): Timestamp => Timestamp.fromMillis(now + INVITE_DAYS * 24 * 60 * 60 * 1000 - 60_000);

export type InviteRole = 'editor' | 'viewer';

/**
 * The role an invite really gets: an open family link (no email, shared on WhatsApp) lets whoever
 * holds it join, so it is always viewer (the Rules refuse anything else); a personal invite keeps
 * the manager's choice.
 */
export function inviteRoleFor(email: string, chosen: InviteRole): InviteRole {
  return email.trim() === '' ? 'viewer' : chosen;
}

/** The invite was used (someone joined with it) before it could be sent again. */
export class InviteUsedError extends Error {
  constructor() {
    super('ההזמנה כבר נוצלה: מי שהוזמנ/ה הצטרף/ה לספר.');
  }
}

/** The invite no longer exists (cancelled, or already sent again from another screen). */
export class InviteGoneError extends Error {
  constructor() {
    super('ההזמנה כבר לא קיימת. ייתכן שבוטלה או נשלחה מחדש ממסך אחר.');
  }
}

/**
 * "שליחה מחדש": deletes the old invite and creates a new one for the same email and role with a
 * fresh expiry, in one transaction. The read inside the transaction is what makes it safe against
 * the invitee redeeming at the same moment: if the old invite is used (or was already replaced),
 * nothing is written and an error says so. Returns the new invite's id (the new link's token).
 */
export async function resendInviteIn(db: Firestore, user: { uid: string }, familyId: string, familyName: string, oldId: string): Promise<string> {
  const oldRef = doc(db, 'families', familyId, 'invites', oldId);
  const newRef = doc(collection(db, 'families', familyId, 'invites')); // a random 20-char id = the token
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(oldRef);
    if (!snap.exists()) throw new InviteGoneError();
    const old = snap.data();
    if (old.usedBy != null) throw new InviteUsedError();
    tx.delete(oldRef);
    tx.set(newRef, {
      email: old.email,
      role: inviteRoleFor(String(old.email ?? ''), old.role as InviteRole),
      familyName,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      expiresAt: inviteExpiry(),
      usedBy: null,
      usedAt: null,
    });
  });
  return newRef.id;
}
