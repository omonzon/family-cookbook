// UX C5: swiping between the steps of cook mode. Pure, so the rules are tested without a browser.

export const SWIPE = { minPx: 60, maxMs: 500 } as const;

export interface Gesture {
  /** Pointer travel, in px: dx > 0 is to the right on the screen. */
  dx: number;
  dy: number;
  /** From pointer down to pointer up. */
  ms: number;
}

/**
 * 1 = the next step, -1 = the previous, 0 = not a swipe (too short, too slow, or mostly vertical,
 * which is a scroll). The next step is toward the START side: in right-to-left the finger moves right
 * (like turning a page of a Hebrew book, with "הבא" on the left); left-to-right is the mirror image.
 */
export function swipeStep(g: Gesture, rtl: boolean): 1 | -1 | 0 {
  if (Math.abs(g.dx) <= SWIPE.minPx || g.ms >= SWIPE.maxMs || Math.abs(g.dy) > Math.abs(g.dx)) return 0;
  const towardStart = rtl ? g.dx > 0 : g.dx < 0;
  return towardStart ? 1 : -1;
}

const IGNORED = '[data-no-swipe], [data-timer], input, textarea, select, button, a, label, summary';

/**
 * A swipe that starts on a timer, a checkbox (or anything else you press), or on something that
 * scrolls sideways belongs to that element, not to the step.
 */
export function startsOnIgnored(target: EventTarget | null, root: HTMLElement): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest(IGNORED)) return true;
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}
