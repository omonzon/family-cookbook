/**
 * An AI or Worker failure with a stable code (the Worker's `{error:{code}}` contract). Bug 1113b-1:
 * it also carries the request id and the stage that failed, so the person can quote the id and the
 * maintainer can find the matching Worker log line. Neither ever holds the key or the image.
 */
export class ImportError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSec: number | undefined;
  readonly requestId: string | undefined;
  readonly stage: string | undefined;
  constructor(code: string, status: number, message: string, retryAfterSec?: number, diag?: { requestId?: string | undefined; stage?: string | undefined }) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
    this.requestId = diag?.requestId;
    this.stage = diag?.stage;
  }
}

/** Codes where retrying the same request through the Worker (same key, same model) can't help. */
const FINAL_DIRECT_CODES = new Set(['ai_key_rejected', 'ai_model_unavailable', 'ai_image_rejected', 'ai_quota', 'upstream_timeout', 'ai_blocked']);

/** After a failed personal-key call in the browser: should the Worker try the same request? */
export function shouldRetryOnWorker(e: unknown): boolean {
  return !(e instanceof ImportError && FINAL_DIRECT_CODES.has(e.code));
}
