/**
 * When a live Firestore listener errors, whether and when to re-subscribe.
 * Backoff: 2.5 s, doubling up to 60 s, with a little jitter so devices that lost the network
 * together don't all come back in the same second. Callers reset their attempt counter to 0
 * once a snapshot arrives, or when the thing they listen to (the open book) changes.
 */
export const RETRY_BASE_MS = 2500;
export const RETRY_MAX_MS = 60_000;
const JITTER = 0.1;

/** Delay before retry number `attempt` (0 = the first retry). Never above RETRY_MAX_MS. */
export function nextRetryDelay(attempt: number, random: () => number = Math.random): number {
  const n = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  const exp = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(n, 30));
  const factor = 1 - JITTER + 2 * JITTER * random();
  return Math.min(RETRY_MAX_MS, Math.round(exp * factor));
}

/**
 * Codes that retrying cannot fix: the server understood and refused, so asking again every few
 * seconds only adds load (permission-denied after being removed from a book; unauthenticated
 * after sign-out; a malformed query; a missing index or document; an unsupported operation).
 * The caller shows its error/cached state; a new key (another book) or a new sign-in subscribes
 * afresh anyway. Everything else (unavailable, deadline-exceeded, resource-exhausted, internal,
 * aborted, cancelled, unknown, or a plain network failure with no code) may heal on its own.
 */
const PERMANENT_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'invalid-argument',
  'not-found',
  'failed-precondition',
  'unimplemented',
  'out-of-range',
  'already-exists',
]);

export function isTransientListenError(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined;
  if (typeof code !== 'string') return true;
  return !PERMANENT_CODES.has(code.replace(/^firestore\//, ''));
}
