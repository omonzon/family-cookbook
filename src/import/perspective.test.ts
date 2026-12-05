import { describe, expect, it } from 'vitest';
import { DEFAULT_CORNERS, applyHomography, homography, moveCorner, outputSize, warpPerspective, type Corners, type Pixels } from './perspective';

// Phase 8a item 4 (PLAN.md §13ג): manual 4-corner crop with perspective correction, in plain
// canvas math (no library, no WebAssembly: the CSP blocks it).

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

/** A w×h image whose pixel (x, y) has red = x, green = y (so the mapping can be read back). */
function gradient(w: number, h: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = x;
      data[i + 1] = y;
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}
const px = (p: Pixels, x: number, y: number) => {
  const i = (y * p.width + x) * 4;
  return [p.data[i], p.data[i + 1], p.data[i + 2], p.data[i + 3]];
};

describe('homography', () => {
  it('maps the four source corners exactly onto the four target corners', () => {
    const src: Corners = [
      { x: 12, y: 30 },
      { x: 190, y: 8 },
      { x: 205, y: 160 },
      { x: 3, y: 140 },
    ];
    const dst: Corners = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
      { x: 0, y: 80 },
    ];
    const H = homography(src, dst);
    src.forEach((p, i) => {
      const q = applyHomography(H, p.x, p.y);
      expect(close(q.x, dst[i]?.x ?? NaN, 1e-6)).toBe(true);
      expect(close(q.y, dst[i]?.y ?? NaN, 1e-6)).toBe(true);
    });
  });
  it('the identity square gives the identity', () => {
    const sq: Corners = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const q = applyHomography(homography(sq, sq), 0.3, 0.7);
    expect(close(q.x, 0.3) && close(q.y, 0.7)).toBe(true);
  });
  it('refuses a degenerate quad (three corners on a line)', () => {
    const line: Corners = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ];
    expect(() => homography(line, DEFAULT_CORNERS)).toThrow();
  });
});

describe('outputSize', () => {
  it('averages opposite edges and keeps the long side within the limit', () => {
    const c: Corners = [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 300 },
      { x: 0, y: 300 },
    ];
    expect(outputSize(c, 1600)).toEqual({ width: 400, height: 300 });
    expect(outputSize(c, 200)).toEqual({ width: 200, height: 150 });
  });
  it('a trapezoid (page photographed from below) gets the mean widths', () => {
    const c: Corners = [
      { x: 50, y: 0 },
      { x: 150, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ];
    const s = outputSize(c, 1600);
    expect(s.width).toBe(150);
    expect(s.height).toBe(Math.round((Math.hypot(50, 100) + Math.hypot(50, 100)) / 2));
  });
});

describe('warpPerspective', () => {
  it('the whole image as the quad returns the same pixels', () => {
    const img = gradient(40, 30);
    const out = warpPerspective(img, [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 30 },
      { x: 0, y: 30 },
    ], 40, 30);
    for (const [x, y] of [
      [0, 0],
      [20, 15],
      [39, 29],
    ] as const) {
      const [r, g] = px(out, x, y);
      expect(Math.abs((r ?? 0) - x)).toBeLessThanOrEqual(1);
      expect(Math.abs((g ?? 0) - y)).toBeLessThanOrEqual(1);
    }
  });
  it('a crop of the middle reads the middle of the source', () => {
    const img = gradient(100, 100);
    const out = warpPerspective(img, [
      { x: 20, y: 30 },
      { x: 80, y: 30 },
      { x: 80, y: 90 },
      { x: 20, y: 90 },
    ], 60, 60);
    const [r, g, , a] = px(out, 0, 0);
    expect(Math.abs((r ?? 0) - 20)).toBeLessThanOrEqual(1);
    expect(Math.abs((g ?? 0) - 30)).toBeLessThanOrEqual(1);
    expect(a).toBe(255);
    const [r2, g2] = px(out, 30, 30);
    expect(Math.abs((r2 ?? 0) - 50)).toBeLessThanOrEqual(1);
    expect(Math.abs((g2 ?? 0) - 60)).toBeLessThanOrEqual(1);
  });
  it('a skewed quad is straightened: its corners land on the output corners', () => {
    const img = gradient(120, 120);
    const quad: Corners = [
      { x: 30, y: 10 },
      { x: 100, y: 20 },
      { x: 110, y: 100 },
      { x: 10, y: 90 },
    ];
    const out = warpPerspective(img, quad, 50, 50);
    const [r, g] = px(out, 0, 0);
    expect(Math.abs((r ?? 0) - 30)).toBeLessThanOrEqual(2);
    expect(Math.abs((g ?? 0) - 10)).toBeLessThanOrEqual(2);
    const [r3, g3] = px(out, 49, 49);
    expect(Math.abs((r3 ?? 0) - 108)).toBeLessThanOrEqual(3);
    expect(Math.abs((g3 ?? 0) - 98)).toBeLessThanOrEqual(3);
  });
});

describe('moving a corner', () => {
  it('stays inside the image and keeps the quad convex-ish (no crossing the opposite side)', () => {
    const c = moveCorner(DEFAULT_CORNERS, 0, { x: -0.2, y: 0.1 });
    expect(c[0]).toEqual({ x: 0, y: 0.1 });
    const far = moveCorner(DEFAULT_CORNERS, 0, { x: 0.99, y: 0.99 });
    // The top-left corner can't pass the other corners (that would fold the page).
    expect(far[0].x).toBeLessThan(far[1].x);
    expect(far[0].y).toBeLessThan(far[3].y);
  });
});
