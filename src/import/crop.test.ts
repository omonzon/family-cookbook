import { describe, expect, it } from 'vitest';
import { COVER_MAX_SIDE, coverOutputSize, cropRect } from './crop';

// IMPORT_PLAN G5: the arithmetic of cutting a cover out of a photo or page. The canvas part is in the e2e.

describe('cropRect: the pixel rectangle of a box', () => {
  it('a 3000×4000 photo and the box {x: .1, y: .2, w: .5, h: .3}', () => {
    expect(cropRect(3000, 4000, { x: 0.1, y: 0.2, w: 0.5, h: 0.3 })).toEqual({ sx: 300, sy: 800, sw: 1500, sh: 1200 });
  });
  it('a box that touches the edges is the whole picture', () => {
    expect(cropRect(3000, 4000, { x: 0, y: 0, w: 1, h: 1 })).toEqual({ sx: 0, sy: 0, sw: 3000, sh: 4000 });
  });
  it('a box in the far corner never reaches past the picture (rounding)', () => {
    const r = cropRect(3001, 4001, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect(r.sx + r.sw).toBeLessThanOrEqual(3001);
    expect(r.sy + r.sh).toBeLessThanOrEqual(4001);
    expect(r.sw).toBeGreaterThan(1400);
  });
  it('is at least one pixel in each direction, even for a tiny picture', () => {
    expect(cropRect(10, 10, { x: 0.99, y: 0.99, w: 0.08, h: 0.08 })).toEqual({ sx: 9, sy: 9, sw: 1, sh: 1 });
  });
  it('a wide photo keeps the box\'s own proportions (fractions are of width and of height)', () => {
    expect(cropRect(2400, 500, { x: 0.25, y: 0, w: 0.5, h: 1 })).toEqual({ sx: 600, sy: 0, sw: 1200, sh: 500 });
  });
});

describe('coverOutputSize: the output is capped at 1600 px on the long side', () => {
  it('the cap is 1600', () => {
    expect(COVER_MAX_SIDE).toBe(1600);
  });
  it('a crop under the cap is kept as it is', () => {
    expect(coverOutputSize(1500, 1200)).toEqual({ width: 1500, height: 1200 });
  });
  it('a large crop is scaled down, keeping the proportions', () => {
    expect(coverOutputSize(6000, 4000)).toEqual({ width: 1600, height: 1067 });
    expect(coverOutputSize(3000, 4000)).toEqual({ width: 1200, height: 1600 });
  });
  it('never returns less than one pixel', () => {
    expect(coverOutputSize(1, 9000)).toEqual({ width: 1, height: 1600 });
  });
});
