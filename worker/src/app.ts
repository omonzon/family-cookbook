import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { JWTVerifyGetKey } from 'jose';
import { verifyCaller, type Caller } from './auth';
import { destroy, familyFolder, madeItFolder, uploadSignature, type UploadKind } from './cloudinary';
import type { Env } from './env';
import { HttpError, errorBody, redactSecrets } from './errors';
import { takeDailyQuota } from './dailyQuota';
import { firestoreBase, requireEditor, requireMember, requireOwner } from './members';
import { advise } from './advise';
import { bulk } from './bulk';
import { BulkRequestSchema } from '../../src/model/bulkSchema';
import { AdviseRequestSchema } from '../../src/model/adviseSchema';
import { NutritionRequestSchema } from '../../src/model/nutritionSchema';
import { nutrition } from './nutrition';
import { profile } from './profile';
import { ProfileRequestSchema } from '../../src/model/profileSchema';
import { checkVideo, extract, extractVideo, optionsFromHeader, type AiDeps } from './ai';
import { generateJson, generateSpeech } from './gemini';
import { fetchImageBytes } from './egress';
import { resolveLink } from './reels';
import { copyTransferImages, parseCopyRequest, readTransferForCopy } from './transfers';
import { ExtractRequestSchema, ImportImageRequestSchema, ImportOptionsSchema, ResolveRequestSchema } from '../../src/model/importSchema';

export interface Deps {
  fetch: typeof fetch;
  now: () => number;
  /** Tests inject a local key set; production uses Google's securetoken JWKS. */
  jwks?: JWTVerifyGetKey;
  /** Waits between polls of a processing video (tests pass an instant one). */
  sleep?: (ms: number) => Promise<void>;
  /** Tests run Gemini's time limits faster (0.01 = 1/100). */
  timeScale?: number;
}

const FAMILY_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PUBLIC_ID = /^[A-Za-z0-9_\-/]{1,300}$/;
const KINDS: readonly UploadKind[] = ['cover', 'step', 'scan', 'madeit'];
const MAX_BODY_BYTES = 2048;
const RETRY_AFTER_SEC = 60;
/** Audit A01-2: uploads and deletes read the caller's role from Firestore every time. */
const FRESH_ROLE = { fresh: true } as const;
/** Photos and PDF pages arrive base64 in JSON: ten compressed pages fit easily. */
const MAX_AI_BODY_BYTES = 20 * 1024 * 1024;
const MAX_ADVISE_BODY_BYTES = 6 * 1024 * 1024;
const MAX_NUTRITION_BODY_BYTES = 64 * 1024;
const MAX_PROFILE_BODY_BYTES = 400 * 1024;
/** "עדכון כל המתכונים": 15 recipes of 60 ingredient rows and 20 short steps, plus the option lists (the app packs ≤200 KB). */
const MAX_BULK_BODY_BYTES = 512 * 1024;
const CUSTOM_KEY_RE = /^(?:AIza[0-9A-Za-z_-]{30,50}|AQ\.[0-9A-Za-z._-]{30,90})$/;
const CUSTOM_MODEL_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/** Bug 1113b-1 diagnostics: where an AI request failed (logged and returned, never the data). */
type Stage = 'auth' | 'limit' | 'request' | 'member' | 'gemini';
type AppEnv = { Bindings: Env; Variables: { caller: Caller; rid: string; stage: Stage } };

function effectiveEnv(c: Context<AppEnv>): Env {
  const rawKey = c.req.header('X-Custom-Gemini-Key')?.trim() ?? '';
  const rawModel = c.req.header('X-Custom-Gemini-Model')?.trim() ?? '';
  const customKey = CUSTOM_KEY_RE.test(rawKey) ? rawKey : undefined;
  // Audit A06-1: a chosen model goes only with the person's own key. The family's shared key
  // stays on the configured model, whatever the client sends.
  if (!customKey) return { ...c.env, PERSONAL_GEMINI_KEY: false };
  const customModel = CUSTOM_MODEL_RE.test(rawModel) ? rawModel : undefined;
  return { ...c.env, GEMINI_API_KEY: customKey, PERSONAL_GEMINI_KEY: true, ...(customModel ? { GEMINI_MODEL: customModel } : {}) };
}

/** 8 lowercase base-36 characters: short enough to read out, never derived from the caller. */
function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => (b % 36).toString(36)).join('');
}

