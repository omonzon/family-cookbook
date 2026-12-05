/** Which edges of a horizontal scroller hide more content (logical: start = right in RTL). */
export interface Fades {
  start: boolean;
  end: boolean;
}

/**
 * Pure: from a scroller's metrics, which edges should fade. Uses |scrollLeft| so it works with
 * both RTL models (today's negative scrollLeft and the old positive one).
 */
export function scrollFades({ scrollLeft, scrollWidth, clientWidth }: { scrollLeft: number; scrollWidth: number; clientWidth: number }): Fades {
  const max = scrollWidth - clientWidth;
  if (max <= 1) return { start: false, end: false };
  const pos = Math.abs(scrollLeft);
  return { start: pos > 1, end: pos < max - 1 };
}
