import type { Caller } from './auth';
import { copyImage, familyFolder } from './cloudinary';
import type { Env } from './env';
import { HttpError } from './errors';
import { firestoreBase } from './members';

// Item 6: copying the photos of a received transfer (recipeTransfers/{id}) into the receiving book's
// Cloudinary folder. The transfer is read through Firestore REST with the CALLER's token, so the Rules
// decide who may see it (owners and editors of the book it was claimed into). Which images may be
// copied comes from that doc only; the request merely picks some of them by id.

export const TRANSFER_ID = /^[A-Za-z0-9]{20,64}$/;
export const MAX_COPY_IDS = 10;
const PUBLIC_ID = /^[A-Za-z0-9_\-/]{1,300}$/;
/** The rules cap a doc at 10 recipes; the schema at 60 steps. Anything past that is not read. */
const MAX_RECIPES = 10;
const MAX_STEPS = 60;

export function isSafePublicId(v: unknown): v is string {
  return typeof v === 'string' && PUBLIC_ID.test(v) && v.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

type FsValue = {
  stringValue?: unknown;
  nullValue?: unknown;
  timestampValue?: unknown;
  arrayValue?: { values?: unknown };
  mapValue?: { fields?: unknown };
};
type FsFields = Record<string, FsValue | undefined>;

const str = (v: FsValue | undefined): string | null => (typeof v?.stringValue === 'string' ? v.stringValue : null);
const isNull = (v: FsValue | undefined): boolean => v !== undefined && 'nullValue' in v;
const fieldsOf = (v: FsValue | undefined): FsFields | null => {
  const f = v?.mapValue?.fields;
  return typeof f === 'object' && f !== null && !Array.isArray(f) ? (f as FsFields) : null;
};
const listOf = (v: FsValue | undefined, max: number): FsValue[] => {
  const values = v?.arrayValue?.values;
  return Array.isArray(values) ? (values.slice(0, max) as FsValue[]) : [];
};
/** Firestore REST timestamps carry up to nanoseconds ("…:00.123456Z"); Date.parse wants milliseconds. */
function timestampMs(v: FsValue | undefined): number | null {
  const s = typeof v?.timestampValue === 'string' ? v.timestampValue : null;
  const m = s ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(s) : null;
  if (!m) return null;
  const ms = Date.parse(`${m[1]}.${(m[2] ?? '').padEnd(3, '0').slice(0, 3)}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export interface TransferForCopy {
  fromFamilyId: string;
  /** The image ids found in the doc's recipes, in the sending book's folder, sorted and unique. */
  allowed: string[];
}

/** Reads the transfer with the caller's token and checks it is pending, unexpired and for `familyId`. */
export async function readTransferForCopy(env: Env, transferId: string, familyId: string, caller: Caller, nowMs: number, fetchFn: typeof fetch): Promise<TransferForCopy> {
  const url = `${firestoreBase(env)}/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/recipeTransfers/${transferId}`;
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { Authorization: `Bearer ${caller.token}` } });
  } catch {
    throw new HttpError(502, 'upstream', 'Firestore is unreachable');
  }
  // A transfer the rules do not let the caller read looks exactly like one that does not exist.
  if (res.status === 404 || res.status === 403) {
    await res.body?.cancel();
    throw new HttpError(404, 'not_found', 'No such transfer');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(502, 'upstream', `Firestore returned ${res.status}`);
  }
  const doc = (await res.json().catch(() => null)) as { fields?: unknown } | null;
  const fields = (typeof doc?.fields === 'object' && doc.fields !== null ? doc.fields : {}) as FsFields;

  const toFamilyId = str(fields.toFamilyId);
  if (toFamilyId !== familyId) throw new HttpError(403, 'forbidden', 'This transfer is not for this family');
  const status = str(fields.status);
  const expiresAt = timestampMs(fields.expiresAt);
  const fromFamilyId = str(fields.fromFamilyId);
  if (status === null || expiresAt === null || fromFamilyId === null || !/^[A-Za-z0-9_-]{1,128}$/.test(fromFamilyId) || isNull(fields.recipes)) {
    throw new HttpError(502, 'upstream', 'Unexpected transfer document');
  }
  if (status !== 'pending') throw new HttpError(409, 'transfer_closed', 'This transfer was already decided');
  if (expiresAt <= nowMs) throw new HttpError(410, 'transfer_expired', 'This transfer has expired');

  const prefix = `${familyFolder(fromFamilyId)}/`;
  const found = new Set<string>();
  const consider = (v: FsValue | undefined) => {
    const id = str(v);
    if (id !== null && isSafePublicId(id) && id.startsWith(prefix) && !id.includes('/madeit/')) found.add(id);
  };
  for (const r of listOf(fields.recipes, MAX_RECIPES)) {
    const content = fieldsOf(fieldsOf(r)?.content);
    if (!content) continue;
    consider(content.coverImageId);
    for (const step of listOf(content.steps, MAX_STEPS)) consider(fieldsOf(step)?.imageId);
  }
  return { fromFamilyId, allowed: [...found].sort() };
}

/** The request: one transfer, one receiving book, 1-10 distinct well-formed image ids. */
export function parseCopyRequest(body: Record<string, unknown>): { transferId: string; familyId: string; publicIds: string[] } {
  const { transferId, familyId, publicIds } = body;
  if (typeof transferId !== 'string' || !TRANSFER_ID.test(transferId)) throw new HttpError(400, 'bad_request', 'Invalid transferId');
  if (typeof familyId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(familyId)) throw new HttpError(400, 'bad_request', 'Invalid familyId');
  if (!Array.isArray(publicIds) || publicIds.length < 1 || publicIds.length > MAX_COPY_IDS || !publicIds.every(isSafePublicId)) {
    throw new HttpError(400, 'bad_request', `Expected 1-${MAX_COPY_IDS} image ids`);
  }
  if (new Set(publicIds).size !== publicIds.length) throw new HttpError(400, 'bad_request', 'Duplicate image ids');
  return { transferId, familyId, publicIds };
}

/**
 * Copies each requested image (every one must be in `allowed`, or nothing is copied) to
 * families/<familyId>/t<transferId>-<n>, n = its index in `allowed`. A failed copy, or an answer
 * outside the receiving folder, is null for that id only.
 */
export async function copyTransferImages(
  env: Env,
  req: { transferId: string; familyId: string; publicIds: string[] },
  t: TransferForCopy,
  nowMs: number,
  fetchFn: typeof fetch,
): Promise<Record<string, string | null>> {
  const index = new Map(t.allowed.map((id, n) => [id, n]));
  if (!req.publicIds.every((id) => index.has(id))) throw new HttpError(400, 'bad_request', 'An image is not part of this transfer');
  const folder = `${familyFolder(req.familyId)}/`;
  const results = await Promise.all(
    req.publicIds.map(async (id) => {
      const got = await copyImage(env, id, `${folder}t${req.transferId}-${index.get(id)}`, nowMs, fetchFn);
      return [id, got !== null && isSafePublicId(got) && got.startsWith(folder) ? got : null] as const;
    }),
  );
  return Object.fromEntries(results);
}
