import { PUBLIC_ID_RE } from '../model/recipe';

// "הכנתי את זה", comments and favourites (Phase 7 item 2). Pure readers and helpers; the limits
// mirror firestore.rules (recipes/{r}/madeIt, recipes/{r}/comments, families/{f}/favorites/{uid}).

export const COMMUNITY_LIMITS = { note: 500, comment: 1000, favorites: 500, displayName: 80 } as const;

export interface MadeIt {
  id: string;
  uid: string;
  displayName: string;
  /** The day it was made, YYYY-MM-DD (local). */
  date: string;
  note: string;
  /** Cloudinary public_id in families/{f}/madeit/{uid}/, or null. */
  imageId: string | null;
  createdAt: Date | null;
}

export interface Comment {
  id: string;
  uid: string;
  displayName: string;
  text: string;
  createdAt: Date | null;
  editedAt: Date | null;
}

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
function toDate(v: unknown): Date | null {
  if (typeof v === 'object' && v !== null && typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  return null;
}

const DATE_RE = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isIsoDate = (s: string) => DATE_RE.test(s);

export function readMadeIt(id: string, d: Obj): MadeIt {
  const image = str(d.imageId);
  return {
    id,
    uid: str(d.uid),
    displayName: str(d.displayName),
    date: isIsoDate(str(d.date)) ? str(d.date) : '',
    note: str(d.note),
    imageId: image && PUBLIC_ID_RE.test(image) ? image : null,
    createdAt: toDate(d.createdAt),
  };
}

export function readComment(id: string, d: Obj): Comment {
  return { id, uid: str(d.uid), displayName: str(d.displayName), text: str(d.text), createdAt: toDate(d.createdAt), editedAt: toDate(d.editedAt) };
}

const SOMEONE = 'בן/בת משפחה';
/**
 * The author's name as shown: the current member name for the entry's uid (the stored name is
 * only a copy), or, for someone who has left the family, the stored name marked "(לשעבר)".
 * `names` is null while the member list is still loading.
 */
export function authorLabel(uid: string, stored: string, names: ReadonlyMap<string, string> | null): string {
  if (!names) return stored || SOMEONE;
  const current = names.get(uid);
  if (current !== undefined) return current || SOMEONE;
  return `${stored || SOMEONE} (לשעבר)`;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const todayIso = (now: Date = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

export function formatEntryDate(iso: string): string {
  if (!isIsoDate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(y ?? 2000, (m ?? 1) - 1, d ?? 1));
}

/** Newest first; a just-added entry (server time not back yet) is the newest. */
export function latestFirst<T extends { createdAt: Date | null }>(items: readonly T[]): T[] {
  const t = (x: T) => x.createdAt?.getTime() ?? Number.POSITIVE_INFINITY;
  return [...items].sort((a, b) => t(b) - t(a));
}

/** Adds or removes a recipe id; when full, the oldest favourite makes room. */
export function toggleId(ids: readonly string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return [...ids, id].slice(-COMMUNITY_LIMITS.favorites);
}
