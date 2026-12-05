import { ImportError } from './aiError';
import { looksLikeGeminiKey } from './aiKeyFormat';
import { GEMINI_TIMEOUTS, thinkingConfigFor } from '../model/geminiModels';
import { getAiKeyConfig } from './keyStore';
import type { AdviseRequestParsed } from '../model/adviseSchema';
import { aiResultSchema, maxRecipesFor, allowedIdsOf, bookFieldsWithin, coversWithin, type ExtractRequest } from '../model/importSchema';
import { stripPersonalData } from '../model/privacy';
import type { Part } from '../../worker/src/gemini';
import { ADVISE_PROMPT, SYSTEM_PROMPT, adviceParts, photoPartsOf, userParts, type AdviceData } from '../../worker/src/prompt';

// Personal Gemini key (audit A05; 1113b): the browser calls Gemini itself with the person's key.
// The prompts, the scope guard and the untrusted-data blocks are the Worker's own (one source of
// truth since 1113b item 4; this file used to keep a copy that had drifted), and every answer goes
// through the same Zod schemas as the Worker path before anything is shown.

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_DIRECT_MODEL = 'gemini-3.5-flash';

/** Ids are never text: a generated id can hold a run of digits that looks like a phone number. */
const ID_KEYS = new Set(['id', 'unitId', 'familyId', 'options', 'mode', 'adaptation']);

function stripStrings<T>(v: T): T {
  if (typeof v === 'string') return stripPersonalData(v) as T;
  if (Array.isArray(v)) return v.map((x: unknown) => stripStrings(x)) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = ID_KEYS.has(k) ? x : stripStrings(x);
    return out as T;
  }
  return v;
}

