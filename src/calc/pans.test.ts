import { describe, expect, it } from 'vitest';
import { describeFactor, panArea, panFactor } from './pans';
import type { Pan } from './pans';

const round24: Pan = { shape: 'round', diameterCm: 24 };
const rect2030: Pan = { shape: 'rect', widthCm: 20, lengthCm: 30 };
const square20: Pan = { shape: 'square', sideCm: 20 };

describe('panArea', () => {
  it('computes round, rect and square areas', () => {
    expect(panArea(round24)).toBeCloseTo(452.389, 2);
    expect(panArea(rect2030)).toBe(600);
    expect(panArea(square20)).toBe(400);
  });

  it('returns null for zero, negative, NaN and infinite sizes', () => {
    expect(panArea({ shape: 'round', diameterCm: 0 })).toBeNull();
    expect(panArea({ shape: 'round', diameterCm: -24 })).toBeNull();
    expect(panArea({ shape: 'round', diameterCm: Number.NaN })).toBeNull();
    expect(panArea({ shape: 'rect', widthCm: 20, lengthCm: 0 })).toBeNull();
    expect(panArea({ shape: 'rect', widthCm: -1, lengthCm: 30 })).toBeNull();
    expect(panArea({ shape: 'square', sideCm: Number.POSITIVE_INFINITY })).toBeNull();
  });

  it('returns null when the area overflows', () => {
    expect(panArea({ shape: 'square', sideCm: 1e200 })).toBeNull();
  });
});

describe('panFactor', () => {
  it('compares areas', () => {
    expect(panFactor(round24, rect2030)).toBeCloseTo(1.3263, 3);
    expect(panFactor(rect2030, round24)).toBeCloseTo(0.754, 3);
    expect(panFactor(square20, { shape: 'rect', widthCm: 20, lengthCm: 40 })).toBe(2);
  });

  it('is 1 for the same pan', () => {
    expect(panFactor(round24, round24)).toBe(1);
  });

  it('treats a square as a rect with equal sides', () => {
    expect(panFactor(square20, { shape: 'rect', widthCm: 20, lengthCm: 20 })).toBe(1);
  });

  it('returns null when either pan is invalid', () => {
    expect(panFactor({ shape: 'round', diameterCm: 0 }, rect2030)).toBeNull();
    expect(panFactor(round24, { shape: 'square', sideCm: -3 })).toBeNull();
    expect(panFactor({ shape: 'round', diameterCm: Number.NaN }, { shape: 'square', sideCm: Number.NaN })).toBeNull();
  });
});

describe('describeFactor', () => {
  it('describes enlargements in Hebrew', () => {
    expect(describeFactor(1.3263)).toBe('פי 1⅓');
    expect(describeFactor(2)).toBe('פי 2');
    expect(describeFactor(1.5)).toBe('פי 1½');
    expect(describeFactor(1.3)).toBe('פי 1.3');
  });

  it('describes reductions', () => {
    expect(describeFactor(0.5)).toBe('חצי מהכמות');
    expect(describeFactor(0.754)).toBe('¾ מהכמות');
    expect(describeFactor(0.8)).toBe('80% מהכמות');
  });

  it('says original amount for nearly equal pans', () => {
    expect(describeFactor(1)).toBe('כמות מקורית');
    const roundToSquare = panFactor({ shape: 'round', diameterCm: 20 }, { shape: 'square', sideCm: 18 });
    expect(roundToSquare).not.toBeNull();
    expect(describeFactor(roundToSquare ?? 0)).toBe('כמות מקורית');
  });

  it('returns an empty string for invalid factors', () => {
    expect(describeFactor(0)).toBe('');
    expect(describeFactor(-1)).toBe('');
    expect(describeFactor(Number.NaN)).toBe('');
    expect(describeFactor(Number.POSITIVE_INFINITY)).toBe('');
    expect(describeFactor(null)).toBe('');
  });
});
