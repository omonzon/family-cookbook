import { useEffect, useState, type RefObject } from 'react';

/** Container widths (in rem, so 150% text needs a wider box) from which a page shows two columns. */
export const TWO_COLUMNS_MIN_REM = 48;
/** In print the side column is narrower, so A4 at 100% keeps the template's two columns. */
export const TWO_COLUMNS_MIN_REM_PRINT = 36;

function rootPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

/**
 * Whether the page in `ref` has room for two columns. Decided from the container's own width
 * (so the editor's phone/desktop/A4 previews behave like the real thing) in rem, and re-checked
 * when the text size or print mode changes. The DOM order then always equals the visual order.
 */
export function useTwoColumns(ref: RefObject<HTMLElement | null>): boolean {
  const [two, setTwo] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const printMq = window.matchMedia('print');
    const check = () => {
      const min = printMq.matches ? TWO_COLUMNS_MIN_REM_PRINT : TWO_COLUMNS_MIN_REM;
      setTwo(el.clientWidth / rootPx() >= min - 0.01);
    };
    const ro = new ResizeObserver(check);
    ro.observe(el);
    // The text-size control changes the root font-size (an inline style on <html>).
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    printMq.addEventListener('change', check);
    window.addEventListener('beforeprint', check);
    window.addEventListener('afterprint', check);
    return () => {
      ro.disconnect();
      mo.disconnect();
      printMq.removeEventListener('change', check);
      window.removeEventListener('beforeprint', check);
      window.removeEventListener('afterprint', check);
    };
  }, [ref]);
  return two;
}
