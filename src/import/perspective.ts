// Perspective correction for scanned pages (PLAN.md §13ג, Phase 8a item 4). The person drags the
// four corners of the page; we map that quadrilateral onto an upright rectangle. Plain math on
// the canvas's pixels: no library and no WebAssembly (the CSP has no 'wasm-unsafe-eval').

export interface Point {
  x: number;
  y: number;
}
/** Clockwise from the top-left (physical image coordinates, not reading order): TL, TR, BR, BL. */
export type Corners = [Point, Point, Point, Point];

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Corners as fractions of the image (0..1): the whole photo until the person moves them. */
export const DEFAULT_CORNERS: Corners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/** The smallest gap (fraction of the image) kept between neighbouring corners, so a page never folds. */
const GAP = 0.05;

/** Solves A·x = b (n×n) by Gaussian elimination with partial pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i] ?? 0]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]?.[col] ?? 0) > Math.abs(m[pivot]?.[col] ?? 0)) pivot = r;
    const p = m[pivot];
    if (!p || Math.abs(p[col] ?? 0) < 1e-10) throw new Error('degenerate quadrilateral');
    [m[col], m[pivot]] = [p, m[col] ?? p];
    const row = m[col] ?? p;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const target = m[r];
      if (!target) continue;
      const f = (target[col] ?? 0) / (row[col] ?? 1);
      for (let c = col; c <= n; c++) target[c] = (target[c] ?? 0) - f * (row[c] ?? 0);
    }
  }
  return m.map((row, i) => (row[n] ?? 0) / (row[i] ?? 1));
}

/** The 3×3 homography (row-major, h33 = 1) that maps each src corner onto the dst corner. */
export function homography(src: Corners, dst: Corners): number[] {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i] as Point;
    const { x: u, y: v } = dst[i] as Point;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  return [...solve(a, b), 1];
}

export function applyHomography(h: number[], x: number, y: number): Point {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, k = 0, l = 1] = h;
  const w = g * x + k * y + l;
  return { x: (a * x + b * y + c) / w, y: (d * x + e * y + f) / w };
}

const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);

/** The upright page's size: the mean of opposite edges, scaled so the long side is ≤ maxSide. */
export function outputSize(c: Corners, maxSide: number): { width: number; height: number } {
  const [tl, tr, br, bl] = c;
  const w = (dist(tl, tr) + dist(bl, br)) / 2;
  const h = (dist(tl, bl) + dist(tr, br)) / 2;
  const scale = Math.min(1, maxSide / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * Maps the quad (in source pixels) onto a width×height rectangle: for every output pixel, the
 * inverse homography finds the source point, sampled bilinearly between pixel centres.
 */
export function warpPerspective(src: Pixels, quad: Corners, width: number, height: number): Pixels {
  const rect: Corners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const h = homography(rect, quad);
  const out = new Uint8ClampedArray(width * height * 4);
  const { width: sw, height: sh, data } = src;
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const p = applyHomography(h, u + 0.5, v + 0.5);
      const x = Math.min(sw - 1, Math.max(0, p.x - 0.5));
      const y = Math.min(sh - 1, Math.max(0, p.y - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      const o = (v * width + u) * 4;
      for (let ch = 0; ch < 4; ch++) {
        const p00 = data[(y0 * sw + x0) * 4 + ch] ?? 0;
        const p10 = data[(y0 * sw + x1) * 4 + ch] ?? 0;
        const p01 = data[(y1 * sw + x0) * 4 + ch] ?? 0;
        const p11 = data[(y1 * sw + x1) * 4 + ch] ?? 0;
        out[o + ch] = (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
      }
    }
  }
  return { width, height, data: out };
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Moves corner i to p (fractions of the image), inside the image and never past its neighbours. */
export function moveCorner(c: Corners, i: 0 | 1 | 2 | 3, p: Point): Corners {
  const [tl, tr, br, bl] = c;
  let x = clamp01(p.x);
  let y = clamp01(p.y);
  if (i === 0) {
    x = Math.min(x, tr.x - GAP, br.x - GAP);
    y = Math.min(y, bl.y - GAP, br.y - GAP);
  } else if (i === 1) {
    x = Math.max(x, tl.x + GAP, bl.x + GAP);
    y = Math.min(y, br.y - GAP, bl.y - GAP);
  } else if (i === 2) {
    x = Math.max(x, bl.x + GAP, tl.x + GAP);
    y = Math.max(y, tr.y + GAP, tl.y + GAP);
  } else {
    x = Math.min(x, br.x - GAP, tr.x - GAP);
    y = Math.max(y, tl.y + GAP, tr.y + GAP);
  }
  const next = [...c] as Corners;
  next[i] = { x: clamp01(x), y: clamp01(y) };
  return next;
}

/** Fractions of the image → source pixels. */
export function toPixels(c: Corners, width: number, height: number): Corners {
  return c.map((p) => ({ x: p.x * width, y: p.y * height })) as Corners;
}
