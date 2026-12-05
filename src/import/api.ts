import { ImportError, shouldRetryOnWorker } from '../ai/aiError';
import { directExtract, hasPersonalGeminiKey } from '../ai/directGemini';
import { getCustomAiHeaders } from '../ai/keyStore';
import { CLIENT_AI_TIMEOUT_MS } from '../model/geminiModels';
import {
  IMPORT_LIMITS,
  maxRecipesFor,
  ResolveResponseSchema,
  allowedIdsOf,
  extractResponseSchema,
  type ExtractRequest,
  type ExtractResponse,
  type ImportOptions,
  type ResolveResponse,
} from '../model/importSchema';
import { stripPersonalData } from '../model/privacy';
import { countAiUse } from '../usage/estimate';

// Calls to the Worker's /ai/* endpoints. Every response is validated again here with the same
// Zod schema the Worker used (PLAN.md §7.5): ids the family doesn't have are dropped, text is
// cleaned, and anything malformed is an error, never shown.

export { ImportError };

export interface ImportDeps {
  workerUrl: string;
  getToken: () => Promise<string>;
  fetch?: typeof fetch;
  /** How long the browser waits for the Worker (tests shorten it). */
  timeoutMs?: number;
  /**
   * UX D1: called the moment the request has been handed to the network (the token is in hand, the
   * body is built): from here on the person is waiting for the answer. The browser's fetch offers no
   * later "body fully uploaded" event, so this is the last real signal before the response.
   */
  onSent?: () => void;
  /** Cancels the request (the person left the screen: nobody is waiting for the answer any more). */
  signal?: AbortSignal;
}

/** Calls whose answer comes from Gemini: the browser gives up a little after the Worker would. */
const TIMED_PATHS = new Set(['/ai/resolve', '/ai/extract', '/ai/advise', '/ai/generate', '/ai/nutrition', '/ai/profile', '/ai/bulk']);
/** DOMException isn't an Error subclass everywhere (jsdom, older WebKit): check the name. */
const isTimeout = (e: unknown) => {
  const name = (e as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
};

/** A Worker error answer (`{error:{code,message,…}}`) as an ImportError with the Worker's code. */
function workerError(res: Response, body: unknown, path: string): ImportError {
  const err = (body as { error?: { code?: unknown; message?: unknown; retryAfterSec?: unknown; requestId?: unknown; stage?: unknown } } | null)?.error;
  const retry = typeof err?.retryAfterSec === 'number' ? err.retryAfterSec : Number(res.headers.get('Retry-After')) || undefined;
  const msg = typeof err?.message === 'string' ? err.message : 'error';
  const requestId = typeof err?.requestId === 'string' ? err.requestId : (res.headers.get('X-Request-Id') ?? undefined);
  const stage = typeof err?.stage === 'string' ? err.stage : undefined;
  // Diagnostics without data: the code, the stage and the id that matches the Worker's log line.
  console.error(`[AI error ${res.status}]`, JSON.stringify({ path, code: err?.code, stage, requestId }), msg);
  return new ImportError(typeof err?.code === 'string' ? err.code : 'unknown', res.status, msg, retry, { requestId, stage });
}

/** One authenticated call to the Worker; errors become ImportError with the Worker's code. */
export async function call(deps: ImportDeps, path: string, init: RequestInit): Promise<unknown> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    const token = await deps.getToken();
    const customHeaders = getCustomAiHeaders(path);
    const pending = f(`${deps.workerUrl}${path}`, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        ...customHeaders,
        Authorization: `Bearer ${token}`,
      },
      ...(TIMED_PATHS.has(path) || deps.signal ? { signal: anySignal([deps.signal, TIMED_PATHS.has(path) ? AbortSignal.timeout(deps.timeoutMs ?? CLIENT_AI_TIMEOUT_MS) : undefined]) } : {}),
    });
    deps.onSent?.();
    res = await pending;
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (isTimeout(e)) {
      console.warn(JSON.stringify({ stage: 'client', path, outcome: 'timeout' }));
      throw new ImportError('upstream_timeout', 0, 'the browser stopped waiting', undefined, { stage: 'client' });
    }
    throw new ImportError('network', 0, 'network', undefined, { stage: 'client' });
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw workerError(res, body, path);
  // Phase 7: the owner's usage page estimates today's Gemini calls from this device's count.
  if (path === '/ai/extract' || path === '/ai/video' || path === '/ai/advise' || path === '/ai/nutrition' || path === '/ai/profile' || path === '/ai/bulk') {
    try {
      countAiUse(localStorage);
    } catch {
      /* no storage */
    }
  }
  return body;
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function resolveLink(deps: ImportDeps, familyId: string, url: string): Promise<ResolveResponse> {
  const parsed = ResolveResponseSchema.safeParse(await call(deps, '/ai/resolve', json({ familyId, url })));
  if (!parsed.success) throw new ImportError('ai_bad_output', 502, 'bad response');
  return parsed.data;
}

