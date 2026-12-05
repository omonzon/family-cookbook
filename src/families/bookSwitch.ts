import { useEffect, useRef } from 'react';
import type { Route } from '../router';

// v0.17.1: when the open book changes (another device, a book I was removed from), a page that
// belongs to the old book is left for the new book's home page, scrolled to the top.
// A page that switches the book itself and then shows its own result there (the restore into a
// new book, on #/family) says which book it is opening first, so that one change doesn't move it
// away before "הספר שוחזר." shows. The switcher (selectFamily) and the invite pages need no mark:
// the first goes home on purpose, the others are never left.

/** Long enough for a large restore (hundreds of recipes); the mark names one new, random book id. */
const EXPECT_TTL_MS = 5 * 60_000;
let expected: { familyId: string; until: number } | null = null;

/** The page on screen is about to make `familyId` the open book and will stay to show the result. */
export function expectBookSwitch(familyId: string): void {
  expected = { familyId, until: Date.now() + EXPECT_TTL_MS };
}

/** True once, for the book the page said it was opening (and not after the mark expired). */
function takeExpected(familyId: string): boolean {
  const e = expected;
  if (!e || e.familyId !== familyId) return false;
  expected = null;
  return Date.now() <= e.until;
}

/** Leaves the current page for `#/` (top of the page) when the open book changes. */
export function useLeavePageOfOldBook(currentFamilyId: string | null, routeName: Route['name']): void {
  const prevFamilyIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevFamilyIdRef.current;
    prevFamilyIdRef.current = currentFamilyId;
    if (!prev || !currentFamilyId || prev === currentFamilyId) return;
    if (takeExpected(currentFamilyId)) return;
    if (routeName !== 'invite' && routeName !== 'bookInvite') {
      if (window.location.hash && window.location.hash !== '#/' && window.location.hash !== '#') {
        window.location.hash = '#/';
      }
      const scrollTop = () => {
        try {
          window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        } catch {
          window.scrollTo(0, 0);
        }
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      };
      scrollTop();
      const raf = requestAnimationFrame(scrollTop);
      return () => cancelAnimationFrame(raf);
    }
  }, [currentFamilyId, routeName]);
}