async function callDirectGeminiJson(system: string, parts: Part[], kind: 'chat' | 'extract', fetchFn: typeof fetch = fetch): Promise<unknown> {
  const cfg = getAiKeyConfig();
  const key = cfg.geminiKey.trim();
  if (!key || !looksLikeGeminiKey(key)) throw new Error('No personal Gemini API key configured');
  const chosen =
    kind === 'chat'
      ? cfg.chosenModels?.chat || cfg.modelCheck?.chosenModels.chat
      : cfg.chosenModels?.extract || cfg.modelCheck?.chosenModels.extract;
  const model = (chosen ?? '').trim() || DEFAULT_DIRECT_MODEL;
  const media = parts.some((p) => 'inline_data' in p || 'file_data' in p);
  const thinking = thinkingConfigFor(model);
  const t0 = Date.now();
  const log = (outcome: string | number) => console.warn(JSON.stringify({ stage: 'direct-gemini', model, media, outcome, ms: Date.now() - t0 }));
  let res: Response;
  try {
    res = await fetchFn(`${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
          ...(thinking ? { thinkingConfig: thinking } : {}),
        },
      }),
      // Bug 1113b-1: a photo with thinking needs far more than text.
      signal: AbortSignal.timeout(media ? GEMINI_TIMEOUTS.media : GEMINI_TIMEOUTS.text),
    });
  } catch (e) {
    // DOMException isn't an Error subclass everywhere (jsdom, older WebKit): check the name.
    const name = (e as { name?: unknown } | null)?.name;
    const timeout = name === 'TimeoutError' || name === 'AbortError';
    log(timeout ? 'timeout' : 'network');
    if (timeout) throw new ImportError('upstream_timeout', 0, 'Gemini took too long', undefined, { stage: 'direct-gemini' });
    throw new ImportError('network', 0, 'network', undefined, { stage: 'direct-gemini' });
  }
  log(res.status);
  if (!res.ok) throw await directFailure(res);
  const body = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: unknown; thought?: boolean }[] } }[];
  } | null;
  const rawText = (body?.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    throw new ImportError('ai_bad_output', 502, 'not JSON', undefined, { stage: 'direct-gemini' });
  }
}

const KEY_REJECTED_RE = /api[ _-]?key|API_KEY_INVALID|API_KEY_SERVICE_BLOCKED|permission[ _]denied|unauthenticated/i;
const IMAGE_REJECTED_RE = /image|inline[ _]?data|mime|payload size|too large/i;

/** The same mapping as the Worker's (worker/src/gemini.ts → failure) for the person's own key. */
async function directFailure(res: Response): Promise<ImportError> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string; status?: string; details?: { reason?: string; retryDelay?: string }[] } } | null;
  const err = body?.error;
  const said = `${err?.message ?? ''} ${err?.status ?? ''} ${(err?.details ?? []).map((d) => d?.reason ?? '').join(' ')}`;
  const diag = { stage: 'direct-gemini' };
  if (res.status === 429) {
    const delay = err?.details?.find((d) => typeof d?.retryDelay === 'string')?.retryDelay;
    const m = delay ? /^(\d+(?:\.\d+)?)s$/.exec(delay) : null;
    return new ImportError('ai_quota', 429, 'quota', m?.[1] ? Math.ceil(Number(m[1])) : undefined, diag);
  }
  if (res.status === 413 || (res.status === 400 && IMAGE_REJECTED_RE.test(said) && !KEY_REJECTED_RE.test(said))) return new ImportError('ai_image_rejected', 422, 'image', undefined, diag);
  if (res.status === 401 || res.status === 403 || (res.status === 400 && KEY_REJECTED_RE.test(said))) return new ImportError('ai_key_rejected', 401, 'key', undefined, diag);
  if (res.status === 404) return new ImportError('ai_model_unavailable', 404, 'model', undefined, diag);
  if (res.status === 400) return new ImportError('bad_request', 400, 'bad request', undefined, diag);
  return new ImportError('upstream', res.status, `Gemini answered ${res.status}`, undefined, diag);
}

export function hasPersonalGeminiKey(): boolean {
  const key = getAiKeyConfig().geminiKey.trim();
  return key.length > 0 && looksLikeGeminiKey(key);
}

const imagePart = (img: { mimeType: string; data: string } | undefined): { image: Part } | Record<string, never> =>
  img ? { image: { inline_data: { mime_type: img.mimeType, data: img.data } } } : {};

/** The same data the Worker builds (worker/src/advise.ts → dataOf). */
function adviceDataOf(req: AdviseRequestParsed): AdviceData {
  if (req.mode === 'check-plan') return stripStrings({ mode: 'check-plan', diets: req.diets, proteinTargetG: req.proteinTargetG, dishes: req.dishes });
  if (req.mode === 'ask')return stripStrings({ mode: 'ask', question: req.question, recipe: req.recipe });
  if (req.mode === 'adapt') {
    const text = stripStrings({ mode: 'adapt' as const, question: req.question, adaptation: req.adaptation, missing: req.missing, recipe: req.recipe, options: req.options });
    return { ...text, ...photoPartsOf(req.images) };
  }
  if (req.mode === 'search') return stripStrings({ mode: 'search', question: req.question, recipes: req.recipes });
  if (req.mode === 'generate') {
    const text = stripStrings({ question: req.question, ingredients: req.ingredients });
    return { mode: 'generate', ...text, options: req.options, ...imagePart(req.image) };
  }
  const text = stripStrings({ question: req.question, ingredients: req.ingredients, recipes: req.recipes });
  return { mode: 'ingredients', ...text, ...imagePart(req.image) };
}

const VOICE_SYSTEM_PROMPT =
  'You transcribe short Hebrew or English cooking voice commands. Return JSON only: {"transcript": "<exact words heard, or empty string if silence/noise>"}. Common commands are: הבא, הבאה, קדימה, הלאה, המשך, הקודם, קודם, אחורה, חזרה, חזור, הקרא, תקריא, הקראה, קרא, מרכיבים, רכיבים, מצרכים, סמן, תסמן, בטל סימון, ביטול סימון, סיום, סיים, סיימתי, יציאה, עצור, הפעל טיימר, טיימר, השהה טיימר, המשך טיימר, עצור טיימר, בטל טיימר, אפס טיימר.';

export async function directSynthesizeSpeech(text: string, signal?: AbortSignal, fetchFn: typeof fetch = fetch): Promise<{ audio: string; mimeType: string; sampleRate: number } | null> {
  const cfg = getAiKeyConfig();
  const key = cfg.geminiKey.trim();
  if (!key || !looksLikeGeminiKey(key)) return null;
  const clean = text.trim().slice(0, 1200);
  if (!clean) return null;
  try {
    const res = await fetchFn(`${GEMINI_API_BASE}/gemini-2.5-flash-preview-tts:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `קריינות ברורה, טבעית ונעימה בעברית:\n${clean}` }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } },
        },
      }),
      ...(signal ? { signal } : { signal: AbortSignal.timeout(15_000) }),
    });
    if (!res.ok) return null;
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
    if (!data) return null;
    const rawMime =
      (part?.inlineData && typeof part.inlineData.mimeType === 'string' ? part.inlineData.mimeType : '') ||
      (part?.inline_data && typeof part.inline_data.mime_type === 'string' ? part.inline_data.mime_type : '') ||
      (part?.inline_data && typeof part.inline_data.mimeType === 'string' ? part.inline_data.mimeType : '') ||
      'audio/L16;codec=pcm;rate=24000';
    const rateMatch = /(?:rate|sample_rate)=([0-9]+)/i.exec(rawMime);
    const parsedRate = rateMatch?.[1] ? Number(rateMatch[1]) : 24000;
    const sampleRate = Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000 ? parsedRate : 24000;
    return { audio: data, mimeType: rawMime, sampleRate };
  } catch {
    return null;
  }
}

