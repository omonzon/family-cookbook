// Egg size conversion. Israeli egg grades by weight with shell: S under 53 g, M 53-63 g,
// L 63-73 g, XL over 73 g; the averages below sit in the middle of each band.
// Pure functions.

import { TBSP_ML } from './units';

export const EGG_SIZES = ['S', 'M', 'L', 'XL'] as const;
export type EggSize = (typeof EGG_SIZES)[number];

/** Average weight of a whole egg in its shell, grams. */
export const EGG_WEIGHT_G: Record<EggSize, number> = { S: 48, M: 58, L: 68, XL: 78 };

/** Share of the weight that is edible egg (shell is roughly 12%). */
export const EGG_SHELL_FREE_RATIO = 0.88;

const BEATEN_EGG_G_PER_ML = 1.03;

export function isEggSize(v: unknown): v is EggSize {
  return typeof v === 'string' && Object.hasOwn(EGG_WEIGHT_G, v);
}

/** Edible weight of one egg of the given size, grams. */
export function eggContentGrams(size: EggSize): number {
  return EGG_WEIGHT_G[size] * EGG_SHELL_FREE_RATIO;
}

export interface EggConversion {
  /** Count in the target size; null for invalid input. */
  exact: number | null;
  /** `exact` rounded to the nearest half egg (never 0 for a positive amount); null for invalid input. */
  rounded: number | null;
  /** Hebrew hint for measuring a half egg with beaten egg; '' when `rounded` is a whole number. */
  note: string;
}

const INVALID: EggConversion = { exact: null, rounded: null, note: '' };

function eggsText(n: number): string {
  if (n === 1) return 'ביצה אחת';
  if (n === 2) return 'שתי ביצים';
  return `${n} ביצים`;
}

function halfEggNote(whole: number, size: EggSize): string {
  const halfMl = eggContentGrams(size) / 2 / BEATEN_EGG_G_PER_ML;
  const tbsp = Math.max(1, Math.round(halfMl / TBSP_ML));
  const beaten = tbsp === 1 ? 'כף ביצה טרופה' : `כ-${tbsp} כפות ביצה טרופה`;
  return whole === 0 ? `חצי ביצה (${beaten})` : `${eggsText(whole)} + ${beaten}`;
}

/**
 * Converts an egg count between sizes by weight: 2 large eggs are about 2.3 medium eggs.
 * `rounded` is the practical amount (whole or half eggs) and `note` explains a half egg.
 */
export function convertEggs(count: number, from: EggSize, to: EggSize): EggConversion {
  if (!Number.isFinite(count) || count < 0 || !isEggSize(from) || !isEggSize(to)) return INVALID;
  const exact = (count * EGG_WEIGHT_G[from]) / EGG_WEIGHT_G[to];
  if (!Number.isFinite(exact)) return INVALID;
  if (exact === 0) return { exact: 0, rounded: 0, note: '' };
  const rounded = Math.max(0.5, Math.round(exact * 2) / 2);
  const whole = Math.floor(rounded);
  const note = rounded === whole ? '' : halfEggNote(whole, to);
  return { exact, rounded, note };
}
