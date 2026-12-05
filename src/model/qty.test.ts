import { describe, expect, it } from 'vitest';
import { parseQty, qtyToText } from './qty';

describe('parseQty', () => {
  it('reads whole numbers, decimals with dot or comma, and fractions', () => {
    expect(parseQty('2')).toBe(2);
    expect(parseQty('1.5')).toBe(1.5);
    expect(parseQty('1,5')).toBe(1.5);
    expect(parseQty('½')).toBe(0.5);
    expect(parseQty('1½')).toBe(1.5);
    expect(parseQty('1 ½')).toBe(1.5);
    expect(parseQty('3/4')).toBe(0.75);
    expect(parseQty('1 1/2')).toBe(1.5);
    expect(parseQty(' ⅓ ')).toBeCloseTo(1 / 3);
  });
  it('treats empty input as no quantity', () => {
    expect(parseQty('')).toBeNull();
    expect(parseQty('   ')).toBeNull();
  });
  it('rejects text, ranges, negatives, zero denominators and huge values', () => {
    expect(parseQty('קצת')).toBeUndefined();
    expect(parseQty('2-3')).toBeUndefined();
    expect(parseQty('-1')).toBeUndefined();
    expect(parseQty('1/0')).toBeUndefined();
    expect(parseQty('1000001')).toBeUndefined();
  });
});

describe('qtyToText', () => {
  it('round-trips through the nice fraction display', () => {
    expect(qtyToText(1.5)).toBe('1½');
    expect(qtyToText(null)).toBe('');
    expect(parseQty(qtyToText(0.75))).toBe(0.75);
  });
});
