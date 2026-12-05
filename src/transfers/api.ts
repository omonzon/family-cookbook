import { Timestamp, collection, deleteDoc, doc, getDocs, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch, type DocumentReference, type Firestore } from 'firebase/firestore';
import type { TransferRecipe } from '../model/transferSchema';
import { DOCS_PER_SEND, RECIPES_PER_DOC, TRANSFER_DAYS, TRANSFER_DOCS_PER_DAY, UID_RE, normalizeTransferEmail, type Transfer } from './model';

// Item 6: Firestore calls for sending recipes to another family's book. Contract (shared with the
// Rules): recipeTransfers/{id} created together with recipeTransferQuota/{uid} in one transaction
// that names this very document (one increment pays for one document, like familyInviteQuota in
// src/families/bookInvites.ts). The send never looks the email up: whatever the address, the sender
// sees the same result. The receiver claims (an owner picks the book), declines or accepts.

const WINDOW_MS = 24 * 60 * 60 * 1000;

export class TransferLimitError extends Error {
  constructor() {
    super(`אפשר לשלוח עד ${TRANSFER_DOCS_PER_DAY * RECIPES_PER_DOC} מתכונים (${TRANSFER_DOCS_PER_DAY} שליחות של עד ${RECIPES_PER_DOC}) ב-24 שעות. נסו שוב מאוחר יותר.`);
  }
}
export class TransferSelfError extends Error {
  constructor() {
    super('זו הכתובת שלכם. כדי להעביר מתכון לספר אחר שלכם, כתבו את המייל של מנהל/ת הספר המקבל.');
  }
}
export class TransferEmailError extends Error {
  constructor() {
    super('כתובת המייל לא תקינה.');
  }
}
export class TransferNotVerifiedError extends Error {
  constructor() {
    super('כדי לשלוח מתכונים צריך חשבון עם כתובת מייל מאומתת.');
  }
}

/** A minute under 30 days, so clock skew never pushes it over the rules' limit. */
export const transferExpiry = (now = Date.now()): Timestamp => Timestamp.fromMillis(now + TRANSFER_DAYS * WINDOW_MS - 60_000);

export const transferRef = (db: Firestore, id: string) => doc(db, 'recipeTransfers', id);
export const blockedRef = (db: Firestore, uid: string, senderUid: string) => doc(db, 'users', uid, 'blockedSenders', senderUid);

const millis = (v: unknown): number | null => (v instanceof Timestamp ? v.toMillis() : typeof (v as { toMillis?: unknown })?.toMillis === 'function' ? (v as { toMillis: () => number }).toMillis() : null);

/**
 * Sends the prepared documents (each ≤10 recipes; ≤5 documents sharing one batchId). Each document
 * goes in its own transaction with the quota doc (the Rules match one increment to one document).
 * The quota is checked for the whole send up front, so a normal send never stops half way.
 */
export async function sendTransfersIn(
  db: Firestore,
  me: { uid: string; email: string | null; emailVerified: boolean },
  fromFamilyId: string,
  rawEmail: string,
  docs: readonly TransferRecipe[][],
  now: () => number = Date.now,
): Promise<{ batchId: string; ids: string[] }> {
  const toEmail = normalizeTransferEmail(rawEmail);
  if (!toEmail) throw new TransferEmailError();
  if (!me.email || !me.emailVerified) throw new TransferNotVerifiedError();
  const myEmail = me.email.trim().toLowerCase();
  if (toEmail === myEmail) throw new TransferSelfError();
  const parts = docs.filter((d) => d.length > 0);
  if (parts.length === 0 || parts.length > DOCS_PER_SEND || parts.some((d) => d.length > RECIPES_PER_DOC)) throw new Error('bad transfer split');
  const batchId = doc(collection(db, 'recipeTransfers')).id;
  const quotaRef = doc(db, 'recipeTransferQuota', me.uid);
  const familyDoc = doc(db, 'families', fromFamilyId);
  const memberDoc = doc(db, 'families', fromFamilyId, 'members', me.uid);
  const ids: string[] = [];
  for (let k = 0; k < parts.length; k++) {
    const recipes = parts[k] ?? [];
    const ref = doc(collection(db, 'recipeTransfers'));
    await runTransaction(db, async (tx) => {
      const quota = await tx.get(quotaRef);
      const family = await tx.get(familyDoc);
      const member = await tx.get(memberDoc);
      const q = quota.exists() ? quota.data() : undefined;
      const start = q ? millis(q.windowStart) : null;
      const open = q !== undefined && start !== null && now() - start < WINDOW_MS;
      const count = open ? Number(q.count) || 0 : 0;
      // The first document checks room for the whole send; later ones for themselves.
      const needed = k === 0 ? parts.length : 1;
      if (count + needed > TRANSFER_DOCS_PER_DAY) throw new TransferLimitError();
      tx.set(quotaRef, open && q ? { windowStart: q.windowStart, count: count + 1, lastTransferId: ref.id } : { windowStart: serverTimestamp(), count: 1, lastTransferId: ref.id });
      const name: unknown = member.data()?.displayName;
      tx.set(ref, {
        fromUid: me.uid,
        fromFamilyId,
        fromFamilyName: String(family.data()?.name ?? ''),
        fromName: typeof name === 'string' ? name : '',
        fromEmail: myEmail,
        toEmail,
        batchId,
        part: k + 1,
        parts: parts.length,
        recipeCount: recipes.length,
        recipes,
        createdAt: serverTimestamp(),
        expiresAt: transferExpiry(now()),
        status: 'pending',
        toFamilyId: null,
        decidedBy: null,
        decidedAt: null,
        acceptedCount: null,
      });
    });
    ids.push(ref.id);
  }
  return { batchId, ids };
}

