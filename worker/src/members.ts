import type { Caller } from './auth';
import type { Env } from './env';
import { isDemoProject } from './env';
import { HttpError } from './errors';

// Roles come from families/{f}/members/{uid}, read through Firestore REST with the CALLER's own
// ID token, so the Firestore Rules decide (PLAN.md §6). The Worker holds no Firebase credentials.

export type Role = 'owner' | 'editor' | 'viewer';

const ROLE_CACHE_TTL_MS = 5 * 60 * 1000;
const roleCacheByFetch = new WeakMap<typeof fetch, Map<string, { role: Role; exp: number }>>();

export function firestoreBase(env: Env): string {
  return isDemoProject(env) && env.FIRESTORE_BASE ? env.FIRESTORE_BASE : 'https://firestore.googleapis.com';
}

/**
 * `fresh`: skip the cache (audit A01-2). Anything that changes stored data (signing uploads into
 * the family folder, destroying photos) must see a removal or demotion at once; only the AI routes,
 * where a stale role costs at most some quota, may use a role up to 5 minutes old.
 */
export interface RoleOptions {
  fresh?: boolean;
}

/** The caller's role in the family, or null if they are not a member (or may not read it). */
export async function roleIn(env: Env, familyId: string, caller: Caller, fetchFn: typeof fetch, opts: RoleOptions = {}): Promise<Role | null> {
  const cacheKey = `${env.FIREBASE_PROJECT_ID}/${familyId}/${caller.uid}`;
  let map = roleCacheByFetch.get(fetchFn);
  if (!map) {
    map = new Map();
    roleCacheByFetch.set(fetchFn, map);
  }
  const now = Date.now();
  const cached = map.get(cacheKey);
  if (!opts.fresh && cached && cached.exp > now) return cached.role;

  const url = `${firestoreBase(env)}/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/families/${familyId}/members/${caller.uid}`;
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { Authorization: `Bearer ${caller.token}` } });
  } catch {
    throw new HttpError(502, 'upstream', 'Firestore is unreachable');
  }
  if (res.status === 404 || res.status === 403) {
    map.delete(cacheKey);
    return null;
  }
  if (!res.ok) throw new HttpError(502, 'upstream', `Firestore returned ${res.status}`);
  const doc = (await res.json().catch(() => null)) as { fields?: { role?: { stringValue?: unknown } } } | null;
  const role = doc?.fields?.role?.stringValue;
  const validRole = role === 'owner' || role === 'editor' || role === 'viewer' ? role : null;
  if (validRole) map.set(cacheKey, { role: validRole, exp: now + ROLE_CACHE_TTL_MS });
  else map.delete(cacheKey);
  return validRole;
}

/** Any member, viewers included (read-only features such as the AI advisor). */
export async function requireMember(env: Env, familyId: string, caller: Caller, fetchFn: typeof fetch, opts: RoleOptions = {}): Promise<Role> {
  const role = await roleIn(env, familyId, caller, fetchFn, opts);
  if (!role) throw new HttpError(403, 'forbidden', 'Only members of this family may do this');
  return role;
}

/**
 * The family's owner only ("עדכון כל המתכונים" proposes changes to every recipe). The role is read from the
 * member doc in Firestore (with the caller's token), never taken from the request.
 */
export async function requireOwner(env: Env, familyId: string, caller: Caller, fetchFn: typeof fetch, opts: RoleOptions = {}): Promise<Role> {
  const role = await roleIn(env, familyId, caller, fetchFn, opts);
  if (role !== 'owner') throw new HttpError(403, 'forbidden', 'Only the owner of this family may do this');
  return role;
}

export async function requireEditor(env: Env, familyId: string, caller: Caller, fetchFn: typeof fetch, opts: RoleOptions = {}): Promise<Role> {
  const role = await roleIn(env, familyId, caller, fetchFn, opts);
  if (role !== 'owner' && role !== 'editor') throw new HttpError(403, 'forbidden', 'Only owners and editors of this family may do this');
  return role;
}
