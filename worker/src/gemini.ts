import type { Env } from './env';
import { HttpError, redactSecrets } from './errors';
import { egressFetch } from './egress';
import { DEFAULT_FALLBACK_MODEL, GEMINI_TIMEOUTS, thinkingConfigFor } from '../../src/model/geminiModels';

// Gemini over REST (PLAN.md §5). The key travels only in the x-goog-api-key header (never in a
// URL, so it can't leak into logs or an upload session URL). The model name is configuration.

export const GEMINI_HOST = 'generativelanguage.googleapis.com';
const API = `https://${GEMINI_HOST}`;
const MODEL_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const DEFAULT_RETRY_SEC = 30;
const FILE_NAME_RE = /^files\/[a-z0-9-]{1,64}$/;
export const TTS_MODEL = 'gemini-2.5-flash-preview-tts';
export const DEFAULT_TTS_VOICE = 'Aoede';

export type Part =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } }
  | { file_data: { file_uri: string; mime_type?: string } };

export interface GeminiDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** Bug 1113b-1 diagnostics: the request id every log line carries (never the key or data). */
  requestId?: string;
  /** Tests run the time limits faster (0.01 = 1/100); production leaves it at 1. */
  timeScale?: number;
}

/** One structured log line per Gemini attempt: ids, model, timings and outcome only. */
function logAttempt(deps: GeminiDeps, entry: Record<string, string | number | boolean>): void {
  console.log(JSON.stringify({ rid: deps.requestId ?? '-', stage: 'gemini', ...entry }));
}

function keyOf(env: Env): string {
  const key = env.GEMINI_API_KEY;
  if (!key) throw new HttpError(503, 'ai_unavailable', 'AI import is not configured');
  return key;
}

export function modelOf(env: Env): string {
  const m = env.GEMINI_MODEL ?? '';
  if (!MODEL_RE.test(m)) throw new HttpError(503, 'ai_unavailable', 'AI model is not configured');
  return m;
}

/** "17s" / "1.5s" (google.rpc.RetryInfo) or a Retry-After header → whole seconds. */
export function retryAfterOf(body: unknown, header: string | null): number {
  const details = (body as { error?: { details?: { retryDelay?: unknown }[] } } | null)?.error?.details;
  const delay = details?.find((d) => typeof d?.retryDelay === 'string')?.retryDelay as string | undefined;
  const m = delay ? /^(\d+(?:\.\d+)?)s$/.exec(delay) : null;
  if (m?.[1]) return Math.min(3600, Math.max(1, Math.ceil(Number(m[1]))));
  const h = Number(header);
  if (Number.isFinite(h) && h > 0) return Math.min(3600, Math.ceil(h));
  return DEFAULT_RETRY_SEC;
}

const KEY_REJECTED_RE = /api[ _-]?key|API_KEY_INVALID|API_KEY_SERVICE_BLOCKED|permission[ _]denied|unauthenticated/i;
const IMAGE_REJECTED_RE = /image|inline[ _]?data|mime|payload size|too large/i;

/**
 * Gemini's error → our error code. With the person's own key, a rejected key or a model their key
 * can't use is theirs to fix, so it gets its own code (bug 1113b-1); with the family's shared key
 * it stays a setup problem (ai_unavailable) that only the maintainer can fix.
 */
