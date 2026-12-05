/** Stable JSON errors: `{ error: { code, message } }`. Codes are part of the client contract. */
export type ErrorCode =
  | 'bad_request'
  | 'unauthenticated'
  | 'email_unverified'
  | 'forbidden'
  | 'forbidden_origin'
  | 'outside_family_folder'
  | 'not_found'
  | 'payload_too_large'
  | 'rate_limited'
  | 'daily_limit_exceeded'
  | 'unsupported_media'
  | 'blocked_url'
  | 'unsupported_url'
  | 'page_not_found'
  | 'unsupported_content'
  | 'post_unavailable'
  | 'image_unavailable'
  | 'image_too_large'
  | 'image_type'
  | 'transfer_closed'
  | 'transfer_expired'
  | 'ai_quota'
  | 'ai_busy'
  | 'ai_unavailable'
  | 'ai_bad_output'
  | 'ai_blocked'
  | 'ai_key_rejected'
  | 'ai_model_unavailable'
  | 'ai_image_rejected'
  | 'upstream_timeout'
  | 'upstream'
  | 'unavailable'
  | 'ref_check_failed'
  | 'internal';

export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly headers: Record<string, string>;
  constructor(status: number, code: ErrorCode, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function errorBody(code: ErrorCode, message: string, retryAfterSec?: number, diag?: { requestId?: string; stage?: string }) {
  return {
    error: {
      code,
      message,
      ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
      ...(diag?.requestId ? { requestId: diag.requestId } : {}),
      ...(diag?.stage ? { stage: diag.stage } : {}),
    },
  };
}

/** Phase 8a: anything key-shaped is cut out of a log line, whatever produced the message. */
const KEY_SHAPED = /AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)|([?&](?:key|api_key|token|secret|signature)=)[^&\s]+/gi;
export function redactSecrets(text: string): string {
  return text.replace(KEY_SHAPED, (_m, param: string | undefined) => (param ? `${param}[redacted]` : '[redacted]')).slice(0, 500);
}