function validate(body: unknown, options: ImportOptions, maxRecipes?: number): ExtractResponse {
  const parsed = extractResponseSchema(allowedIdsOf(options), maxRecipes).safeParse(body);
  if (!parsed.success) throw new ImportError('ai_bad_output', 502, 'bad response');
  return parsed.data;
}

export async function extract(deps: ImportDeps, req: ExtractRequest): Promise<ExtractResponse> {
  // The Worker strips personal data too; doing it here means it never leaves the device.
  const body = req.mode === 'text' ? { ...req, text: stripPersonalData(req.text) } : req;
  // Photos, PDF pages and windows of a cookbook may hold more recipes than text or a link.
  const max = maxRecipesFor(req.mode);
  if (hasPersonalGeminiKey() && (body.mode === 'text' || body.mode === 'images')) {
    try {
      const pending = directExtract(body, deps.fetch);
      deps.onSent?.();
      return validate(await pending, req.options, max);
    } catch (e) {
      // Bug 1113b-1: a rejected key, the quota or a timeout would fail the same way on the
      // Worker (same key), so the person gets that reason now. Network or odd output: try it.
      if (!shouldRetryOnWorker(e)) throw e;
    }
  }
  return validate(await call(deps, '/ai/extract', json(body)), req.options, max);
}

function base64url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The person's own video file, streamed through the Worker to Gemini and deleted there after. */
export async function extractVideo(deps: ImportDeps, familyId: string, options: ImportOptions, file: Blob): Promise<ExtractResponse> {
  const body = await call(deps, '/ai/video', {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'video/mp4', 'X-Family-Id': familyId, 'X-Import-Options': base64url(JSON.stringify(options)) },
    body: file,
  });
  return validate(body, options);
}

