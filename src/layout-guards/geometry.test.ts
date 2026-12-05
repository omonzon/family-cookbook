import { describe, expect, it } from 'vitest';
import { contains, intersection, overlaps, parseAspect } from './geometry';

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe('geometry', () => {
  it('measures the intersection of two boxes', () => {
    expect(intersection(box(0, 0, 100, 100), box(50, 60, 100, 100))).toEqual({ width: 50, height: 40 });
    expect(intersection(box(0, 0, 10, 10), box(20, 20, 10, 10))).toEqual({ width: 0, height: 0 });
  });

  it('treats touching or sub-tolerance contact as no overlap', () => {
    expect(overlaps(box(0, 0, 100, 20), box(0, 20, 100, 20))).toBe(false); // stacked lines
    expect(overlaps(box(0, 0, 100, 20), box(0, 19.5, 100, 20))).toBe(false); // 0.5px rounding
    expect(overlaps(box(0, 0, 100, 20), box(0, 15, 100, 20))).toBe(true);
  });

  it('checks containment with a tolerance', () => {
    const frame = box(0, 0, 360, 2000);
    expect(contains(frame, box(10, 10, 340, 50))).toBe(true);
    expect(contains(frame, box(-0.5, 10, 360.5, 50))).toBe(true);
    expect(contains(frame, box(-40, 10, 100, 50))).toBe(false);
    expect(contains(frame, box(300, 10, 100, 50))).toBe(false);
  });

  it('parses aspect ratios', () => {
    expect(parseAspect('4:3')).toBeCloseTo(4 / 3);
    expect(parseAspect('16/9')).toBeCloseTo(16 / 9);
    expect(parseAspect('auto')).toBeNull();
    expect(parseAspect('')).toBeNull();
    expect(parseAspect(null)).toBeNull();
    expect(parseAspect('0:3')).toBeNull();
  });
});
