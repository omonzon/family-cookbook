import { Ellipsis } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface MenuEntry {
  key: string;
  label: string;
  icon?: ReactNode;
  /** A link entry (navigates) ... */
  href?: string;
  /** ... or an action entry. */
  onSelect?: () => void;
  tone?: 'danger';
  /** Shown but not available (the label says why): stays focusable, does nothing, keeps the menu open. */
  disabled?: boolean;
}

const ITEM = 'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-3 text-start text-base font-semibold no-underline hover:bg-sunken focus-visible:bg-sunken';

/**
 * A "more actions" button with a menu (WAI-ARIA menu button): aria-haspopup, aria-expanded,
 * role=menu / menuitem, arrow keys, Escape and outside click close it, and focus returns to the
 * button. The popover is positioned against the nearest positioned ancestor, not the button: give
 * the row that holds the button `relative`. It then lines up with the row's end edge and can't run
 * past the screen edge when the row wraps (at 150% text the button can sit far from the end).
 */
export function OverflowMenu({ label, entries }: { label: string; entries: readonly MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const items = () => Array.from(wrapRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (e.target instanceof Node && !wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const first = wrapRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
  }, [open]);

  function closeAndReturn() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAndReturn();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    const list = items();
    if (list.length === 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
    list[next]?.focus();
  }

  return (
    <div ref={wrapRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:border-accent"
      >
        <Ellipsis aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <ul id={menuId} role="menu" aria-label={label} className="absolute end-0 top-full z-20 mt-1 flex w-max max-w-[calc(100vw-2rem)] min-w-48 flex-col gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-card">
          {entries.map((e) => (
            <li key={e.key} role="none">
              {e.href !== undefined ? (
                <a role="menuitem" tabIndex={-1} href={e.href} onClick={closeAndReturn} className={`${ITEM} ${e.tone === 'danger' ? 'text-danger' : 'text-ink'}`}>
                  {e.icon}
                  {e.label}
                </a>
              ) : (
                <button
                  role="menuitem"
                  type="button"
                  tabIndex={-1}
                  aria-disabled={e.disabled ? true : undefined}
                  onClick={() => {
                    if (e.disabled) return;
                    e.onSelect?.();
                    closeAndReturn();
                  }}
                  className={`${ITEM} ${e.tone === 'danger' ? 'text-danger' : 'text-ink'} ${e.disabled ? 'cursor-not-allowed opacity-60' : ''}`}
                >
                  {e.icon}
                  {e.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