const allowedOrigins = (env: Env) =>
  env.ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'bad_request', 'Expected a JSON object');
  return body as Record<string, unknown>;
}

/**
 * Copy-on-Write photos: whether another family book still uses `publicId`, read from
 * `sharedImageRefs/{publicId with '/' → '__'}` with the caller's token. 'free' only when Firestore
 * confirms it: the doc is missing (404) or lists no book but the caller's. Any other answer (an
 * error status, a malformed doc, a network failure) is 503 `ref_check_failed`: when unsure, the
 * photo stays (the old fail-open check destroyed photos other books still showed).
 */
async function sharedRefState(env: Env, publicId: string, familyId: string, token: string, fetchFn: typeof fetch): Promise<'free' | 'shared'> {
  const refId = publicId.replace(/\//g, '__');
  const url = `${firestoreBase(env)}/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/sharedImageRefs/${encodeURIComponent(refId)}`;
  const failed = () => new HttpError(503, 'ref_check_failed', 'Could not check whether another book uses this photo');
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw failed();
  }
  if (res.status === 404) {
    await res.body?.cancel();
    return 'free';
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw failed();
  }
  const doc = (await res.json().catch(() => null)) as { fields?: { families?: { arrayValue?: { values?: unknown } } } } | null;
  const list = doc?.fields?.families?.arrayValue;
  if (!list || (list.values !== undefined && !Array.isArray(list.values))) throw failed();
  const values = (list.values ?? []) as { stringValue?: unknown }[];
  return values.some((v) => v?.stringValue !== familyId) ? 'shared' : 'free';
}

