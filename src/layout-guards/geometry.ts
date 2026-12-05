export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function intersection(a: Box, b: Box): { width: number; height: number } {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return width > 0 && height > 0 ? { width, height } : { width: 0, height: 0 };
}

/** True when the boxes share more than `tolerance` px in both directions (sub-pixel contact is fine). */
export function overlaps(a: Box, b: Box, tolerance = 1): boolean {
  const { width, height } = intersection(a, b);
  return width > tolerance && height > tolerance;
}

export function contains(outer: Box, inner: Box, tolerance = 1): boolean {
  return (
    inner.left >= outer.left - tolerance &&
    inner.right <= outer.right + tolerance &&
    inner.top >= outer.top - tolerance &&
    inner.bottom <= outer.bottom + tolerance
  );
}

/** Clips `box` to `clip`; null when nothing is left. */
export function clipBox(box: Box, clip: Box): Box | null {
  const r = {
    left: Math.max(box.left, clip.left),
    top: Math.max(box.top, clip.top),
    right: Math.min(box.right, clip.right),
    bottom: Math.min(box.bottom, clip.bottom),
  };
  return r.right > r.left && r.bottom > r.top ? r : null;
}

/** "4:3" or "16/9" → width/height ratio; "auto", empty or invalid → null. */
export function parseAspect(value: string | null | undefined): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/.exec(value ?? '');
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}
