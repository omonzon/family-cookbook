// Baking pan sizes: how much a recipe must be scaled when the pan changes. Pure functions.
// The scale factor is the ratio of the pans' bottom areas (same batter depth).

import { factorText } from './fractions';

export type Pan =
  | { shape: 'round'; diameterCm: number }
  | { shape: 'rect'; widthCm: number; lengthCm: number }
  | { shape: 'square'; sideCm: number };

function validCm(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

/** Bottom area in cm squared, or null when any dimension is not a positive finite number. */
export function panArea(p: Pan): number | null {
  let area: number;
  switch (p.shape) {
    case 'round':
      if (!validCm(p.diameterCm)) return null;
      area = Math.PI * (p.diameterCm / 2) ** 2;
      break;
    case 'rect':
      if (!validCm(p.widthCm) || !validCm(p.lengthCm)) return null;
      area = p.widthCm * p.lengthCm;
      break;
    case 'square':
      if (!validCm(p.sideCm)) return null;
      area = p.sideCm ** 2;
      break;
  }
  return Number.isFinite(area) && area > 0 ? area : null;
}

/** How many times the recipe grows (>1) or shrinks (<1) going from one pan to the other. */
export function panFactor(from: Pan, to: Pan): number | null {
  const a = panArea(from);
  const b = panArea(to);
  if (a === null || b === null) return null;
  return b / a;
}

/** Hebrew text for a pan scale factor: "פי 1⅓", "חצי מהכמות", "כמות מקורית". '' when invalid. */
export function describeFactor(f: number | null): string {
  return f === null ? '' : factorText(f);
}
