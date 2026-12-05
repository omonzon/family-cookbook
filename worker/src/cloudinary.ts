import type { Env } from './env';
import { isDemoProject } from './env';
import { readLimited } from './egress';
import { HttpError } from './errors';

// Cloudinary signed uploads (PLAN.md §5 decision 1). No unsigned presets: every upload carries a
// signature this Worker issues, which pins the family folder, the formats and the incoming resize.

const NOT_SIGNED = new Set(['file', 'cloud_name', 'resource_type', 'api_key']);
export const ALLOWED_FORMATS = 'jpg,png,webp,heic';
/** Incoming transformation: the stored original is at most 1600px on its long side. */
export const INCOMING_TRANSFORMATION = 'c_limit,h_1600,w_1600';
export type UploadKind = 'cover' | 'step' | 'scan' | 'madeit';

/** Cloudinary's string to sign: params sorted by name, `k=v` joined with `&`, empty values dropped. */
export function stringToSign(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((k) => !NOT_SIGNED.has(k) && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

export async function signParams(params: Record<string, string>, secret: string, algorithm: 'sha1' | 'sha256'): Promise<string> {
  const data = new TextEncoder().encode(stringToSign(params) + secret);
  const digest = await crypto.subtle.digest(algorithm === 'sha1' ? 'SHA-1' : 'SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function algorithmOf(env: Env): 'sha1' | 'sha256' {
  return env.CLOUDINARY_SIGNATURE_ALGORITHM === 'sha1' ? 'sha1' : 'sha256';
}

/** The API origin; a local stub only for demo (emulator) projects. */
function apiBase(env: Env): string {
  return isDemoProject(env) && env.CLOUDINARY_API_BASE ? env.CLOUDINARY_API_BASE : 'https://api.cloudinary.com';
}

export const familyFolder = (familyId: string) => `families/${familyId}`;
/** Phase 7: "הכנתי את זה" photos, one folder per member (members may destroy only their own). */
export const madeItFolder = (familyId: string, uid: string) => `families/${familyId}/madeit/${uid}`;

export async function uploadSignature(env: Env, familyId: string, kind: UploadKind, nowMs: number, folder = familyFolder(familyId)) {
  // Cloudinary accepts a signed timestamp for one hour; it can't be made shorter on its side.
  const params: Record<string, string> = {
    allowed_formats: ALLOWED_FORMATS,
    folder,
    tags: kind,
    timestamp: String(Math.floor(nowMs / 1000)),
    transformation: INCOMING_TRANSFORMATION,
  };
  const signature = await signParams(params, env.CLOUDINARY_API_SECRET, algorithmOf(env));
  // The browser uploads straight to Cloudinary (the photo never passes through this Worker).
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/upload`,
    fields: { api_key: env.CLOUDINARY_API_KEY, ...params, signature },
  };
}

/** Cloudinary's public delivery URL of one of our own images (never a URL from a request). */
export function deliveryUrl(env: Env, publicId: string): string {
  return `https://res.cloudinary.com/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/upload/${publicId}`;
}

export const COPY_TIMEOUT_MS = 20_000;
const COPY_ANSWER_MAX_BYTES = 64 * 1024;

/**
 * Item 6: copies one of our own images to a fixed public_id with a signed upload whose `file` is our
 * delivery URL (Cloudinary fetches it; the Worker never does). `overwrite=false`, so a retry gets the
 * copy an earlier try made. The same formats and incoming resize as a browser upload. Returns the
 * public_id Cloudinary answered with, or null on any failure (the caller checks the folder).
 */
export async function copyImage(env: Env, sourceId: string, targetId: string, nowMs: number, fetchFn: typeof fetch): Promise<string | null> {
  const params: Record<string, string> = {
    allowed_formats: ALLOWED_FORMATS,
    overwrite: 'false',
    public_id: targetId,
    tags: 'transfer',
    timestamp: String(Math.floor(nowMs / 1000)),
    transformation: INCOMING_TRANSFORMATION,
  };
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.set(k, v);
  form.set('file', deliveryUrl(env, sourceId));
  form.set('api_key', env.CLOUDINARY_API_KEY);
  form.set('signature', await signParams(params, env.CLOUDINARY_API_SECRET, algorithmOf(env)));
  try {
    const res = await fetchFn(`${apiBase(env)}/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(COPY_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const body = JSON.parse(new TextDecoder().decode(await readLimited(res, COPY_ANSWER_MAX_BYTES))) as { public_id?: unknown } | null;
    return typeof body?.public_id === 'string' ? body.public_id : null;
  } catch {
    return null;
  }
}

export async function destroy(env: Env, publicId: string, nowMs: number, fetchFn: typeof fetch): Promise<{ result: string }> {
  const params: Record<string, string> = { public_id: publicId, invalidate: 'true', timestamp: String(Math.floor(nowMs / 1000)) };
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.set(k, v);
  form.set('api_key', env.CLOUDINARY_API_KEY);
  form.set('signature', await signParams(params, env.CLOUDINARY_API_SECRET, algorithmOf(env)));
  let res: Response;
  try {
    res = await fetchFn(`${apiBase(env)}/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/destroy`, { method: 'POST', body: form });
  } catch {
    throw new HttpError(502, 'upstream', 'Cloudinary is unreachable');
  }
  if (!res.ok) throw new HttpError(502, 'upstream', `Cloudinary destroy failed (${res.status})`);
  const body = (await res.json().catch(() => null)) as { result?: unknown } | null;
  const result = typeof body?.result === 'string' ? body.result : '';
  if (result !== 'ok' && result !== 'not found') throw new HttpError(502, 'upstream', 'Unexpected Cloudinary response');
  return { result };
}