/** The Worker caps an image at 8 MB; a bigger answer is refused here too (the browser never trusts the cap alone). */
const IMPORT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const IMPORT_IMAGE_TIMEOUT_MS = 25_000;
const IMPORT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** One signal that fires when any of them does (AbortSignal.any isn't in every browser the app supports). */
function anySignal(signals: readonly (AbortSignal | undefined)[]): AbortSignal {
  const ctl = new AbortController();
  for (const s of signals) {
    if (!s) continue;
    if (s.aborted) {
      ctl.abort();
      break;
    }
    s.addEventListener('abort', () => ctl.abort(), { once: true });
  }
  return ctl.signal;
}

/**
 * IMPORT_PLAN G4: the main photo of a page or post, fetched by the Worker (`POST /import/image`; the
 * browser can't fetch it itself: CORS and the app's CSP). Same token and error mapping as the AI
 * calls, but never the person's own Gemini key (nothing here is Gemini). The answer must really be an
 * image of a type the Worker serves, non-empty and within 8 MB. Resolves to the bytes as a Blob.
 */
export async function fetchImportImage(deps: ImportDeps, familyId: string, url: string, signal?: AbortSignal): Promise<Blob> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    const token = await deps.getToken();
    res = await f(`${deps.workerUrl}/import/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ familyId, url }),
      signal: anySignal([signal, AbortSignal.timeout(deps.timeoutMs ?? IMPORT_IMAGE_TIMEOUT_MS)]),
    });
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (isTimeout(e)) throw new ImportError('upstream_timeout', 0, 'the browser stopped waiting', undefined, { stage: 'client' });
    throw new ImportError('network', 0, 'network', undefined, { stage: 'client' });
  }
  if (!res.ok) throw workerError(res, await res.json().catch(() => null), '/import/image');
  const type = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!IMPORT_IMAGE_TYPES.includes(type)) throw new ImportError('image_type', 415, 'not an image');
  let blob: Blob;
  try {
    blob = await res.blob();
  } catch (e) {
    throw new ImportError(isTimeout(e) ? 'upstream_timeout' : 'network', 0, 'the image did not arrive', undefined, { stage: 'client' });
  }
  if (blob.size === 0) throw new ImportError('image_unavailable', 502, 'empty image');
  if (blob.size > IMPORT_IMAGE_MAX_BYTES) throw new ImportError('image_too_large', 413, 'image too large');
  return blob.type === type ? blob : new Blob([blob], { type });
}

/** Seconds to wait before trying again: what the server asked, doubling on repeats (max 10 min). */
export function retryWaitSec(attempt: number, retryAfterSec: number | undefined): number {
  const backoff = 15 * 2 ** Math.max(0, attempt - 1);
  return Math.min(600, Math.max(retryAfterSec ?? 0, backoff));
}

export function importErrorMessage(e: unknown, waitSec?: number): string {
  const code = e instanceof ImportError ? e.code : 'unknown';
  const wait = waitSec ?? (e instanceof ImportError ? e.retryAfterSec : undefined);
  const inSec = wait ? ` בעוד ${wait} שניות` : ' בעוד כמה דקות';
  switch (code) {
    case 'post_unavailable':
      return 'הפוסט לא זמין: אולי הוא פרטי, נמחק, או שפג תוקפו. אפשר להעלות את הסרטון או להדביק את הטקסט.';
    case 'ai_quota':
      return `המכסה החינמית של ה-AI נגמרה לעכשיו. אפשר לנסות שוב${inSec}.`;
    case 'ai_busy':
      return `שירות ה-AI של Google עמוס כרגע. זה בדרך כלל עובר תוך כמה דקות, אפשר לנסות שוב${inSec}.`;
    case 'rate_limited':
      return `יותר מדי ייבואים ברצף. אפשר לנסות שוב${inSec}.`;
    case 'blocked_url':
      return 'אי אפשר לייבא מהקישור הזה. צריך קישור https רגיל לאתר מתכונים או לפוסט.';
    case 'unsupported_url':
      return 'הקישור הזה לא מוביל לפוסט, לריל או לסרטון.';
    case 'page_not_found':
      return 'העמוד לא נמצא. כדאי לבדוק את הקישור.';
    case 'unsupported_content':
      return 'הקישור לא מוביל לעמוד אינטרנט (אולי לקובץ). אפשר להוריד אותו ולייבא כקובץ.';
    case 'payload_too_large':
      return 'הקובץ או העמוד גדולים מדי לייבוא.';
    case 'upstream_timeout':
    case 'upstream':
      if (e instanceof ImportError && e.message.includes('Firestore returned 429')) {
        return 'מכסת הקריאות היומית של מסד הנתונים (Firebase חינמי) הסתיימה להיום. הייבוא יתחדש עם איפוס המכסה היומית.';
      }
      return 'האתר לא ענה כמו שצריך. אפשר לנסות שוב בעוד רגע.';
    case 'ai_unavailable':
      return 'ייבוא בעזרת AI לא זמין כרגע. אפשר להקליד את המתכון ידנית.';
    case 'ai_key_rejected':
      return 'Google דחתה את מפתח ה-Gemini האישי שלכם. כדאי לבדוק את המפתח בהגדרות.';
    case 'ai_model_unavailable':
      return 'המודל שנבחר למפתח האישי לא זמין יותר. אפשר להריץ שוב את בדיקת המפתח בהגדרות.';
    case 'ai_image_rejected':
      return 'ה-AI לא הצליח לקרוא את התמונה. אפשר לנסות תמונה חדה יותר.';
    case 'ai_bad_output':
    case 'ai_blocked':
      return 'לא הצלחנו לקרוא מתכון מהמקור הזה. אפשר לנסות שוב או להקליד ידנית.';
    case 'forbidden':
      return 'רק מי שעורך את הספר יכול לייבא מתכונים.';
    case 'unauthenticated':
    case 'email_unverified':
      return 'צריך להתחבר מחדש כדי לייבא.';
    case 'unsupported_media':
      return 'הסרטון בפורמט שלא נתמך. אפשר לנסות mp4 או mov.';
    case 'network':
      return 'אין חיבור לרשת. הייבוא צריך חיבור.';
    case 'bad_request':
      return 'משהו בבקשה לא תקין. אפשר לנסות שוב.';
    default:
      return 'משהו השתבש בייבוא. אפשר לנסות שוב.';
  }
}

export const VIDEO_LIMITS = { bytes: IMPORT_LIMITS.videoBytes, seconds: IMPORT_LIMITS.videoSeconds };
