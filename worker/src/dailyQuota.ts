import { HttpError } from './errors';

// S6: the per-user daily cap on the family's shared Gemini key. The count lives in a SQLite-backed
// Durable Object, one per user (dailyQuotaObject.ts), so every isolate and every location sees the
// same number. The old Map in each isolate's memory started from 0 wherever a request landed.
// This file has no Workers-runtime imports: the app and the root unit tests share it.

/** Calls per user per UTC day on the shared key. A personal Gemini key is never counted. */
export const DAILY_LIMITS = {
  /** Import (text, photos, links), the advisor, link resolving. */
  ai: 60,
  /** Video analysis: far more Gemini quota per call. */
  video: 10,
  /**
   * S7: cook mode's readout (/ai/tts), one utterance per call, its own count so reading never uses up
   * the import's 60. A 12-step recipe is about 30 calls (each step once, the next one prefetched and
   * cached, the ingredients, a few timer announcements), so 300 is some ten full cooking sessions a
   * day per person; before, nothing capped it below the per-minute limit (about 28,800 a day). Over
   * the cap the app reads with the device's own voice.
   */
  tts: 300,
  /**
   * S8: the voice fallback's clips (/ai/voice). The app sends at most 6 a minute and only for
   * sound that is loud, short and followed by a pause; a cooking session is some 20 to 40 commands,
   * so 300 is several sessions a day, or 50 minutes at the app's own cap in a very noisy room.
   */
  voice: 300,
} as const;

export type DailyQuotaKind = keyof typeof DAILY_LIMITS;

export const DAILY_AI_LIMIT = DAILY_LIMITS.ai;
export const DAILY_VIDEO_LIMIT = DAILY_LIMITS.video;

export interface DailyQuotaResult {
  allowed: boolean;
  remaining: number;
  limit: number;
}

/** What the DAILY_QUOTA binding must offer (a DurableObjectNamespace<DailyQuotaCounter> does). */
export interface DailyQuotaId {
  toString(): string;
}
export interface DailyQuotaStub {
  take(kind: DailyQuotaKind, day: string): Promise<DailyQuotaResult>;
}
export interface DailyQuotaNamespace {
  idFromName(name: string): DailyQuotaId;
  get(id: DailyQuotaId): DailyQuotaStub;
}

export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function isDailyQuotaKind(kind: unknown): kind is DailyQuotaKind {
  return typeof kind === 'string' && Object.hasOwn(DAILY_LIMITS, kind);
}

/** The counting rule: with `used` calls already counted today, may one more go, and what is left after it. */
export function quotaStep(kind: DailyQuotaKind, used: number): DailyQuotaResult {
  const limit = DAILY_LIMITS[kind];
  if (used >= limit) return { allowed: false, remaining: 0, limit };
  return { allowed: true, remaining: limit - used - 1, limit };
}

const unavailable = () => new HttpError(503, 'unavailable', 'The daily AI counter is unavailable, try again in a few minutes');

function isResult(r: unknown): r is DailyQuotaResult {
  if (typeof r !== 'object' || r === null) return false;
  const o = r as Record<string, unknown>;
  return typeof o.allowed === 'boolean' && Number.isInteger(o.remaining) && Number.isInteger(o.limit);
}

/**
 * Counts one call of `kind` for `uid` today (UTC) in the user's Durable Object. Fails closed: no
 * binding, a storage error or a malformed answer is 503 `unavailable`, and the AI call does not run.
 */
export async function takeDailyQuota(ns: DailyQuotaNamespace | undefined, uid: string, kind: DailyQuotaKind, nowMs: number): Promise<DailyQuotaResult> {
  if (!ns) throw unavailable();
  let result: unknown;
  try {
    result = await ns.get(ns.idFromName(uid)).take(kind, utcDay(nowMs));
  } catch {
    throw unavailable();
  }
  if (!isResult(result)) throw unavailable();
  return { allowed: result.allowed, remaining: result.remaining, limit: result.limit };
}
