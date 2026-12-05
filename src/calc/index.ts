export * from './density';
export * from './eggs';
export * from './fractions';
export * from './pans';
export * from './temperature';
export * from './units';

/**
 * Scales preparation or cooking time (in minutes) immediately when the number of servings changes.
 * Prep time scales proportionally with the servings ratio; cook time scales with a gentler factor.
 */
export function scaleMinutes(minutes: number | null, factor: number, kind: 'prep' | 'cook' = 'prep'): number | null {
  if (minutes === null || minutes <= 0 || !Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6) {
    return minutes;
  }
  const raw = kind === 'prep' ? minutes * factor : minutes * (0.5 + 0.5 * factor);
  return Math.max(1, Math.round(raw));
}
