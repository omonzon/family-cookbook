// Signed Cloudinary uploads through our Worker.
//
//   1. POST {worker}/upload/sign   (Firebase ID token) -> { uploadUrl, fields }
//   2. POST uploadUrl, multipart: the signed fields as-is + `file`   (XMLHttpRequest for progress)
//   3. POST {worker}/upload/destroy to delete an asset
//
// The Worker contract is fixed; see PLAN.md §5. Everything with side effects (fetch, XHR, sleep)
// can be injected so tests run without a network.

import { ImageDecodeError, ImageTooLargeError } from './compress';

export type UploadKind = 'cover' | 'step' | 'scan' | 'madeit';

export interface SignResponse {
  uploadUrl: string;
  fields: Record<string, string>;
}

export interface WorkerErrorBody {
  error: { code: string; message: string };
}

export interface UploadResult {
  publicId: string;
  width: number;
  height: number;
  format: string;
}

export type UploadErrorCode =
  | 'unauthenticated' // 401
  | 'forbidden' // 403
  | 'rate_limited' // 429
  | 'bad_request' // 400
  | 'upstream' // 502 and other 5xx
  | 'network'
  | 'unsupported_format'
  | 'unknown';

export type GetToken = () => Promise<string>;

export interface UploadDeps {
  fetch?: typeof fetch;
  createXhr?: () => XMLHttpRequest;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export class UploadError extends Error {
  readonly code: UploadErrorCode;
  readonly status: number | undefined;
  /** Seconds, from a Retry-After header. */
  readonly retryAfter: number | undefined;

  constructor(code: UploadErrorCode, message: string, extra: { status?: number; retryAfter?: number; cause?: unknown } = {}) {
    super(message, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.name = 'UploadError';
    this.code = code;
    this.status = extra.status;
    this.retryAfter = extra.retryAfter;
  }

  /** Worth another attempt: network trouble, rate limiting, or a server-side failure. */
  get retryable(): boolean {
    if (this.message.includes('Firestore returned 429')) return false;
    if (this.code === 'network' || this.code === 'rate_limited') return true;
    return this.status !== undefined && this.status >= 500;
  }
}

export class UploadCancelled extends Error {
  constructor(message = 'Upload cancelled') {
    super(message);
    this.name = 'UploadCancelled';
  }
}

export const MAX_ATTEMPTS = 3;
export const BASE_BACKOFF_MS = 1000;
export const MAX_RETRY_DELAY_MS = 30_000;

// --- helpers --------------------------------------------------------------------------------

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path}`;
}

function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function codeForStatus(status: number): UploadErrorCode {
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 429 || status === 420) return 'rate_limited'; // 420 is Cloudinary's own rate-limit status
  if (status === 400) return 'bad_request';
  if (status >= 500) return 'upstream';
  return 'unknown';
}

const KNOWN_CODES: readonly UploadErrorCode[] = ['unauthenticated', 'forbidden', 'rate_limited', 'bad_request', 'upstream'];

function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function workerError(res: Response): Promise<UploadError> {
  let message = `Worker responded ${res.status}`;
  let code = codeForStatus(res.status);
  try {
    const body: unknown = await res.json();
    if (isRecord(body) && isRecord(body.error)) {
      if (typeof body.error.message === 'string') message = body.error.message;
      const claimed = body.error.code;
      if (typeof claimed === 'string' && (KNOWN_CODES as readonly string[]).includes(claimed)) {
        code = claimed as UploadErrorCode;
      }
    }
  } catch {
    // not JSON: fall back to the status
  }
  console.error(`[Upload Error ${res.status}] ${code} ${message}`);
  return new UploadError(code, message, { status: res.status, retryAfter: parseRetryAfter(res.headers.get('Retry-After')) });
}

async function postJson(
  workerUrl: string,
  path: string,
  getToken: GetToken,
  body: unknown,
  signal: AbortSignal | undefined,
  deps: UploadDeps,
): Promise<unknown> {
  if (signal?.aborted) throw new UploadCancelled();
  let token: string;
  try {
    token = await getToken();
  } catch (cause) {
    throw new UploadError('unauthenticated', 'Could not get an ID token', { cause });
  }
  if (signal?.aborted) throw new UploadCancelled();

  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(joinUrl(workerUrl, path), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (cause) {
    if (isAbortError(cause) || signal?.aborted) throw new UploadCancelled();
    throw new UploadError('network', 'Network request failed', { cause });
  }
  if (!res.ok) throw await workerError(res);
  try {
    return await res.json();
  } catch (cause) {
    throw new UploadError('upstream', 'Worker returned an unreadable response', { status: res.status, cause });
  }
}

// --- worker calls ---------------------------------------------------------------------------

export async function requestSignature(
  workerUrl: string,
  getToken: GetToken,
  familyId: string,
  kind: UploadKind,
  signal?: AbortSignal,
  deps: UploadDeps = {},
): Promise<SignResponse> {
  const data = await postJson(workerUrl, '/upload/sign', getToken, { familyId, kind }, signal, deps);
  if (!isRecord(data) || typeof data.uploadUrl !== 'string' || !isRecord(data.fields)) {
    throw new UploadError('upstream', 'Malformed signature response');
  }
  let url: URL;
  try {
    url = new URL(data.uploadUrl);
  } catch {
    throw new UploadError('upstream', 'Malformed upload URL');
  }
  if (url.protocol !== 'https:') throw new UploadError('upstream', 'Upload URL must be https');
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(data.fields)) {
    if (typeof value !== 'string') throw new UploadError('upstream', 'Malformed signature fields');
    fields[key] = value;
  }
  return { uploadUrl: data.uploadUrl, fields };
}

/**
 * Deletes an upload from the family's folder. It shares the uploader's rate limit (30 a minute per person), so a burst of
 * clean-ups (an import or a book that was left) can be answered 429: only that is asked again, with the same backoff and
 * Retry-After as `uploadPhoto` (final review L3). Callers treat it as best effort and swallow the error.
 */
export async function destroyImage(
  workerUrl: string,
  getToken: GetToken,
  familyId: string,
  publicId: string,
  signal?: AbortSignal,
  deps: UploadDeps & { maxAttempts?: number; random?: () => number } = {},
): Promise<'ok' | 'not found'> {
  const maxAttempts = deps.maxAttempts ?? MAX_ATTEMPTS;
  const sleep = deps.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw new UploadCancelled();
    try {
      const data = await postJson(workerUrl, '/upload/destroy', getToken, { familyId, publicId }, signal, deps);
      if (isRecord(data) && (data.result === 'ok' || data.result === 'not found')) return data.result;
      throw new UploadError('upstream', 'Malformed destroy response');
    } catch (e) {
      if (!(e instanceof UploadError) || e.code !== 'rate_limited' || attempt >= maxAttempts) throw e;
      await sleep(destroyDelayMs(attempt, e.retryAfter, deps.random ?? Math.random), signal);
    }
  }
}

/** The longest a clean-up waits for the limiter: its window is a minute, so a bit more than that. */
export const MAX_DESTROY_DELAY_MS = 65_000;
const DESTROY_JITTER_MS = 1000;

/**
 * How long a clean-up waits after a 429 (final review N3): the full Retry-After (the uploader's 30 s cap would ask again
 * inside the same one-minute window), at least the usual backoff, at most 65 s, plus up to a second of jitter so a burst of
 * clean-ups does not come back in one lump.
 */
export function destroyDelayMs(failedAttempt: number, retryAfterSeconds: number | undefined, random: () => number): number {
  const backoff = BASE_BACKOFF_MS * 2 ** (failedAttempt - 1);
  const asked = retryAfterSeconds === undefined ? 0 : retryAfterSeconds * 1000;
  return Math.min(MAX_DESTROY_DELAY_MS, Math.max(backoff, asked)) + Math.floor(random() * DESTROY_JITTER_MS);
}

/**
 * Item 6: the Worker copies photos of a received transfer into this book's folder
 * (POST /transfers/images, ≤10 ids). Returns source id → new id, or null for one it could not copy;
 * an answer for an id that was not asked, or a new id outside `families/<familyId>/`, is ignored.
 */
export async function copyTransferImages(
  workerUrl: string,
  getToken: GetToken,
  req: { transferId: string; familyId: string; publicIds: string[] },
  signal?: AbortSignal,
  deps: UploadDeps = {},
): Promise<Record<string, string | null>> {
  if (req.publicIds.length < 1 || req.publicIds.length > 10) throw new UploadError('bad_request', 'Between 1 and 10 images per call');
  const data = await postJson(workerUrl, '/transfers/images', getToken, req, signal, deps);
  if (!isRecord(data) || !isRecord(data.copied)) throw new UploadError('upstream', 'Malformed copy response');
  const out: Record<string, string | null> = {};
  const folder = `families/${req.familyId}/`;
  for (const id of req.publicIds) {
    const v = Object.prototype.hasOwnProperty.call(data.copied, id) ? data.copied[id] : null;
    out[id] = typeof v === 'string' && v.startsWith(folder) && isValidPublicIdShape(v) ? v : null;
  }
  return out;
}

const isValidPublicIdShape = (v: string) => v.length <= 300 && /^families\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(v);

// --- Cloudinary upload ----------------------------------------------------------------------

export interface UploadToCloudinaryOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  createXhr?: () => XMLHttpRequest;
}

function cloudinaryError(status: number, responseText: string, retryAfter: number | undefined): UploadError {
  let message = `Cloudinary responded ${status}`;
  try {
    const body: unknown = JSON.parse(responseText);
    if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') message = body.error.message;
  } catch {
    // keep the generic message
  }
  if (status === 400 && /format|not allowed|invalid image|unsupported/i.test(message)) {
    return new UploadError('unsupported_format', message, { status });
  }
  return new UploadError(codeForStatus(status), message, { status, ...(retryAfter === undefined ? {} : { retryAfter }) });
}

function fileNameFor(blob: Blob): string {
  if (blob.type === 'image/webp') return 'photo.webp';
  if (blob.type === 'image/png') return 'photo.png';
  return 'photo.jpg';
}

export function uploadToCloudinary(
  uploadUrl: string,
  fields: Record<string, string>,
  blob: Blob,
  opts: UploadToCloudinaryOptions = {},
): Promise<UploadResult> {
  const { onProgress, signal } = opts;
  return new Promise<UploadResult>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelled());
      return;
    }
    const xhr = (opts.createXhr ?? (() => new XMLHttpRequest()))();
    const onAbort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    xhr.open('POST', uploadUrl);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(1, event.loaded / event.total));
    };
    xhr.onload = () => {
      cleanup();
      const retryAfter = parseRetryAfter(xhr.getResponseHeader('Retry-After'));
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(cloudinaryError(xhr.status, xhr.responseText, retryAfter));
        return;
      }
      try {
        const body: unknown = JSON.parse(xhr.responseText);
        if (
          isRecord(body) &&
          typeof body.public_id === 'string' &&
          typeof body.width === 'number' &&
          typeof body.height === 'number' &&
          typeof body.format === 'string'
        ) {
          resolve({ publicId: body.public_id, width: body.width, height: body.height, format: body.format });
          return;
        }
      } catch {
        // fall through
      }
      reject(new UploadError('upstream', 'Malformed Cloudinary response', { status: xhr.status }));
    };
    xhr.onerror = () => {
      cleanup();
      reject(new UploadError('network', 'Upload network error'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new UploadError('network', 'Upload timed out'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new UploadCancelled());
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('file', blob, fileNameFor(blob)); // file last, as Cloudinary expects
    xhr.send(form);
  });
}

// --- sign + upload with retry ---------------------------------------------------------------

export interface UploadPhotoParams extends UploadDeps {
  workerUrl: string;
  getToken: GetToken;
  familyId: string;
  kind: UploadKind;
  blob: Blob;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Total attempts including the first; default 3. */
  maxAttempts?: number;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelled());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new UploadCancelled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Delay before the next attempt: exponential 1s, 2s, 4s, but never less than Retry-After; capped at 30 s. */
export function retryDelayMs(failedAttempt: number, retryAfterSeconds?: number): number {
  const backoff = BASE_BACKOFF_MS * 2 ** (failedAttempt - 1);
  const asked = retryAfterSeconds === undefined ? 0 : retryAfterSeconds * 1000;
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(backoff, asked));
}

export async function uploadPhoto(params: UploadPhotoParams): Promise<{ publicId: string; width: number; height: number }> {
  const { workerUrl, getToken, familyId, kind, blob, onProgress, signal } = params;
  const maxAttempts = params.maxAttempts ?? MAX_ATTEMPTS;
  const sleep = params.sleep ?? defaultSleep;
  const deps: UploadDeps = {
    ...(params.fetch ? { fetch: params.fetch } : {}),
    ...(params.createXhr ? { createXhr: params.createXhr } : {}),
  };

  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw new UploadCancelled();
    try {
      onProgress?.(0);
      // Signatures carry a timestamp that expires, so every attempt gets a fresh one.
      const { uploadUrl, fields } = await requestSignature(workerUrl, getToken, familyId, kind, signal, deps);
      const result = await uploadToCloudinary(uploadUrl, fields, blob, {
        ...(onProgress ? { onProgress } : {}),
        ...(signal ? { signal } : {}),
        ...(deps.createXhr ? { createXhr: deps.createXhr } : {}),
      });
      onProgress?.(1);
      return { publicId: result.publicId, width: result.width, height: result.height };
    } catch (e) {
      if (e instanceof UploadCancelled) throw e;
      if (signal?.aborted) throw new UploadCancelled();
      if (!(e instanceof UploadError) || !e.retryable || attempt >= maxAttempts) throw e;
      await sleep(retryDelayMs(attempt, e.retryAfter), signal);
    }
  }
}

// --- user-facing messages -------------------------------------------------------------------

export function uploadErrorMessage(e: unknown): string {
  if (e instanceof UploadCancelled) return 'ההעלאה בוטלה';
  if (e instanceof ImageDecodeError) return 'לא הצלחנו לקרוא את התמונה. ייתכן שהפורמט לא נתמך בדפדפן הזה, נסו JPEG או PNG';
  if (e instanceof ImageTooLargeError) return 'התמונה גדולה מדי';
  if (e instanceof UploadError) {
    if (e.message.includes('Firestore returned 429')) {
      return 'מכסת הקריאות היומית של מסד הנתונים (Firebase חינמי) הסתיימה להיום. הפעולה תתחדש עם איפוס המכסה היומית.';
    }
    switch (e.code) {
      case 'unauthenticated':
        return 'צריך להתחבר מחדש כדי להעלות תמונות';
      case 'forbidden':
        return 'אין לך הרשאה להעלות תמונות למשפחה הזו';
      case 'rate_limited':
        return 'יותר מדי העלאות. נסו שוב בעוד דקה';
      case 'network':
        return 'אין חיבור לרשת. בדקו את החיבור ונסו שוב';
      case 'unsupported_format':
        return 'פורמט התמונה לא נתמך';
      case 'bad_request':
        return 'לא ניתן להעלות את התמונה הזו';
      case 'upstream':
        return 'שירות התמונות לא זמין כרגע, נסו שוב עוד רגע';
      case 'unknown':
        break;
    }
  }
  return 'העלאת התמונה נכשלה, נסו שוב';
}
