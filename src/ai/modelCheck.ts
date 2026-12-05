import { GEMINI_HOST } from '../../worker/src/gemini';

/**
 * Gemini model availability & tier probe.
 * Ported from TravelPlatform (`src/services/modelCheck.ts`).
 *
 * When a user saves or re-checks their personal Gemini API key, we ping a curated list
 * of candidate models sorted strongest -> lightest, record which ones respond with 200 OK,
 * and auto-select the strongest working model.
 */

export const CANDIDATE_MODELS = [
  'gemini-3.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
] as const;

export type CandidateModel = (typeof CANDIDATE_MODELS)[number];

export type ModelProbeStatus =
  | 'available'
  | 'quota_exhausted'
  | 'not_found'
  | 'invalid_key'
  | 'network_error';

export interface ModelProbeEntry {
  model: string;
  status: ModelProbeStatus;
  latencyMs?: number;
  httpStatus?: number;
  message?: string;
}

export type DetectedTier = 'paid' | 'free' | 'unverified' | 'invalid';

export interface ChosenModels {
  chat: string;
  extract: string;
}

export interface ModelCheckRecord {
  checkedAt: string;
  detectedTier: DetectedTier;
  chosenModels: ChosenModels;
  entries: ModelProbeEntry[];
}

export interface ModelCheckOptions {
  /** Override fetch in unit tests. */
  fetchImpl?: typeof fetch;
  /** Per-model timeout in ms (default 8000). */
  timeoutMs?: number;
  /** Called as each model finishes probing so the UI can animate progress. */
  onProgress?: (entry: ModelProbeEntry, completed: number, total: number) => void;
}

const PROBE_BASE = `https://${GEMINI_HOST}/v1beta/models`;

function classifyResponse(status: number, bodyText: string): { status: ModelProbeStatus; message?: string } {
  if (status >= 200 && status < 300) {
    return { status: 'available' };
  }
  const lower = bodyText.toLowerCase();
  if (
    status === 400 &&
    (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('invalid api key'))
  ) {
    return { status: 'invalid_key', message: 'המפתח אינו תקין' };
  }
  if (status === 401 || status === 403) {
    if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('unauthenticated')) {
      return { status: 'invalid_key', message: 'המפתח נדחה (401/403)' };
    }
    return { status: 'quota_exhausted', message: `הגישה למודל מוגבלת (${status})` };
  }
  if (status === 404) {
    return { status: 'not_found', message: 'המודל לא זמין בחשבון זה' };
  }
  if (status === 429) {
    return { status: 'quota_exhausted', message: 'מכסה מלאה / דורש חיוב (429)' };
  }
  return { status: 'network_error', message: `HTTP ${status}` };
}

async function probeSingleModel(
  model: string,
  apiKey: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<ModelProbeEntry> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${PROBE_BASE}/${encodeURIComponent(model)}:generateContent`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'ping' }] }],
        generationConfig: { maxOutputTokens: 1 },
      }),
      signal: controller.signal,
    });

    const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);
    const bodyText = res.ok ? '' : await res.text().catch(() => '');
    const classified = classifyResponse(res.status, bodyText);
    return {
      model,
      status: classified.status,
      latencyMs: elapsed,
      httpStatus: res.status,
      ...(classified.message ? { message: classified.message } : {}),
    };
  } catch (err) {
    const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);
    const msg = (err as Error)?.name === 'AbortError' ? 'תם הזמן לבדיקה (Timeout)' : (err as Error)?.message || 'שגיאת רשת';
    return {
      model,
      status: 'network_error',
      latencyMs: elapsed,
      message: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function pickStrongestModel(
  entries: readonly ModelProbeEntry[],
  fallback: string = 'gemini-2.5-flash',
): string {
  const availableSet = new Set(entries.filter((e) => e.status === 'available').map((e) => e.model));
  for (const candidate of CANDIDATE_MODELS) {
    if (availableSet.has(candidate)) return candidate;
  }
  return fallback;
}

export function derivePlanSummary(
  entries: readonly ModelProbeEntry[],
  userDeclaredTier?: 'free' | 'paid',
): { detectedTier: DetectedTier; chosenModels: ChosenModels } {
  const anyInvalid = entries.some((e) => e.status === 'invalid_key');
  if (anyInvalid) {
    return {
      detectedTier: 'invalid',
      chosenModels: {
        chat: 'gemini-2.5-flash',
        extract: 'gemini-2.5-flash',
      },
    };
  }

  const available = entries.filter((e) => e.status === 'available').map((e) => e.model);
  if (available.length === 0) {
    return {
      detectedTier: 'unverified',
      chosenModels: {
        chat: 'gemini-2.5-flash',
        extract: 'gemini-2.5-flash',
      },
    };
  }

  const proAvailable = available.includes('gemini-2.5-pro') || available.includes('gemini-3.5-flash');
  const proQuotaBlocked = entries.some((e) => e.model === 'gemini-2.5-pro' && e.status === 'quota_exhausted');

  let detectedTier: DetectedTier;
  if (userDeclaredTier === 'paid' && proAvailable) {
    detectedTier = 'paid';
  } else if (proQuotaBlocked) {
    detectedTier = 'free';
  } else if (userDeclaredTier === 'free') {
    detectedTier = 'free';
  } else {
    detectedTier = proAvailable ? 'paid' : 'free';
  }

  const strongest = pickStrongestModel(entries, 'gemini-2.5-flash');
  const flashPreferred =
    entries.find((e) => e.model === 'gemini-3.5-flash' && e.status === 'available')?.model ||
    entries.find((e) => e.model === 'gemini-2.5-flash' && e.status === 'available')?.model ||
    entries.find((e) => e.model === 'gemini-flash-latest' && e.status === 'available')?.model ||
    strongest;

  return {
    detectedTier,
    chosenModels: {
      chat: detectedTier === 'paid' ? strongest : flashPreferred,
      extract: strongest,
    },
  };
}

export async function runGeminiModelCheck(
  apiKey: string,
  userDeclaredTier?: 'free' | 'paid',
  options: ModelCheckOptions = {},
): Promise<ModelCheckRecord> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const total = CANDIDATE_MODELS.length;
  let completed = 0;

  const entries = await Promise.all(
    CANDIDATE_MODELS.map(async (model) => {
      const entry = await probeSingleModel(model, apiKey, fetchImpl, timeoutMs);
      completed += 1;
      options.onProgress?.(entry, completed, total);
      return entry;
    }),
  );

  const { detectedTier, chosenModels } = derivePlanSummary(entries, userDeclaredTier);
  return {
    checkedAt: new Date().toISOString(),
    detectedTier,
    chosenModels,
    entries,
  };
}
