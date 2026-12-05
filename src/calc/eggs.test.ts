import { describe, expect, it } from 'vitest';
import { EGG_SHELL_FREE_RATIO, EGG_SIZES, EGG_WEIGHT_G, convertEggs, eggContentGrams, isEggSize } from './eggs';
import type { EggSize } from './eggs';

describe('egg sizes', () => {
  it('lists S, M, L, XL with the Israeli average weights', () => {
    expect(EGG_SIZES).toEqual(['S', 'M', 'L', 'XL']);
    expect(EGG_WEIGHT_G).toEqual({ S: 48, M: 58, L: 68, XL: 78 });
    expect(EGG_SHELL_FREE_RATIO).toBe(0.88);
  });

  it('computes shell-free weight', () => {
    expect(eggContentGrams('M')).toBeCloseTo(51.04, 2);
    expect(eggContentGrams('XL')).toBeCloseTo(68.64, 2);
  });

  it('isEggSize guards unknown values', () => {
    expect(isEggSize('L')).toBe(true);
    expect(isEggSize('XXL')).toBe(false);
    expect(isEggSize('')).toBe(false);
    expect(isEggSize('constructor')).toBe(false);
    expect(isEggSize(null)).toBe(false);
  });
});

describe('convertEggs', () => {
  it('is the identity for the same size', () => {
    expect(convertEggs(2, 'M', 'M')).toEqual({ exact: 2, rounded: 2, note: '' });
  });

  it('converts to larger eggs: fewer needed', () => {
    const r = convertEggs(3, 'M', 'XL');
    expect(r.exact).toBeCloseTo((3 * 58) / 78, 10);
    expect(r.rounded).toBe(2); // 2.23 rounds down to 2
    expect(r.note).toBe('');
  });

  it('converts to smaller eggs: more needed', () => {
    const r = convertEggs(3, 'M', 'S');
    expect(r.exact).toBeCloseTo(3.625, 10);
    expect(r.rounded).toBe(3.5);
  });

  it('rounds to the nearest half egg', () => {
    expect(convertEggs(1, 'M', 'L').rounded).toBe(1); // 0.853
    expect(convertEggs(4, 'XL', 'S').rounded).toBe(6.5); // 6.5
    expect(convertEggs(2, 'L', 'M').exact).toBeCloseTo(2.3448, 3);
    expect(convertEggs(2, 'L', 'M').rounded).toBe(2.5);
  });

  it('adds a beaten-egg hint for a half egg', () => {
    expect(convertEggs(2, 'L', 'M').note).toBe('שתי ביצים + כ-2 כפות ביצה טרופה');
    expect(convertEggs(1.5, 'M', 'M').note).toBe('ביצה אחת + כ-2 כפות ביצה טרופה');
    expect(convertEggs(4, 'XL', 'S').note).toBe('6 ביצים + כף ביצה טרופה');
  });

  it('uses "half an egg" wording when less than one egg', () => {
    expect(convertEggs(1, 'S', 'XL')).toMatchObject({ rounded: 0.5, note: 'חצי ביצה (כ-2 כפות ביצה טרופה)' });
    expect(convertEggs(0.5, 'M', 'M').note).toBe('חצי ביצה (כ-2 כפות ביצה טרופה)');
  });

  it('never rounds a positive amount down to zero', () => {
    expect(convertEggs(0.1, 'S', 'XL').rounded).toBe(0.5);
  });

  it('keeps zero as zero', () => {
    expect(convertEggs(0, 'M', 'L')).toEqual({ exact: 0, rounded: 0, note: '' });
  });

  it('returns nulls for invalid counts', () => {
    const empty = { exact: null, rounded: null, note: '' };
    expect(convertEggs(-1, 'M', 'L')).toEqual(empty);
    expect(convertEggs(Number.NaN, 'M', 'L')).toEqual(empty);
    expect(convertEggs(Number.POSITIVE_INFINITY, 'M', 'L')).toEqual(empty);
  });

  it('returns nulls for unknown sizes passed at runtime', () => {
    const empty = { exact: null, rounded: null, note: '' };
    expect(convertEggs(2, 'XXL' as EggSize, 'L')).toEqual(empty);
    expect(convertEggs(2, 'M', 'constructor' as EggSize)).toEqual(empty);
  });

  it('handles huge counts', () => {
    const r = convertEggs(1e9, 'S', 'XL');
    expect(r.exact).toBeCloseTo((1e9 * 48) / 78, 0);
    expect(r.rounded).not.toBeNull();
  });
});
