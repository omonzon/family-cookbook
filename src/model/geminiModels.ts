// Shared by the Worker and the browser's personal-key path (bug 1113b-1): how much a Gemini model
// may "think" and how long a call may take. Kept free of DOM/Firebase so the Worker can import it.

/**
 * Thinking settings per model generation. Each generation takes a different knob, and the wrong
 * one is a 400 (Gemini 2.5 Pro refuses `thinkingBudget: 0`; Gemini 3 is steered by
 * `thinkingLevel`). Aliases such as `gemini-flash-latest` can point at either, so they keep the
 * model's default rather than risk a 400.
 */
export function thinkingConfigFor(model: string): Record<string, string | number> | undefined {
  if (/^gemini-[3-9]/.test(model)) return { thinkingLevel: 'low' };
  if (/^gemini-2\.5-pro/.test(model)) return { thinkingBudget: 128 };
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  return undefined;
}

/**
 * Time limits in ms. A photo (fridge, dish or recipe scan) with 60 recipe summaries routinely takes
 * 15-40 s on a thinking model, far longer than text. The totals stay under the browser's own limit
 * (CLIENT_AI_TIMEOUT_MS) so the person always gets the Worker's specific error, not a bare abort.
 */
export const GEMINI_TIMEOUTS = {
  /** First attempt, text only (includes compiling the response schema). */
  text: 30_000,
  /** First attempt with an image, PDF page or video file. */
  media: 60_000,
  /** Everything together, fallback included. */
  totalText: 45_000,
  totalMedia: 85_000,
  /** A fallback is tried only when at least this much of the total is left. */
  minFallback: 8_000,
} as const;

/** The browser waits a little longer than the Worker's total, then gives up with its own error. */
export const CLIENT_AI_TIMEOUT_MS = 100_000;

/** Light model tried once when the main one is overloaded or too slow. */
export const DEFAULT_FALLBACK_MODEL = 'gemini-flash-lite-latest';