async function failure(res: Response, personalKey = false): Promise<HttpError> {
  const body: unknown = await res.json().catch(() => null);
  const err = (body as { error?: { message?: string; status?: string; details?: { reason?: string }[] } } | null)?.error;
  const rawMsg = err?.message;
  const said = `${rawMsg ?? ''} ${err?.status ?? ''} ${(err?.details ?? []).map((d) => d?.reason ?? '').join(' ')}`;
  // Google's own error text stays in the server log only (redacted). It can echo the caller's
  // image data or name the GCP project, so clients get fixed messages. (Security review of PR #10.)
  if (rawMsg && res.status !== 429) console.error('gemini error', res.status, redactSecrets(rawMsg).slice(0, 500));
  if (res.status === 429) {
    const sec = retryAfterOf(body, res.headers.get('Retry-After'));
    return new HttpError(429, 'ai_quota', 'The AI quota is used up for now', { 'Retry-After': String(sec) });
  }
  if (res.status === 413 || (res.status === 400 && IMAGE_REJECTED_RE.test(said) && !KEY_REJECTED_RE.test(said))) {
    return new HttpError(422, 'ai_image_rejected', `The AI service could not use the image (${res.status})`);
  }
  const keyProblem = res.status === 401 || res.status === 403 || (res.status === 400 && KEY_REJECTED_RE.test(said));
  if (personalKey && keyProblem) return new HttpError(401, 'ai_key_rejected', `The personal Gemini key was rejected (${res.status})`);
  if (personalKey && res.status === 404) return new HttpError(404, 'ai_model_unavailable', 'The chosen model is not available for this key');
  // A bad or missing key, a retired model, or a blocked region: a setup problem, not the user's.
  if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
    return new HttpError(503, 'ai_unavailable', `AI service error (${res.status})`);
  }
  // Google overloaded or down for a moment ("high demand"), after the fallback model was tried too.
  // Its own code, so the app says the AI is busy instead of blaming the recipe's site.
  if (RETRYABLE.has(res.status)) {
    return new HttpError(503, 'ai_busy', `The AI service is busy (${res.status})`, { 'Retry-After': String(AI_BUSY_RETRY_SEC) });
  }
  return new HttpError(502, 'upstream', `The AI service answered ${res.status}`);
}

const AI_BUSY_RETRY_SEC = 30;

async function send(out: (u: string, i?: RequestInit) => Promise<Response>, url: string, init: RequestInit): Promise<Response> {
  try {
    return await out(url, init);
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new HttpError(504, 'upstream_timeout', 'The AI service took too long');
    throw new HttpError(502, 'upstream', 'The AI service could not be reached');
  }
}

/** Worth one more try on the light model: overloaded, internal error, or Google's own deadline. */
const RETRYABLE = new Set([500, 502, 503, 504]);

const isMedia = (p: Part) => 'inline_data' in p || 'file_data' in p;

/**
 * One generateContent call answering JSON. Returns the parsed JSON (unvalidated: the caller's Zod
 * schema is the gate).
 *
 * Bug 1113b-1 (a fridge photo always failed): the old chain gave the main model 10 s (including
 * compiling the response schema), then four 15-18 s attempts on fixed models, two of them the same
 * model and one possibly retired, and sent `thinkingBudget: 0` to every model. A photo plus 60
 * recipe summaries takes longer than any of those slots, so every attempt timed out and the person
 * saw "the AI didn't answer". Now: a photo gets one long attempt without the schema compile (the
 * JSON shape is in the prompt and Zod checks the result), thinking is set per model generation,
 * and at most one fallback runs, on the light model, within one total deadline.
 */