/** The addressee (an owner of `familyId`) picks the book that receives it. Only `toFamilyId` changes, once. */
export const claimTransferIn = (db: Firestore, id: string, familyId: string) => updateDoc(transferRef(db, id), { toFamilyId: familyId });

/** Declined: the recipe copies are emptied. Before a claim the addressee declines; after it, a manager or editor of the book. */
export function declineTransferIn(db: Firestore, t: Pick<Transfer, 'id' | 'toFamilyId'>, uid: string): Promise<void> {
  return updateDoc(transferRef(db, t.id), {
    status: 'declined',
    decidedBy: uid,
    decidedAt: serverTimestamp(),
    recipes: [],
    ...(t.toFamilyId ? { acceptedCount: 0 } : {}),
  });
}

/**
 * S10: the automatic clean-up of an expired pending transfer (the copies emptied). Nobody decided, so
 * `decidedBy` stays null, which lets the rules tell it from a decline by hand: they allow it only once
 * the server time has passed expiresAt. A device whose clock runs ahead is refused (the caller ignores
 * that quietly) and the transfer stays valid for the people who still can decide.
 */
export function expireTransferIn(db: Firestore, t: Pick<Transfer, 'id' | 'toFamilyId'>): Promise<void> {
  return updateDoc(transferRef(db, t.id), {
    status: 'declined',
    decidedAt: serverTimestamp(),
    recipes: [],
    ...(t.toFamilyId ? { acceptedCount: 0 } : {}),
  });
}

/** Saved into the book: accepted with the count, and the copies emptied. */
export const acceptTransferIn = (db: Firestore, id: string, uid: string, count: number) =>
  updateDoc(transferRef(db, id), { status: 'accepted', acceptedCount: count, decidedBy: uid, decidedAt: serverTimestamp(), recipes: [] });

/** The sender takes it back (or tidies up afterwards). */
export const revokeTransferIn = (db: Firestore, id: string) => deleteDoc(transferRef(db, id));

export function blockSenderIn(db: Firestore, uid: string, senderUid: string, label: string): Promise<void> {
  if (!UID_RE.test(senderUid)) return Promise.reject(new Error('bad sender'));
  return setDoc(blockedRef(db, uid, senderUid), { blockedAt: serverTimestamp(), label: label.trim().slice(0, 80) });
}
export function unblockSenderIn(db: Firestore, uid: string, senderUid: string): Promise<void> {
  if (!UID_RE.test(senderUid)) return Promise.reject(new Error('bad sender'));
  return deleteDoc(blockedRef(db, uid, senderUid));
}

/** Account deletion: the transfers I sent (they hold other people's addresses), unclaimed ones addressed to me, and my blocked senders. */
export async function deleteMyTransferDataIn(db: Firestore, uid: string, email?: string | null): Promise<number> {
  const normEmail = email ? normalizeTransferEmail(email) : null;
  const [sent, blocked, addressed] = await Promise.all([
    getDocs(query(collection(db, 'recipeTransfers'), where('fromUid', '==', uid))),
    getDocs(collection(db, 'users', uid, 'blockedSenders')),
    normEmail
      ? getDocs(query(collection(db, 'recipeTransfers'), where('toEmail', '==', normEmail), where('toFamilyId', '==', null)))
      : Promise.resolve({ docs: [] }),
  ]);
  const pendingAddressed = addressed.docs.filter((d) => d.data()?.status === 'pending');
  for (const d of pendingAddressed) {
    await declineTransferIn(db, { id: d.id, toFamilyId: null }, uid).catch(() => {});
  }
  const refs: DocumentReference[] = [...sent.docs.map((d) => d.ref), ...blocked.docs.map((d) => d.ref)];
  for (let i = 0; i < refs.length; i += 400) {
    const b = writeBatch(db);
    for (const r of refs.slice(i, i + 400)) b.delete(r);
    await b.commit();
  }
  return refs.length + pendingAddressed.length;
}
