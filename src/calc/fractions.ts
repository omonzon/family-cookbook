// Display and scaling of recipe quantities. Pure functions, no imports.
//
// Quantities are shown the way a kitchen reads them: "1½" rather than "1.5", "⅔" rather than
// "0.67". Values that sit close to a common fraction snap to it; everything else gets a short
// decimal. Invalid input (null, NaN, Infinity, negatives) produces an empty string: the caller
// then shows nothing instead of a misleading number.

const GLYPHS: readonly (readonly [number, string])[] = [
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [3 / 8, '⅜'],
  [1 / 2, '½'],
  [5 / 8, '⅝'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
  [7 / 8, '⅞'],
];

/** The fractions niceQty can print, as numbers in (0, 1). */
export const KITCHEN_FRACTIONS: readonly number[] = GLYPHS.map(([v]) => v);

const DEFAULT_TOLERANCE = 0.02;
/** Tolerance for scale factors (pan sizes, servings): they are approximate by nature. */
const FACTOR_TOLERANCE = 0.05;
const EPS = 1e-9;

/**
 * Snaps `n` to `whole + fraction` when it lies within `tolerance` of it, otherwise null.
 * The tolerance is relative to the fraction (2% of ⅓ is about 0.0067) and absolute for whole
 * numbers. A positive value never snaps to zero, so tiny quantities stay visible.
 * Null for NaN, Infinity and negatives.
 */
export function snapToKitchenFraction(
  n: number,
  allowed: readonly number[] = KITCHEN_FRACTIONS,
  tolerance: number = DEFAULT_TOLERANCE,
): number | null {
  if (!Number.isFinite(n) || n < 0) return null;
  if (n === 0) return 0;
  const whole = Math.floor(n);
  const frac = n - whole;
  for (const c of [0, ...allowed, 1]) {
    const tol = c === 0 || c === 1 ? tolerance : tolerance * c;
    if (Math.abs(frac - c) <= tol + EPS) {
      const snapped = whole + c;
      return snapped === 0 ? null : snapped;
    }
  }
  return null;
}

function glyphString(v: number): string {
  const whole = Math.floor(v + EPS);
  const frac = v - whole;
  if (frac < EPS) return String(whole);
  const hit = GLYPHS.find(([f]) => Math.abs(f - frac) < EPS);
  if (!hit) return String(v);
  return `${whole || ''}${hit[1]}`;
}

function wholeString(n: number): string {
  return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
}

/**
 * Formats a quantity for display.
 * - null, NaN, Infinity, negative: ''
 * - 0: '0'
 * - 100 and above: rounded to an integer
 * - within `tolerance` (default 2%) of a whole number plus ½ ⅓ ¼ ⅔ ¾ ⅛ ⅜ ⅝ ⅞: "1½", "⅔"
 * - otherwise one decimal (two below 1), trimmed; a tiny positive value shows as 0.01, never 0
 */
export function niceQty(n: number | null, tolerance: number = DEFAULT_TOLERANCE): string {
  if (n === null || !Number.isFinite(n) || n < 0) return '';
  if (n === 0) return '0';
  if (n >= 100) return wholeString(Math.round(n));
  const snapped = snapToKitchenFraction(n, KITCHEN_FRACTIONS, tolerance);
  if (snapped !== null) return glyphString(snapped);
  if (n < 1) return String(Math.max(0.01, Math.round(n * 100) / 100));
  return String(Number(n.toFixed(1)));
}

function validServings(s: number): boolean {
  return Number.isFinite(s) && s > 0;
}

/** Scales a quantity from one serving count to another. Null for invalid input or overflow. */
export function scaleQty(qty: number | null, fromServings: number, toServings: number): number | null {
  if (qty === null || !Number.isFinite(qty) || qty < 0) return null;
  if (!validServings(fromServings) || !validServings(toServings)) return null;
  const scaled = qty * (toServings / fromServings);
  return Number.isFinite(scaled) ? scaled : null;
}

const SHARE_FRACTIONS = [1 / 2, 1 / 3, 2 / 3, 1 / 4, 3 / 4] as const;

/**
 * Hebrew description of a scale factor: "פי 2", "פי 1½", "חצי מהכמות", "⅔ מהכמות", "60% מהכמות".
 * Factors within 5% of 1 read "כמות מקורית". Empty string for invalid factors.
 */
export function factorText(f: number): string {
  if (!Number.isFinite(f) || f <= 0) return '';
  if (Math.abs(f - 1) <= FACTOR_TOLERANCE) return 'כמות מקורית';
  if (f > 1) return `פי ${niceQty(f, FACTOR_TOLERANCE)}`;
  const share = snapToKitchenFraction(f, SHARE_FRACTIONS, FACTOR_TOLERANCE);
  if (share !== null) return share === 0.5 ? 'חצי מהכמות' : `${glyphString(share)} מהכמות`;
  const pct = Math.round(f * 100);
  return pct < 1 ? 'פחות מ-1% מהכמות' : `${pct}% מהכמות`;
}

/** Hebrew description of changing a recipe from one serving count to another. */
export function scaleFactorText(fromServings: number, toServings: number): string {
  if (!validServings(fromServings) || !validServings(toServings)) return '';
  return factorText(toServings / fromServings);
}
