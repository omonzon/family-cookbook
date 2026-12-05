import { describe, expect, it } from 'vitest';
import { formatMinutes, formatQty } from './format';

describe('formatQty', () => {
  it('renders whole numbers and nice fractions', () => {
    expect(formatQty(500)).toBe('500');
    expect(formatQty(0.5)).toBe('½');
    expect(formatQty(1.5)).toBe('1½');
    expect(formatQty(0.75)).toBe('¾');
    expect(formatQty(1 / 3)).toBe('⅓');
    expect(formatQty(2.25)).toBe('2¼');
  });
  it('falls back to one decimal for odd values and empty for null', () => {
    expect(formatQty(1.8)).toBe('1.8');
    expect(formatQty(null)).toBe('');
  });
});

describe('formatMinutes', () => {
  it('uses minutes under an hour and hours above', () => {
    expect(formatMinutes(40)).toBe('40 דק׳');
    expect(formatMinutes(60)).toBe('שעה');
    expect(formatMinutes(90)).toBe('שעה ו-30 דק׳');
    expect(formatMinutes(150)).toBe('2 שע׳ ו-30 דק׳');
  });
});