function familyIdOf(body: Record<string, unknown>): string {
  const f = body.familyId;
  if (typeof f !== 'string' || !FAMILY_ID.test(f)) throw new HttpError(400, 'bad_request', 'Invalid familyId');
  return f;
}

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  // CORS: an exact allowlist per environment. Unknown origins get a 403 with no CORS headers.
  app.use('*', async (c, next) => {
    const origin = c.req.header('Origin');
    if (origin && !allowedOrigins(c.env).includes(origin)) {
      return c.json(errorBody('forbidden_origin', 'Origin not allowed'), 403);
    }
    if (c.req.method === 'OPTIONS') {
      if (!origin) return c.body(null, 204);
      return c.body(null, 204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Family-Id, X-Import-Options, X-Custom-Gemini-Key, X-Custom-Gemini-Model',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      });
    }
    if (c.req.path.startsWith('/ai/')) {
      c.set('rid', newRequestId());
      c.set('stage', 'auth');
    }
    await next();
    const rid = c.get('rid');
    if (rid) c.res.headers.set('X-Request-Id', rid);
    if (origin) {
      c.res.headers.set('Access-Control-Allow-Origin', origin);
      c.res.headers.set('Access-Control-Expose-Headers', 'Retry-After, X-Request-Id, X-Daily-Ai-Remaining');
      c.res.headers.set('Vary', 'Origin');
    }
    c.res.headers.set('Cache-Control', 'no-store');
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
  });

  app.use(
    '/upload/*',
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }),
  );

  // Auth, then the per-user budget (before any Firestore read, so abuse costs us nothing).
  app.use('/upload/*', async (c, next) => {
    const caller = await verifyCaller(c.req.header('Authorization'), c.env, deps);
    const limiter = c.env.UPLOAD_LIMITER;
    if (!limiter) throw new HttpError(503, 'unavailable', 'Rate limiter is not configured');
    const { success } = await limiter.limit({ key: `upload:${caller.uid}` });
    if (!success) throw new HttpError(429, 'rate_limited', 'Too many requests, try again in a minute', { 'Retry-After': String(RETRY_AFTER_SEC) });
    c.set('caller', caller);
    await next();
  });

  // ---- AI import (Phase 5) ----
  app.use('/ai/resolve', bodyLimit({ maxSize: 4096, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  app.use('/ai/extract', bodyLimit({ maxSize: MAX_AI_BODY_BYTES, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  // Phase 6 advisor: 60 recipe summaries plus at most one compressed fridge photo.
  app.use('/ai/advise', bodyLimit({ maxSize: MAX_ADVISE_BODY_BYTES, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  // "חשב מחדש": at most 100 ingredient rows of name, quantity and unit label (about 35 KB of Hebrew).
  app.use('/ai/nutrition', bodyLimit({ maxSize: MAX_NUTRITION_BODY_BYTES, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  // Ratings: 100 ingredient rows plus up to 60 steps of 2000 characters of Hebrew (about 280 KB at most).
  app.use('/ai/profile', bodyLimit({ maxSize: MAX_PROFILE_BODY_BYTES, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  app.use('/ai/bulk', bodyLimit({ maxSize: MAX_BULK_BODY_BYTES, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  app.use('/ai/voice', bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  app.use('/ai/tts', bodyLimit({ maxSize: 4096, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));

  // Auth, then the per-user budget: video has its own, stricter one (it uses far more quota), and
  // the readout its own (cook mode reads every step: it must never use up the import's budget).
  app.use('/ai/*', async (c, next) => {
    const caller = await verifyCaller(c.req.header('Authorization'), c.env, deps);
    c.set('stage', 'limit');
    const isVideo = c.req.path === '/ai/video';
    const isTts = c.req.path === '/ai/tts';
    const isVoice = c.req.path === '/ai/voice';
    const budget = isVideo ? 'video' : isTts ? 'tts' : isVoice ? 'voice' : 'ai';
    const limiter = { video: c.env.VIDEO_LIMITER, tts: c.env.TTS_LIMITER, voice: c.env.VOICE_LIMITER, ai: c.env.AI_LIMITER }[budget];
    if (!limiter) throw new HttpError(503, 'unavailable', 'Rate limiter is not configured');
    const { success } = await limiter.limit({ key: `${budget}:${caller.uid}` });
    if (!success) {
      throw new HttpError(429, 'rate_limited', isVideo ? 'One video at a time, try again in a minute' : 'Too many AI requests, try again in a minute', {
        'Retry-After': String(RETRY_AFTER_SEC),
      });
    }
    // The daily caps on the shared key (S6, S7, S8): the readout and the voice clips have their own
    // counts. X-Daily-Ai-Remaining stays the import's number, so cook mode's calls never set it.
    const cookMode = isTts || isVoice;
    let dailyRemaining: number | null = null;
    if (!effectiveEnv(c).PERSONAL_GEMINI_KEY) {
      const quota = await takeDailyQuota(c.env.DAILY_QUOTA, caller.uid, budget, deps.now());
      if (!quota.allowed) {
        throw new HttpError(
          429,
          'daily_limit_exceeded',
          isTts
            ? 'הגעתם למכסת ההקראה היומית למשתמש. עד מחר ההקראה תהיה בקול של המכשיר, או הגדירו מפתח Gemini אישי בהגדרות החשבון.'
            : isVoice
              ? 'הגעתם למכסת הפקודות הקוליות היומית למשתמש. נסו שוב מחר, השתמשו בכפתורים, או הגדירו מפתח Gemini אישי בהגדרות החשבון.'
              : 'הגעתם למכסת ה-AI היומית למשתמש. נסו שוב מחר או הגדירו מפתח Gemini אישי בהגדרות החשבון.',
          { 'Retry-After': '3600' },
        );
      }
      if (!cookMode) dailyRemaining = quota.remaining;
    }
    c.set('caller', caller);
    c.set('stage', 'request');
    await next();
    if (dailyRemaining !== null) {
      c.res.headers.set('X-Daily-Ai-Remaining', String(dailyRemaining));
    }
  });

  // ---- IMPORT_PLAN G2: the main photo of a dish, fetched for the import review ----
  // The browser can't fetch a photo from another site (CORS, and the app's CSP), so the Worker does,
  // through the same egress layer as /ai/resolve. Order: body size → token → per-user budget
  // (`img:<uid>` on AI_LIMITER, its own counter apart from the AI calls) → role → the one fetch.
  app.use('/import/*', bodyLimit({ maxSize: 4096, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  app.use('/import/*', async (c, next) => {
    const caller = await verifyCaller(c.req.header('Authorization'), c.env, deps);
    const limiter = c.env.AI_LIMITER;
    if (!limiter) throw new HttpError(503, 'unavailable', 'Rate limiter is not configured');
    const { success } = await limiter.limit({ key: `img:${caller.uid}` });
    if (!success) throw new HttpError(429, 'rate_limited', 'Too many requests, try again in a minute', { 'Retry-After': String(RETRY_AFTER_SEC) });
    c.set('caller', caller);
    await next();
  });

  app.post('/import/image', async (c) => {
    const parsed = ImportImageRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    // Editors and owners only (the cached role is enough: this reads a public image, it changes nothing).
    await requireEditor(c.env, parsed.data.familyId, c.get('caller'), deps.fetch);
    const image = await fetchImageBytes(parsed.data.url, c.env, deps.fetch);
    // Only our own headers go back: the sniffed type, never cached, never sniffed again.
    return new Response(image.bytes, {
      headers: { 'Content-Type': image.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  });

  /** Role check, then Gemini: the stage is what a failure gets reported under. */
  const member = async (c: Context<AppEnv>, familyId: string, editor: boolean) => {
    c.set('stage', 'member');
    if (editor) await requireEditor(c.env, familyId, c.get('caller'), deps.fetch);
    else await requireMember(c.env, familyId, c.get('caller'), deps.fetch);
    c.set('stage', 'gemini');
  };

  const aiDeps = (env: Env, uid: string, rid?: string): AiDeps => ({
    fetch: deps.fetch,
    ...(rid ? { requestId: rid } : {}),
    ...(deps.timeScale ? { timeScale: deps.timeScale } : {}),
    sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    takeVideoBudget: async () => {
      const limiter = env.VIDEO_LIMITER;
      if (!limiter) throw new HttpError(503, 'unavailable', 'Rate limiter is not configured');
      if (!(await limiter.limit({ key: `video:${uid}` })).success) {
        throw new HttpError(429, 'rate_limited', 'One video at a time, try again in a minute', { 'Retry-After': String(RETRY_AFTER_SEC) });
      }
    },
  });

  app.post('/ai/resolve', async (c) => {
    const parsed = ResolveRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    await requireEditor(c.env, parsed.data.familyId, c.get('caller'), deps.fetch);
    return c.json(await resolveLink(parsed.data.url, c.env, deps.fetch));
  });

  app.post('/ai/extract', async (c) => {
    const parsed = ExtractRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    // Editors and owners only; checked before any third-party request or AI call.
    await member(c, parsed.data.familyId, true);
    const env = effectiveEnv(c);
    return c.json(await extract(parsed.data, env, aiDeps(env, c.get('caller').uid, c.get('rid'))));
  });

  // Any member, viewers included: the advisor only reads and suggests (saving is the app's job,
  // as a new version, by an editor). Counts against the same per-user AI budget.
  app.post('/ai/advise', async (c) => {
    const parsed = AdviseRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    await member(c, parsed.data.familyId, false);
    const env = effectiveEnv(c);
    return c.json(await advise(parsed.data, env, aiDeps(env, c.get('caller').uid, c.get('rid'))));
  });

  // "חשב מחדש": editors and owners only (a viewer could not save the result). The auth, the per-user
  // per-minute budget and the daily AI count (kind 'ai', the import's) all ran in the /ai/* middleware.
  app.post('/ai/nutrition', async (c) => {
    const parsed = NutritionRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    await member(c, parsed.data.familyId, true);
    const env = effectiveEnv(c);
    return c.json(await nutrition(parsed.data, env, aiDeps(env, c.get('caller').uid, c.get('rid'))));
  });

  // Ratings of a saved recipe: the same gates as "חשב מחדש" (editors only, since only they can save the
  // answer; the import's per-minute and daily AI budget; ai_busy/ai_quota from gemini.ts).
  app.post('/ai/profile', async (c) => {
    const parsed = ProfileRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    await member(c, parsed.data.familyId, true);
    const env = effectiveEnv(c);
    return c.json(await profile(parsed.data, env, aiDeps(env, c.get('caller').uid, c.get('rid'))));
  });

  // "עדכון כל המתכונים": the family's OWNER only, and the role is read fresh from Firestore on every call (a
  // demoted owner is refused at once; this proposes changes to every recipe). The auth, the per-user per-minute
  // budget and the daily AI count (kind 'ai') all ran in the /ai/* middleware, before this role read. Worker
  // only: the browser's personal-key path never calls Gemini for this itself (the key goes in the header, and
  // the owner check stays here).
  app.post('/ai/bulk', async (c) => {
    const parsed = BulkRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'Invalid request');
    c.set('stage', 'member');
    await requireOwner(c.env, parsed.data.familyId, c.get('caller'), deps.fetch, FRESH_ROLE);
    c.set('stage', 'gemini');
    const env = effectiveEnv(c);
    return c.json(await bulk(parsed.data, env, aiDeps(env, c.get('caller').uid, c.get('rid'))));
  });

  /**
   * S7: cook mode names its book (`familyId`); the caller must then be a member of it (viewers
   * included: they cook too). Older apps sent no book id: those calls stay allowed, counted against
   * the caller's own daily cap, until every installed app sends one.
   */
  const cookBook = async (c: Context<AppEnv>, body: Record<string, unknown>) => {
    if (body.familyId === undefined) return;
    await member(c, familyIdOf(body), false);
  };

  app.post('/ai/voice', async (c) => {
    const body = await readJson(c);
    const audio = typeof body.audio === 'string' ? body.audio.trim() : '';
    if (!audio || audio.length > 600_000 || !/^[A-Za-z0-9+/=]+$/.test(audio)) {
      throw new HttpError(400, 'bad_request', 'Invalid audio payload');
    }
    await cookBook(c, body);
    c.set('stage', 'gemini');
    const env = effectiveEnv(c);
    const raw = await generateJson(env, aiDeps(env, c.get('caller').uid, c.get('rid')), {
      system:
        'You transcribe short Hebrew or English cooking voice commands. Return JSON only: {"transcript": "<exact words heard, or empty string if silence/noise>"}. Common commands are: הבא, הבאה, קדימה, הלאה, המשך, הקודם, קודם, אחורה, חזרה, חזור, הקרא, תקריא, הקראה, קרא, מרכיבים, רכיבים, מצרכים, סמן, תסמן, בטל סימון, ביטול סימון, סיום, סיים, סיימתי, יציאה, עצור, הפעל טיימר, טיימר, השהה טיימר, המשך טיימר, עצור טיימר, בטל טיימר, אפס טיימר.',
      parts: [
        { inline_data: { mime_type: 'audio/wav', data: audio } },
        { text: 'Transcribe the spoken voice command into {"transcript": "..."}.' },
      ],
      schema: { type: 'object', properties: { transcript: { type: 'string' } }, required: ['transcript'] },
    });
    const transcript = raw && typeof raw === 'object' && typeof (raw as { transcript?: unknown }).transcript === 'string' ? (raw as { transcript: string }).transcript.trim() : '';
    return c.json({ transcript });
  });

  app.post('/ai/tts', async (c) => {
    const body = await readJson(c);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 1200) {
      throw new HttpError(400, 'bad_request', 'Invalid TTS text');
    }
    await cookBook(c, body);
    c.set('stage', 'gemini');
    const env = effectiveEnv(c);
    return c.json(await generateSpeech(env, aiDeps(env, c.get('caller').uid, c.get('rid')), text));
  });

  app.post('/ai/video', async (c) => {
    const video = checkVideo(c.req.header('Content-Type'), c.req.header('Content-Length'));
    const familyId = c.req.header('X-Family-Id') ?? '';
    if (!FAMILY_ID.test(familyId)) throw new HttpError(400, 'bad_request', 'Invalid familyId');
    const options = ImportOptionsSchema.safeParse(optionsFromHeader(c.req.header('X-Import-Options')));
    if (!options.success) throw new HttpError(400, 'bad_request', 'Invalid options');
    await member(c, familyId, true);
    const body = c.req.raw.body;
    if (!body) throw new HttpError(400, 'bad_request', 'No video');
    const env = effectiveEnv(c);
    return c.json(await extractVideo(env, aiDeps(env, c.get('caller').uid, c.get('rid')), options.data, body, video));
  });

  app.get('/health', (c) => c.json({ ok: true }));

  app.post('/upload/sign', async (c) => {
    const body = await readJson(c);
    const familyId = familyIdOf(body);
    const kind = body.kind;
    if (typeof kind !== 'string' || !KINDS.includes(kind as UploadKind)) throw new HttpError(400, 'bad_request', 'Invalid kind');
    const caller = c.get('caller');
    if (kind === 'madeit') {
      // Phase 7: "הכנתי את זה" is for every member, viewers included, so the photo goes to the
      // caller's own folder (the rules accept only that folder on their own entry).
      if (!FAMILY_ID.test(caller.uid)) throw new HttpError(400, 'bad_request', 'Invalid uid');
      await requireMember(c.env, familyId, caller, deps.fetch, FRESH_ROLE);
      return c.json(await uploadSignature(c.env, familyId, 'madeit', deps.now(), madeItFolder(familyId, caller.uid)));
    }
    await requireEditor(c.env, familyId, caller, deps.fetch, FRESH_ROLE);
    return c.json(await uploadSignature(c.env, familyId, kind as UploadKind, deps.now()));
  });

  // ---- Item 6: the photos of a received transfer, copied into the receiving book's folder ----
  // Order: body size → token → the per-user upload budget → fresh role (owner/editor of familyId) →
  // the transfer doc, read with the caller's token → one signed Cloudinary upload per image.
  app.use('/transfers/*', bodyLimit({ maxSize: 4096, onError: (c) => c.json(errorBody('payload_too_large', 'Request body too large'), 413) }));
  app.use('/transfers/*', async (c, next) => {
    const caller = await verifyCaller(c.req.header('Authorization'), c.env, deps);
    const limiter = c.env.UPLOAD_LIMITER;
    if (!limiter) throw new HttpError(503, 'unavailable', 'Rate limiter is not configured');
    const { success } = await limiter.limit({ key: `upload:${caller.uid}` });
    if (!success) throw new HttpError(429, 'rate_limited', 'Too many requests, try again in a minute', { 'Retry-After': String(RETRY_AFTER_SEC) });
    c.set('caller', caller);
    await next();
  });

  app.post('/transfers/images', async (c) => {
    const req = parseCopyRequest(await readJson(c));
    const caller = c.get('caller');
    await requireEditor(c.env, req.familyId, caller, deps.fetch, FRESH_ROLE);
    const transfer = await readTransferForCopy(c.env, req.transferId, req.familyId, caller, deps.now(), deps.fetch);
    return c.json({ copied: await copyTransferImages(c.env, req, transfer, deps.now(), deps.fetch) });
  });

  app.post('/upload/destroy', async (c) => {
    const body = await readJson(c);
    const familyId = familyIdOf(body);
    const publicId = body.publicId;
    if (typeof publicId !== 'string' || !PUBLIC_ID.test(publicId) || publicId.split('/').some((s) => s === '' || s === '.' || s === '..')) {
      throw new HttpError(400, 'bad_request', 'Invalid publicId');
    }
    if (!publicId.startsWith(`${familyFolder(familyId)}/`)) {
      throw new HttpError(403, 'outside_family_folder', 'The image is not in this family’s folder');
    }
    const caller = c.get('caller');
    // A member may remove photos from their own madeit folder; everything else is editors-only.
    if (FAMILY_ID.test(caller.uid) && publicId.startsWith(`${madeItFolder(familyId, caller.uid)}/`)) {
      await requireMember(c.env, familyId, caller, deps.fetch, FRESH_ROLE);
    } else {
      await requireEditor(c.env, familyId, caller, deps.fetch, FRESH_ROLE);
    }
    if ((await sharedRefState(c.env, publicId, familyId, caller.token, deps.fetch)) === 'shared') {
      return c.json({ result: 'ok' }); // another book still uses the photo: keep it
    }
    return c.json(await destroy(c.env, publicId, deps.now(), deps.fetch));
  });

  app.notFound((c) => c.json(errorBody('not_found', 'No such endpoint'), 404));

  app.onError((err, c) => {
    const rid = c.get('rid');
    const stage = c.get('stage');
    const diag = rid ? { requestId: rid, stage } : undefined;
    if (rid) {
      // One line per failed AI request: id, path, stage and code. Never the key, token or data.
      const code = err instanceof HttpError ? err.code : 'internal';
      console.error(JSON.stringify({ rid, path: c.req.path, stage, code, status: err instanceof HttpError ? err.status : 500 }));
    }
    if (err instanceof HttpError) {
      const retry = err.headers['Retry-After'] ? Number(err.headers['Retry-After']) : undefined;
      return c.json(errorBody(err.code, err.message, retry, diag), err.status as 400, err.headers);
    }
    console.error('unhandled', err instanceof Error ? redactSecrets(err.message) : 'unknown');
    return c.json(errorBody('internal', 'Something went wrong', undefined, diag), 500);
  });

  return app;
}