export async function generateJson(env: Env, deps: GeminiDeps, req: { system: string; parts: Part[]; schema: object }): Promise<unknown> {
  const out = egressFetch(env, deps.fetch);
  const primary = modelOf(env);
  const key = keyOf(env);
  const personal = env.PERSONAL_GEMINI_KEY === true;
  const media = req.parts.some(isMedia);
  const scale = deps.timeScale && deps.timeScale > 0 ? deps.timeScale : 1;
  const ms = (n: number) => Math.max(1, Math.round(n * scale));
  const started = Date.now();
  const deadline = started + ms(media ? GEMINI_TIMEOUTS.totalMedia : GEMINI_TIMEOUTS.totalText);
  const fallbackModel = env.GEMINI_FALLBACK_MODEL && MODEL_RE.test(env.GEMINI_FALLBACK_MODEL) ? env.GEMINI_FALLBACK_MODEL : DEFAULT_FALLBACK_MODEL;
  const attempts = [
    // Text keeps the response schema (enum ids); a photo skips its compile, which is slow on vision.
    { model: primary, schema: !media, timeoutMs: ms(media ? GEMINI_TIMEOUTS.media : GEMINI_TIMEOUTS.text) },
    ...(fallbackModel !== primary ? [{ model: fallbackModel, schema: false, timeoutMs: Infinity }] : []),
  ];
  const initFor = (a: (typeof attempts)[number], timeoutMs: number): RequestInit => {
    const thinking = thinkingConfigFor(a.model);
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: req.parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(a.schema ? { responseJsonSchema: req.schema } : {}),
          temperature: 0.2,
          ...(thinking ? { thinkingConfig: thinking } : {}),
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    };
  };

  let res: Response | null = null;
  let timedOut = false;
  for (const [i, a] of attempts.entries()) {
    const left = deadline - Date.now();
    if (i > 0 && left < ms(GEMINI_TIMEOUTS.minFallback)) break;
    const timeoutMs = Math.max(1, Math.min(a.timeoutMs, left));
    const t0 = Date.now();
    try {
      const r = await send(out, `${API}/v1beta/models/${a.model}:generateContent`, initFor(a, timeoutMs));
      logAttempt(deps, { attempt: i + 1, model: a.model, schema: a.schema, media, personal, outcome: r.status, ms: Date.now() - t0 });
      if (res) await res.body?.cancel();
      res = r;
      timedOut = false;
      if (!RETRYABLE.has(r.status)) break;
    } catch (e) {
      const timeout = e instanceof HttpError && e.code === 'upstream_timeout';
      logAttempt(deps, { attempt: i + 1, model: a.model, schema: a.schema, media, personal, outcome: timeout ? 'timeout' : 'network', ms: Date.now() - t0 });
      if (!timeout) throw e;
      timedOut = true;
    }
  }
  if (!res || (timedOut && !res.ok)) {
    await res?.body?.cancel();
    throw new HttpError(504, 'upstream_timeout', media ? 'The AI service took too long to look at the photo' : 'The AI service took too long');
  }
  if (!res.ok) throw await failure(res, personal);
  const body = (await res.json().catch(() => null)) as {
    promptFeedback?: { blockReason?: string };
    candidates?: { finishReason?: string; content?: { parts?: { text?: unknown }[] } }[];
  } | null;
  if (body?.promptFeedback?.blockReason) throw new HttpError(422, 'ai_blocked', 'The AI service refused this content');
  const cand = body?.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    .filter((p) => !(p as { thought?: boolean }).thought)
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('');
  if (!text) throw new HttpError(502, 'ai_bad_output', 'The AI returned nothing usable');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(502, 'ai_bad_output', 'The AI returned something that is not JSON');
  }
}

export interface UploadedFile {
  name: string;
  uri: string;
  mimeType: string;
  /** Already processed (state ACTIVE) when the upload finished. */
  active: boolean;
}

/**
 * Option ב (§13ב): the video streams through the Worker into a resumable Gemini File API upload.
 * The browser never sees an upload URL, and the key stays in a header on our side.
 */
