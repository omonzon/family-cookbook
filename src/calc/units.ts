// Volume and mass units used in the kitchen. Keys match the systemKey values of the seeded
// unit list in src/model/options.ts (cup, tbsp, tsp, ml, l, g, kg). Pure functions.

import { snapToKitchenFraction } from './fractions';

/** Israeli measuring cup (כוס). */
export const ISRAELI_CUP_ML = 240;
/** Tablespoon (כף). */
export const TBSP_ML = 15;
/** Teaspoon (כפית). */
export const TSP_ML = 5;

export type VolumeKey = 'cup' | 'tbsp' | 'tsp' | 'ml' | 'l';
export type MassKey = 'g' | 'kg';

const ML_PER: Record<VolumeKey, number> = {
  cup: ISRAELI_CUP_ML,
  tbsp: TBSP_ML,
  tsp: TSP_ML,
  ml: 1,
  l: 1000,
};

const G_PER: Record<MassKey, number> = { g: 1, kg: 1000 };

/** The plain-count unit ("6 eggs"): systemKey `piece`. It is never printed next to the number. */
export function isCountUnitKey(key: string | null | undefined): boolean {
  return key === 'piece';
}

export function isVolumeKey(key: string): key is VolumeKey {
  return Object.hasOwn(ML_PER, key);
}

export function isMassKey(key: string): key is MassKey {
  return Object.hasOwn(G_PER, key);
}

export function convertVolume(value: number, from: VolumeKey, to: VolumeKey): number {
  return (value * ML_PER[from]) / ML_PER[to];
}

export function convertMass(value: number, from: MassKey, to: MassKey): number {
  return (value * G_PER[from]) / G_PER[to];
}

export interface VolumeAmount {
  value: number;
  key: VolumeKey;
}

// Fractions a cook would actually measure with each tool.
const CUP_FRACTIONS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4] as const;
const TBSP_FRACTIONS = [1 / 2] as const;
const TSP_FRACTIONS = [1 / 4, 1 / 2, 3 / 4] as const;

function tryKey(ml: number, key: VolumeKey, allowed: readonly number[]): VolumeAmount | null {
  const value = convertVolume(ml, 'ml', key);
  return snapToKitchenFraction(value, allowed) === null ? null : { value, key };
}

/**
 * The most readable way to measure `ml`: 720 -> 3 cups, 45 -> 3 tbsp, 7.5 -> 1½ tsp,
 * 1500 -> 1.5 l. Uses a kitchen measure only when the amount is a whole number or a common
 * fraction of it (within 2%); otherwise stays in ml. Zero, negative and non-finite amounts are
 * returned unchanged in ml.
 */
export function bestVolume(ml: number): VolumeAmount {
  if (!Number.isFinite(ml) || ml <= 0) return { value: ml, key: 'ml' };
  if (ml >= 1000) return { value: convertVolume(ml, 'ml', 'l'), key: 'l' };
  if (ml >= 60) {
    const cup = tryKey(ml, 'cup', CUP_FRACTIONS);
    if (cup) return cup;
    if (ml < 120) {
      const tbsp = tryKey(ml, 'tbsp', TBSP_FRACTIONS);
      if (tbsp) return tbsp;
    }
  } else if (ml >= TBSP_ML) {
    const tbsp = tryKey(ml, 'tbsp', TBSP_FRACTIONS);
    if (tbsp) return tbsp;
    const tsp = tryKey(ml, 'tsp', TSP_FRACTIONS);
    if (tsp) return tsp;
  } else {
    const tsp = tryKey(ml, 'tsp', TSP_FRACTIONS);
    if (tsp) return tsp;
  }
  return { value: ml, key: 'ml' };
}
