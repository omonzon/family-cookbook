// Oven temperatures: Celsius, Fahrenheit and (British) gas marks. Pure functions.

export function fToC(f: number): number {
  return ((f - 32) * 5) / 9;
}

export function cToF(c: number): number {
  return (c * 9) / 5 + 32;
}

/** Rounds to the nearest 5 degrees, the way oven dials are marked (356 -> 355). */
export function ovenRound(deg: number): number {
  return Math.round(deg / 5) * 5 + 0; // + 0 turns -0 into 0
}

export interface GasMark {
  /** Numeric mark: 0.25, 0.5, 1 ... 10. */
  mark: number;
  /** Display label: '¼', '½', '1' ... '10'. */
  label: string;
  c: number;
  f: number;
}

// Standard UK gas mark chart (Celsius for a conventional, non-fan oven).
export const GAS_MARKS: readonly GasMark[] = [
  { mark: 0.25, label: '¼', c: 110, f: 225 },
  { mark: 0.5, label: '½', c: 130, f: 250 },
  { mark: 1, label: '1', c: 140, f: 275 },
  { mark: 2, label: '2', c: 150, f: 300 },
  { mark: 3, label: '3', c: 170, f: 325 },
  { mark: 4, label: '4', c: 180, f: 350 },
  { mark: 5, label: '5', c: 190, f: 375 },
  { mark: 6, label: '6', c: 200, f: 400 },
  { mark: 7, label: '7', c: 220, f: 425 },
  { mark: 8, label: '8', c: 230, f: 450 },
  { mark: 9, label: '9', c: 240, f: 475 },
  { mark: 10, label: '10', c: 260, f: 500 },
];

const GAS_MARGIN_C = 15; // how far outside the chart still counts as the end mark

/** The gas mark nearest to `c` (ties go up), or null outside the chart's range. */
export function gasMarkForC(c: number): GasMark | null {
  const first = GAS_MARKS[0];
  const last = GAS_MARKS[GAS_MARKS.length - 1];
  if (!first || !last || !Number.isFinite(c)) return null;
  if (c < first.c - GAS_MARGIN_C || c > last.c + GAS_MARGIN_C) return null;
  let best = first;
  for (const m of GAS_MARKS) {
    if (Math.abs(m.c - c) <= Math.abs(best.c - c)) best = m; // <= : later (hotter) mark wins a tie
  }
  return best;
}

/** Celsius for an exact gas mark (0.25, 0.5, 1 ... 10), or null for any other value. */
export function cForGasMark(mark: number): number | null {
  return GAS_MARKS.find((m) => m.mark === mark)?.c ?? null;
}
