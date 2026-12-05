import { useEffect, useRef, type ReactNode } from 'react';
import { scrollFades } from './scrollFades';

/**
 * A row of actions: one horizontally scrollable line on containers narrower than 64rem
 * (phones, small tablets), the usual wrapping row on wider ones. Styles: `.scroll-row` in
 * index.css. The fades are data attributes written straight to the DOM on scroll and resize,
 * so scrolling never re-renders React.
 */
export function ScrollRow({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const f = scrollFades(el);
      el.toggleAttribute('data-fade-start', f.start);
      el.toggleAttribute('data-fade-end', f.end);
    };
    // Keyboard focus: keep the focused action clear of the fade (scroll-padding does the rest).
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target !== el) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    el.addEventListener('focusin', onFocus);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    // Actions come and go (offline, role) without the row changing size.
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      el.removeEventListener('scroll', update);
      el.removeEventListener('focusin', onFocus);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, []);

  return (
    <div className="@container min-w-0">
      <nav ref={ref} aria-label={label} className="scroll-row" data-testid={testId}>
        {children}
      </nav>
    </div>
  );
}
