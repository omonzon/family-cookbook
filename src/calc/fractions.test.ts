import { describe, expect, it } from 'vitest';
import { factorText, niceQty, scaleFactorText, scaleQty, snapToKitchenFraction } from './fractions';

describe('niceQty: empty and invalid input', () => {
  it('returns an empty string for null', () => {
    expect(niceQty(null)).toBe('');
  });

  it('returns an empty string for NaN, Infinity and negatives', () => {
    expect(niceQty(Number.NaN)).toBe('');
    expect(niceQty(Number.POSITIVE_INFINITY)).toBe('');
    expect(niceQty(Number.NEGATIVE_INFINITY)).toBe('');
    expect(niceQty(-1)).toBe('');
    expect(niceQty(-0.5)).toBe('');
  });

  it('shows zero as 0', () => {
    expect(niceQty(0)).toBe('0');
  });
});

describe('niceQty: integers and fractions', () => {
  it('shows integers plainly', () => {
    expect(niceQty(1)).toBe('1');
    expect(niceQty(3)).toBe('3');
    expect(niceQty(12)).toBe('12');
  });

  it('shows the common fractions on their own', () => {
    expect(niceQty(0.5)).toBe('½');
    expect(niceQty(0.25)).toBe('¼');
    expect(niceQty(0.75)).toBe('¾');
    expect(niceQty(1 / 3)).toBe('⅓');
    expect(niceQty(2 / 3)).toBe('⅔');
    expect(niceQty(0.125)).toBe('⅛');
    expect(niceQty(0.375)).toBe('⅜');
    expect(niceQty(0.625)).toBe('⅝');
    expect(niceQty(0.875)).toBe('⅞');
  });

  it('shows whole plus fraction without a space', () => {
    expect(niceQty(1.5)).toBe('1½');
    expect(niceQty(2.75)).toBe('2¾');
    expect(niceQty(1 + 1 / 3)).toBe('1⅓');
    expect(niceQty(3.125)).toBe('3⅛');
    expect(niceQty(12.5)).toBe('12½');
  });

  it('snaps values within 2 percent of a fraction', () => {
    expect(niceQty(0.333)).toBe('⅓');
    expect(niceQty(0.67)).toBe('⅔');
    expect(niceQty(0.126)).toBe('⅛');
    expect(niceQty(1.99)).toBe('2');
    expect(niceQty(2.01)).toBe('2');
    expect(niceQty(0.99)).toBe('1');
    expect(niceQty(1.005)).toBe('1');
  });

  it('does not snap values outside the tolerance', () => {
    expect(niceQty(0.3)).toBe('0.3');
    expect(niceQty(0.35)).toBe('0.35');
    expect(niceQty(0.12)).toBe('0.12');
    expect(niceQty(0.13)).toBe('0.13');
  });

  it('accepts a wider tolerance', () => {
    expect(niceQty(1.326, 0.05)).toBe('1⅓');
    expect(niceQty(1.326)).toBe('1.3');
  });
});

describe('niceQty: decimals', () => {
  it('uses one decimal at 1 and above, trimmed', () => {
    expect(niceQty(2.43)).toBe('2.4');
    expect(niceQty(12.04)).toBe('12');
    expect(niceQty(7.2)).toBe('7.2');
    expect(niceQty(99.96)).toBe('100');
  });

  it('uses two decimals below 1, trimmed', () => {
    expect(niceQty(0.15)).toBe('0.15');
    expect(niceQty(0.9)).toBe('0.9');
    expect(niceQty(0.1)).toBe('0.1');
  });

  it('never shows 0 for a tiny positive value', () => {
    expect(niceQty(0.01)).toBe('0.01');
    expect(niceQty(0.0199)).toBe('0.02');
    expect(niceQty(0.004)).toBe('0.01');
    expect(niceQty(1e-9)).toBe('0.01');
    expect(niceQty(Number.MIN_VALUE)).toBe('0.01');
  });
});

describe('niceQty: large values', () => {
  it('rounds 100 and above to an integer', () => {
    expect(niceQty(100)).toBe('100');
    expect(niceQty(150.4)).toBe('150');
    expect(niceQty(150.6)).toBe('151');
    expect(niceQty(999.5)).toBe('1000');
  });

  it('never uses exponent notation', () => {
    expect(niceQty(1e6)).toBe('1000000');
    expect(niceQty(1e21)).toBe('1000000000000000000000');
    expect(niceQty(Number.MAX_VALUE)).not.toMatch(/e/i);
  });
});

