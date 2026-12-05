import { describe, expect, it } from 'vitest';
import { frameTime } from './videoFrame';

// IMPORT_PLAN G5: where in the person's own video the cover frame is taken. The decoding is in the e2e.

describe('frameTime', () => {
  it('30% of the duration, or one second when the duration is unknown', () => {
    expect(frameTime(60)).toBeCloseTo(18);
    expect(frameTime(180)).toBeCloseTo(54);
    expect(frameTime(null)).toBe(1);
    expect(frameTime(Infinity)).toBe(1); // a recorded webm often says Infinity
    expect(frameTime(NaN)).toBe(1);
    expect(frameTime(0)).toBe(1);
    expect(frameTime(-3)).toBe(1);
  });
  it('a clip shorter than a second is taken near its start, never past its end', () => {
    expect(frameTime(0.5)).toBeCloseTo(0.15);
    expect(frameTime(0.5)).toBeLessThan(0.5);
  });
});