export async function uploadFile(env: Env, deps: GeminiDeps, body: ReadableStream, size: number, mimeType: string): Promise<UploadedFile> {
  const out = egressFetch(env, deps.fetch);
  const key = keyOf(env);
  const start = await send(out, `${API}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'recipe-video' } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!start.ok) throw await failure(start);
  await start.body?.cancel();
  const uploadUrl = start.headers.get('X-Goog-Upload-URL');
  let target: URL;
  try {
    target = new URL(uploadUrl ?? '');
  } catch {
    throw new HttpError(502, 'upstream', 'No upload session');
  }
  // Never send the video (or the key) anywhere but Google's own upload host.
  if (target.protocol !== 'https:' || target.hostname !== GEMINI_HOST) throw new HttpError(502, 'upstream', 'Unexpected upload host');
  const up = await send(out, target.href, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Length': String(size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body,
    signal: AbortSignal.timeout(300_000),
  });
  if (!up.ok) throw await failure(up);
  const file = ((await up.json().catch(() => null)) as { file?: { name?: unknown; uri?: unknown; mimeType?: unknown; state?: unknown } } | null)?.file;
  if (typeof file?.name !== 'string' || !FILE_NAME_RE.test(file.name) || typeof file.uri !== 'string') throw new HttpError(502, 'upstream', 'Upload failed');
  // Returned as soon as the file exists, so the caller's try/finally can always delete it:
  // waiting for ACTIVE (which can fail, time out or hit the quota) happens inside that try.
  return { name: file.name, uri: file.uri, mimeType: typeof file.mimeType === 'string' ? file.mimeType : mimeType, active: file.state === 'ACTIVE' };
}

/** Videos are processed before use: poll until ACTIVE (about a minute at most for a reel). */
export async function waitActive(env: Env, deps: GeminiDeps, file: UploadedFile): Promise<void> {
  if (file.active) return;
  const out = egressFetch(env, deps.fetch);
  for (let i = 0; i < 45; i++) {
    const res = await send(out, `${API}/v1beta/${file.name}`, { headers: { 'x-goog-api-key': keyOf(env) }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw await failure(res);
    const state = ((await res.json().catch(() => null)) as { state?: unknown } | null)?.state;
    if (state === 'ACTIVE') return;
    if (state === 'FAILED') throw new HttpError(422, 'unsupported_media', 'The video could not be processed');
    await deps.sleep(2000);
  }
  throw new HttpError(504, 'upstream_timeout', 'The video took too long to process');
}

/** Deletes an uploaded file right after use (Gemini would also drop it after 48 hours). */
export async function deleteFile(env: Env, deps: GeminiDeps, name: string): Promise<void> {
  if (!FILE_NAME_RE.test(name)) return;
  const out = egressFetch(env, deps.fetch);
  try {
    const res = await out(`${API}/v1beta/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': keyOf(env) }, signal: AbortSignal.timeout(15_000) });
    await res.body?.cancel();
  } catch {
    console.error('gemini file delete failed');
  }
}

export interface SpeechResult {
  audio: string;
  mimeType: string;
  sampleRate: number;
}

/** Synthesizes natural Hebrew speech via Gemini's neural TTS model (24kHz PCM base64). */
export async function generateSpeech(env: Env, deps: GeminiDeps, text: string): Promise<SpeechResult> {
  const out = egressFetch(env, deps.fetch);
  const key = keyOf(env);
  const personal = env.PERSONAL_GEMINI_KEY === true;
  const t0 = Date.now();
  const res = await send(out, `${API}/v1beta/models/${TTS_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `קריינות ברורה, טבעית ונעימה בעברית:\n${text}` }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: DEFAULT_TTS_VOICE },
          },
        },
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  logAttempt(deps, { attempt: 1, model: TTS_MODEL, schema: false, media: true, personal, outcome: res.status, ms: Date.now() - t0 });
  if (!res.ok) throw await failure(res, personal);
  const body = (await res.json().catch(() => null)) as {
    candidates?: {
      content?: {
        parts?: {
          inlineData?: { mimeType?: unknown; data?: unknown };
          inline_data?: { mime_type?: unknown; mimeType?: unknown; data?: unknown };
        }[];
      };
    }[];
  } | null;
  const part = body?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data || p.inline_data?.data);
  const rawInline = part?.inlineData ?? part?.inline_data;
  const data = typeof rawInline?.data === 'string' ? rawInline.data : '';
  if (!data) throw new HttpError(502, 'ai_bad_output', 'The AI returned no audio');
  const rawMime =
    (part?.inlineData && typeof part.inlineData.mimeType === 'string' ? part.inlineData.mimeType : '') ||
    (part?.inline_data && typeof part.inline_data.mime_type === 'string' ? part.inline_data.mime_type : '') ||
    (part?.inline_data && typeof part.inline_data.mimeType === 'string' ? part.inline_data.mimeType : '') ||
    'audio/L16;codec=pcm;rate=24000';
  const rateMatch = /(?:rate|sample_rate)=([0-9]+)/i.exec(rawMime);
  const parsedRate = rateMatch?.[1] ? Number(rateMatch[1]) : 24000;
  const sampleRate = Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000 ? parsedRate : 24000;
  return { audio: data, mimeType: rawMime, sampleRate };
}