describe('snapToKitchenFraction', () => {
  it('returns the snapped value or null', () => {
    expect(snapToKitchenFraction(1.49)).toBeCloseTo(1.5, 10);
    expect(snapToKitchenFraction(1.3)).toBeNull();
    expect(snapToKitchenFraction(0.001)).toBeNull();
    expect(snapToKitchenFraction(0)).toBe(0);
  });

  it('honours the allowed list', () => {
    expect(snapToKitchenFraction(1.375, [0.5])).toBeNull();
    expect(snapToKitchenFraction(1.5, [0.5])).toBe(1.5);
    expect(snapToKitchenFraction(2, [])).toBe(2);
  });

  it('is null for non-finite and negative input', () => {
    expect(snapToKitchenFraction(Number.NaN)).toBeNull();
    expect(snapToKitchenFraction(-1)).toBeNull();
    expect(snapToKitchenFraction(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('scaleQty', () => {
  it('scales proportionally', () => {
    expect(scaleQty(200, 4, 6)).toBe(300);
    expect(scaleQty(1, 3, 6)).toBe(2);
    expect(scaleQty(0.5, 4, 2)).toBe(0.25);
  });

  it('keeps null and zero', () => {
    expect(scaleQty(null, 4, 6)).toBeNull();
    expect(scaleQty(0, 4, 6)).toBe(0);
  });

  it('returns null for invalid servings', () => {
    expect(scaleQty(2, 0, 4)).toBeNull();
    expect(scaleQty(2, 4, 0)).toBeNull();
    expect(scaleQty(2, -4, 4)).toBeNull();
    expect(scaleQty(2, Number.NaN, 4)).toBeNull();
    expect(scaleQty(2, 4, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('returns null for invalid quantities', () => {
    expect(scaleQty(Number.NaN, 4, 6)).toBeNull();
    expect(scaleQty(-1, 4, 6)).toBeNull();
    expect(scaleQty(Number.POSITIVE_INFINITY, 4, 6)).toBeNull();
  });

  it('returns null when the result overflows', () => {
    expect(scaleQty(1e308, 1, 100)).toBeNull();
  });

  it('feeds niceQty with readable results', () => {
    expect(niceQty(scaleQty(1, 3, 4))).toBe('1⅓');
    expect(niceQty(scaleQty(0.75, 4, 6))).toBe('1⅛');
    expect(niceQty(scaleQty(1, 4, 6))).toBe('1½');
  });
});

describe('factorText and scaleFactorText', () => {
  it('describes enlargements with the Hebrew "פי" form', () => {
    expect(scaleFactorText(4, 8)).toBe('פי 2');
    expect(scaleFactorText(4, 6)).toBe('פי 1½');
    expect(scaleFactorText(2, 7)).toBe('פי 3½');
    expect(scaleFactorText(1, 1000)).toBe('פי 1000');
    expect(factorText(1.8)).toBe('פי 1.8');
  });

  it('describes reductions as a share of the amount', () => {
    expect(scaleFactorText(4, 2)).toBe('חצי מהכמות');
    expect(scaleFactorText(6, 4)).toBe('⅔ מהכמות');
    expect(scaleFactorText(4, 3)).toBe('¾ מהכמות');
    expect(scaleFactorText(3, 1)).toBe('⅓ מהכמות');
    expect(scaleFactorText(5, 3)).toBe('60% מהכמות');
    expect(scaleFactorText(10, 1)).toBe('10% מהכמות');
    expect(scaleFactorText(1000, 1)).toBe('פחות מ-1% מהכמות');
  });

  it('says original amount when nothing changes', () => {
    expect(scaleFactorText(4, 4)).toBe('כמות מקורית');
    expect(factorText(1.04)).toBe('כמות מקורית');
  });

  it('returns an empty string for invalid input', () => {
    expect(scaleFactorText(0, 4)).toBe('');
    expect(scaleFactorText(4, 0)).toBe('');
    expect(scaleFactorText(-4, 4)).toBe('');
    expect(scaleFactorText(4, Number.NaN)).toBe('');
    expect(scaleFactorText(Number.POSITIVE_INFINITY, 4)).toBe('');
    expect(factorText(0)).toBe('');
    expect(factorText(-2)).toBe('');
    expect(factorText(Number.NaN)).toBe('');
  });
});
