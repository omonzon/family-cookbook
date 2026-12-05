import type { DailyQuotaNamespace } from './dailyQuota';

/** Workers Rate Limiting API binding (wrangler "ratelimits"). */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  /** Firebase project the ID tokens must be issued for (aud) and whose Firestore holds roles. */
  FIREBASE_PROJECT_ID: string;
  /** Comma-separated exact origins allowed by CORS. */
  ALLOWED_ORIGINS: string;
  CLOUDINARY_CLOUD_NAME: string;
  /** Secret (wrangler secret put). Not secret in itself, but kept with the secret for rotation. */
  CLOUDINARY_API_KEY: string;
  /** Secret (wrangler secret put). Never logged, never returned. */
  CLOUDINARY_API_SECRET: string;
  /** "sha256" (default) or "sha1": must match the Cloudinary account's signature algorithm. */
  CLOUDINARY_SIGNATURE_ALGORITHM?: string;
  UPLOAD_LIMITER: RateLimiter;
  /** Secret (wrangler secret put GEMINI_API_KEY). From an AI Studio project with no billing. */
  GEMINI_API_KEY?: string;
  /** Gemini model name (config, not code: Google retires models). e.g. "gemini-3.8-flash". */
  GEMINI_MODEL?: string;
  /** Optional light model tried once when the main one is overloaded or too slow (default gemini-flash-lite-latest). */
  GEMINI_FALLBACK_MODEL?: string;
  /** Set by the Worker itself (never a wrangler var) when the request brought the person's own key. */
  PERSONAL_GEMINI_KEY?: boolean;
  /** Per-user budget for AI import requests (text, photos, links, reels). */
  AI_LIMITER?: RateLimiter;
  /** A separate, stricter per-user budget for video analysis (it uses far more Gemini quota). */
  VIDEO_LIMITER?: RateLimiter;
  /** Cook mode's readout (/ai/tts): its own per-minute budget, so reading steps aloud never blocks an import. */
  TTS_LIMITER?: RateLimiter;
  /** S8: the voice fallback's clips (/ai/voice), apart from the import too. */
  VOICE_LIMITER?: RateLimiter;
  /** S6: the per-user daily caps, a SQLite Durable Object per user (DailyQuotaCounter). Missing → AI calls on the shared key fail closed. */
  DAILY_QUOTA?: DailyQuotaNamespace;

  // ---- local development only; ignored unless FIREBASE_PROJECT_ID starts with "demo-" ----
  /** "true": accept the Auth emulator's unsigned tokens. */
  AUTH_EMULATOR?: string;
  /** Firestore emulator origin, e.g. http://127.0.0.1:8080. */
  FIRESTORE_BASE?: string;
  /** A stub Cloudinary API origin for e2e. */
  CLOUDINARY_API_BASE?: string;
  /** e2e: every third-party request (pages, oEmbed, Gemini) goes to this local stub instead. */
  EGRESS_STUB?: string;
}

/** Demo projects (Firebase emulator suite) never reach real services; only they may relax checks. */
export function isDemoProject(env: Env): boolean {
  return env.FIREBASE_PROJECT_ID.startsWith('demo-');
}
