/**
 * Client-side format validation for user-entered Gemini API keys.
 * Ported from TravelPlatform (`src/utils/aiKeyFormat.ts`), supporting both classic AI Studio
 * keys (`AIzaSy...`) and newer Google Cloud / AI Studio keys (`AQ...`).
 */

const GEMINI_KEY_RE = /^(?:AIza[0-9A-Za-z_-]{30,50}|AQ\.[0-9A-Za-z._-]{30,90})$/;

export function normalizeKeyInput(raw: string): string {
  return raw.trim();
}

export function looksLikeGeminiKey(raw: string): boolean {
  return GEMINI_KEY_RE.test(normalizeKeyInput(raw));
}