export async function directTranscribeVoice(wavBase64: string, fetchFn?: typeof fetch): Promise<string> {
  const raw = await callDirectGeminiJson(
    VOICE_SYSTEM_PROMPT,
    [
      { inline_data: { mime_type: 'audio/wav', data: wavBase64 } },
      { text: 'Transcribe the spoken voice command into {"transcript": "..."}.' },
    ],
    'chat',
    fetchFn,
  );
  if (raw && typeof raw === 'object' && typeof (raw as { transcript?: unknown }).transcript === 'string') {
    return (raw as { transcript: string }).transcript.trim();
  }
  return '';
}

export async function directAdvise(req: AdviseRequestParsed, fetchFn?: typeof fetch): Promise<unknown> {
  return callDirectGeminiJson(ADVISE_PROMPT, adviceParts(adviceDataOf(req)), 'chat', fetchFn);
}

export async function directExtract(req: ExtractRequest, fetchFn?: typeof fetch): Promise<unknown> {
  if (req.mode === 'text') {
    const cleaned = stripPersonalData(req.text);
    const raw = await callDirectGeminiJson(SYSTEM_PROMPT, userParts(req.options, 'pasted text', { text: cleaned }), 'extract', fetchFn);
    const parsed = aiResultSchema(allowedIdsOf(req.options)).parse(raw);
    const source = { kind: 'manual' as const, platform: null, url: null, urlHash: null, author: null, authorUrl: null, extractedFrom: ['text' as const], originalText: cleaned.slice(0, 20_000) };
    if (parsed.recipes.length === 0) return { status: 'no_recipe', source, reason: parsed.noRecipeReason || 'לא נמצא מתכון בטקסט.' };
    return { status: 'ok', via: 'ai', recipes: coversWithin(parsed.recipes, 0), source };
  }
  if (req.mode === 'images') {
    const media: Part[] = req.images.map((item) => ({ inline_data: { mime_type: item.mimeType, data: item.data } }));
    // F3: the same framing sentence and limits as the Worker's: a window of a cookbook (the request schema checks it).
    const frame = req.window && req.from === 'pdf' ? { start: req.window.start, total: req.window.total, pictures: media.length } : undefined;
    const raw = await callDirectGeminiJson(SYSTEM_PROMPT, userParts(req.options, req.from === 'pdf' ? 'PDF pages' : 'recipe photos', { media }, frame), 'extract', fetchFn);
    const parsed = aiResultSchema(allowedIdsOf(req.options), maxRecipesFor(req.mode)).parse(raw);
    const source = { kind: 'scan' as const, platform: null, url: null, urlHash: null, author: null, authorUrl: null, extractedFrom: [req.from], originalText: '' };
    if (parsed.recipes.length === 0) return { status: 'no_recipe', source, reason: parsed.noRecipeReason || 'לא נמצא מתכון בקובץ.' };
    return { status: 'ok', via: 'ai', recipes: bookFieldsWithin(coversWithin(parsed.recipes, req.images.length), frame ? req.images.length : null), source };
  }
  throw new Error('Unsupported direct extract mode');
}
