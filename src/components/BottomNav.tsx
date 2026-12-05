import { BookOpen, CalendarDays, MessageCircleQuestion, Plus, ShoppingCart } from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';
import type { Route } from '../router';
import { navItems, type NavKey } from './navItems';
import { useBottomNavSuppressed } from './suppressBottomNav';
import { isTextEntry } from './textEntry';

// UX B1: the phone's main navigation. Fixed to the bottom edge below 64rem (the home action row
// keeps the rest from 64rem up). The room it needs is kept by a rule in index.css on the page
// frame, switched on by `data-bottom-nav` on <html> while the bar is on the page.

const ICONS: Record<NavKey, ComponentType<{ 'aria-hidden'?: 'true'; className?: string }>> = {
  book: BookOpen,
  shopping: ShoppingCart,
  new: Plus,
  planner: CalendarDays,
  advisor: MessageCircleQuestion,
};

/**
 * True while a text field has focus. Phones then show the on-screen keyboard, which pushes a
 * fixed bar up over the field, so the bar steps aside (hidden, not removed: the page keeps its
 * room and does not jump).
 */
function useTyping(): boolean {
  const [typing, setTyping] = useState(() => isTextEntry(document.activeElement));
  useEffect(() => {
    const onIn = (e: FocusEvent) => setTyping(isTextEntry(e.target));
    // Focus moving from one field to the next must not flash the bar: look at where it goes.
    const onOut = (e: FocusEvent) => setTyping(isTextEntry(e.relatedTarget));
    // A focused field that unmounts with its page sends no focusout.
    const recheck = () => requestAnimationFrame(() => setTyping(isTextEntry(document.activeElement)));
    // The state can also stick (a field removed or disabled while focused, a tap that moves focus
    // to the body): look at the real focus after a tap or a key as well.
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    window.addEventListener('hashchange', recheck);
    document.addEventListener('pointerdown', recheck, { capture: true, passive: true });
    document.addEventListener('keyup', recheck, { passive: true });
    return () => {
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
      window.removeEventListener('hashchange', recheck);
      document.removeEventListener('pointerdown', recheck, { capture: true });
      document.removeEventListener('keyup', recheck);
    };
  }, []);
  return typing;
}

export function BottomNav({ route, canEdit, hasAdvisor }: { route: Route; canEdit: boolean; hasAdvisor: boolean }) {
  // A page with its own sticky bottom bar (the editor, also inline in the advisor) asks the bar to step aside.
  const suppressed = useBottomNavSuppressed();
  const items = suppressed ? null : navItems(route, canEdit, hasAdvisor);
  const typing = useTyping();
  const shown = items !== null;

  // Tells index.css to keep room for the bar at the bottom of the page (the last row and the footer
  // must never sit under it). Removed again when the bar goes (cook mode, editors, sign-out).
  useEffect(() => {
    if (!shown) return;
    const root = document.documentElement;
    root.setAttribute('data-bottom-nav', '');
    return () => root.removeAttribute('data-bottom-nav');
  }, [shown]);

  if (!items) return null;
  return (
    <nav
      aria-label="ניווט ראשי"
      data-overlay
      data-print-hide
      data-bottom-nav-bar
      className={`fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] ps-[env(safe-area-inset-right)] pe-[env(safe-area-inset-left)] lg:hidden print:hidden ${
        typing ? 'invisible' : ''
      }`}
    >
      <ul className="mx-auto flex min-h-[var(--bottom-nav-h)] max-w-xl items-stretch justify-around">
        {items.map((item) => {
          const Icon = ICONS[item.key];
          const isNew = item.key === 'new';
          return (
            <li key={item.key} className="flex min-w-0 flex-1">
              <a
                href={item.hash}
                aria-current={item.current ? 'page' : undefined}
                aria-label={isNew ? item.label : undefined}
                className="flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-semibold text-ink-muted no-underline hover:text-accent-strong aria-[current=page]:text-accent-strong aria-[current=page]:shadow-[inset_0_0.1875rem_0_0_var(--accent)]"
              >
                {isNew ? (
                  <span data-nav-plus className="grid size-12 place-items-center rounded-full bg-accent text-on-accent shadow-card">
                    <Icon aria-hidden="true" className="size-6" />
                  </span>
                ) : (
                  <>
                    <Icon aria-hidden="true" className="size-6 shrink-0" />
                    <span className="max-w-full truncate">{item.label}</span>
                  </>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
