// Item 6: sending recipes to another family's book (Firestore only). The transfer documents
// (recipeTransfers/{id}) are written by OTHER people: everything read here is untrusted. This file
// is the lenient reader and the pure rules about what is shown (main bundle, no Zod); the strict
// per-recipe validation lives in src/model/transferSchema.ts (loaded with the dialogs only).

export const TRANSFER_DAYS = 30;
/** Transfer documents per sender per 24 hours (recipeTransferQuota/{uid}); each holds up to 10 recipes. */
export const TRANSFER_DOCS_PER_DAY = 20;
export const RECIPES_PER_DOC = 10;
export const DOCS_PER_SEND = 5;
export const RECIPES_PER_SEND = RECIPES_PER_DOC * DOCS_PER_SEND;

export const TRANSFER_ID_RE = /^[A-Za-z0-9]{20,64}$/;
/** A Firebase uid as a document id (blockedSenders/{senderUid}); anything else is never used in a path. */
export const UID_RE = /^[A-Za-z0-9]{1,128}$/;
const FAMILY_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export type TransferStatus = 'pending' | 'accepted' | 'declined';

export interface Transfer {
  id: string;
  fromUid: string;
  fromFamilyId: string;
  fromFamilyName: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  batchId: string;
  part: number;
  parts: number;
  recipeCount: number;
  /** Raw, unvalidated: parsed one by one with TransferRecipeSchema before anything is shown or saved. */
  recipes: unknown[];
  createdAt: Date | null;
  expiresAt: Date | null;
  status: TransferStatus;
  toFamilyId: string | null;
  decidedBy: string | null;
  acceptedCount: number | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null);
function toDate(v: unknown): Date | null {
  if (isObj(v) && typeof v.toDate === 'function') {
    const d = (v.toDate as () => unknown)();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  return null;
}

/** A stored transfer, or null when its key fields are missing or malformed (it is then not shown). */
export function parseTransfer(id: string, d: unknown): Transfer | null {
  if (!TRANSFER_ID_RE.test(id) || !isObj(d)) return null;
  const status = d.status === 'pending' || d.status === 'accepted' || d.status === 'declined' ? d.status : null;
  if (!status || typeof d.fromUid !== 'string' || !UID_RE.test(d.fromUid)) return null;
  if (typeof d.fromFamilyId !== 'string' || !FAMILY_ID_RE.test(d.fromFamilyId)) return null;
  const toFamilyId = typeof d.toFamilyId === 'string' && FAMILY_ID_RE.test(d.toFamilyId) ? d.toFamilyId : null;
  const parts = int(d.parts, 1, DOCS_PER_SEND) ?? 1;
  return {
    id,
    fromUid: d.fromUid,
    fromFamilyId: d.fromFamilyId,
    fromFamilyName: text(d.fromFamilyName, 60),
    fromName: text(d.fromName, 80),
    fromEmail: text(d.fromEmail, 254),
    toEmail: text(d.toEmail, 254),
    batchId: text(d.batchId, 128),
    part: Math.min(int(d.part, 1, DOCS_PER_SEND) ?? 1, parts),
    parts,
    recipeCount: int(d.recipeCount, 0, RECIPES_PER_DOC) ?? 0,
    recipes: Array.isArray(d.recipes) ? d.recipes.slice(0, RECIPES_PER_DOC) : [],
    createdAt: toDate(d.createdAt),
    expiresAt: toDate(d.expiresAt),
    status,
    toFamilyId,
    decidedBy: typeof d.decidedBy === 'string' ? d.decidedBy : null,
    acceptedCount: int(d.acceptedCount, 0, RECIPES_PER_DOC),
  };
}

/** No expiry stored counts as expired (the rules always write one). */
export const isExpired = (t: Pick<Transfer, 'expiresAt'>, now: number): boolean => !t.expiresAt || t.expiresAt.getTime() <= now;

const newestFirst = (a: Transfer, b: Transfer) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) || a.id.localeCompare(b.id);

/**
 * What a receiver is shown: pending, not expired, not from a sender this person blocked, with recipes
 * in it; newest first. Blocked senders' transfers are treated as declined: they just never appear.
 */
export function visibleInbox(list: readonly Transfer[], blocked: ReadonlySet<string>, now: number): Transfer[] {
  return list.filter((t) => t.status === 'pending' && !isExpired(t, now) && !blocked.has(t.fromUid) && t.recipes.length > 0).sort(newestFirst);
}

export type OutboxState = { kind: 'pending' } | { kind: 'accepted'; count: number } | { kind: 'notSaved' };

/**
 * The sender's view. A decline tells the sender nothing: it reads "waiting" until the transfer
 * expires, then "not saved", like one nobody answered.
 */
export function outboxState(t: Transfer, now: number): OutboxState {
  if (t.status === 'accepted') return { kind: 'accepted', count: t.acceptedCount ?? 0 };
  return isExpired(t, now) ? { kind: 'notSaved' } : { kind: 'pending' };
}

export const sortOutbox = (list: readonly Transfer[]): Transfer[] => [...list].sort(newestFirst);

/** "<name> · <book>", for attribution and headings (never longer than `max`). */
export function senderLine(t: Pick<Transfer, 'fromName' | 'fromEmail' | 'fromFamilyName'>, max = 100): string {
  const who = t.fromName.trim() || t.fromEmail.trim() || 'משפחה אחרת';
  const book = t.fromFamilyName.trim();
  return (book ? `${who} · ${book}` : who).slice(0, max);
}

export interface BlockedSender {
  uid: string;
  label: string;
  blockedAt: Date | null;
}

export function parseBlockedSender(uid: string, d: unknown): BlockedSender | null {
  if (!UID_RE.test(uid) || !isObj(d)) return null;
  return { uid, label: text(d.label, 80), blockedAt: toDate(d.blockedAt) };
}

/** Lower-case, trimmed; null unless it looks like one address (the rules check the same). */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function normalizeTransferEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}
