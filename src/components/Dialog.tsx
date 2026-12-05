import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

// UX C4: a modal dialog. role="dialog" + aria-modal, the focus goes in (to the element marked
// `data-autofocus`, else the first control), Tab stays inside, Escape and a click on the backdrop
// close it, and the focus returns to what opened it. A full-height sheet below `sm`, a centred
// panel from `sm` up. Mount it only while it is open.

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Dialog({ title, onClose, opener: given, children }: { title: string; onClose: () => void; /** What the focus returns to; default: whatever had it when the dialog opened (a button tapped on some phones never gets it). */ opener?: HTMLElement | null; children: ReactNode }) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const opener = given ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden'; // the page behind does not scroll
    // On the document, in the capture phase: a button that turns disabled when tapped (an added
    // recipe) drops the focus to the page, and Escape and Tab must still belong to the dialog.
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = active instanceof Node && panelRef.current?.contains(active);
      if (!inside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      root.style.overflow = overflow;
      // If the opener is gone (a menu item), the focus stays where the browser put it.
      if (opener?.isConnected) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the opener is read once, when the dialog opens
  }, []);

  return (
    <div
      data-overlay
      data-print-hide
      onClick={(e) => {
        if (e.target === e.currentTarget) closeRef.current();
      }}
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-ink/60 sm:items-center sm:p-4 print:hidden"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-surface shadow-card sm:h-auto sm:max-h-[85dvh] sm:max-w-lg sm:rounded-2xl sm:border sm:border-line"
      >
        <div className="flex min-w-0 items-center justify-between gap-3 border-b border-line bg-sunken px-4 py-3">
          <h2 id={titleId} className="min-w-0 text-lg font-bold break-words">
            {title}
          </h2>
          <button
            type="button"
            aria-label="סגירה"
            onClick={() => closeRef.current()}
            className="inline-grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink hover:border-accent"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}
