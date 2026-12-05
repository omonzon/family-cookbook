import { X } from 'lucide-react';
import { useSyncExternalStore, type CSSProperties } from 'react';
import { useBottomNavSuppressed } from './suppressBottomNav';
import { dismissToast, pauseToast, resumeToast, useToasts, type Toast } from './toastStore';
import { Button } from './ui';

// UX C3: the bars at the bottom of the screen, mounted once by the app shell (src/App.tsx).
// - They sit above the phone's bottom bar through `--toast-lift` (index.css sets it while the bar
//   is on the page); a page that owns the bottom edge with its own save bar (the editors) lifts
//   them above that bar instead.
// - An info bar ("המתכון עבר לסל המחזור") is in a polite status region that is always in the page,
//   so the first message is announced. An error bar is a `role="alert"` of its own, present only
//   while it shows (an always-present empty alert would break every page's own "the alert says…" check).
// - A bar stays while the pointer is on it or focus is inside it.

function ToastBar({ toast }: { toast: Toast }) {
  const { action } = toast;
  const error = toast.tone === 'error';
  return (
    <div
      onMouseEnter={() => pauseToast(toast.id)}
      onMouseLeave={() => resumeToast(toast.id)}
      onFocus={() => pauseToast(toast.id)}
      onBlur={() => resumeToast(toast.id)}
      // An error is an alert of its own (announced when it appears); info bars are announced by the status region around them.
      role={error ? 'alert' : undefined}
      data-testid="toast"
      data-toast-key={toast.key ?? undefined}
      className={`pointer-events-auto mt-2 flex w-full max-w-md min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-2 text-base text-ink shadow-card ${
        error ? 'border-danger bg-danger-soft' : 'border-line bg-surface'
      }`}
    >
      {/* The message gets its own line when the bar is narrow (large text on a phone), with the actions below it. */}
      <p className="min-w-0 flex-[1_1_10rem] py-1 break-words">{toast.message}</p>
      {action?.href && (
        <a
          href={action.href}
          onClick={() => dismissToast(toast.id)}
          className="inline-flex min-h-11 shrink-0 items-center font-semibold text-accent-strong underline"
        >
          {action.label}
        </a>
      )}
      {action && !action.href && (
        <Button
          className="shrink-0"
          onClick={() => {
            dismissToast(toast.id);
            action.onClick?.();
          }}
        >
          {action.label}
        </Button>
      )}
      {error && (
        <button
          type="button"
          aria-label="סגירת ההודעה"
          onClick={() => dismissToast(toast.id)}
          className="inline-grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink hover:border-accent"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      )}
    </div>
  );
}

/** The height of the page's own bottom bar (`data-save-bar`), or 0. It wraps on a narrow screen, so it is measured, not assumed. */
function saveBarHeight(): number {
  const el = document.querySelector('[data-save-bar]');
  return el ? Math.ceil(el.getBoundingClientRect().height) : 0;
}
// Fable final review L6: measured only while a page that owns the bottom edge is mounted (the editors, cook
// mode), and by watching that page's own bar. Nothing app-wide: the bar's size changes when its buttons wrap
// (ResizeObserver on it) and with the window (resize). If the bar is not in the page yet, the page is watched
// for it only until it shows up.
function subscribeSaveBar(cb: () => void): () => void {
  window.addEventListener('resize', cb);
  let ro: ResizeObserver | null = null;
  let mo: MutationObserver | null = null;
  const searchBody = () => {
    if (mo || typeof MutationObserver !== 'function') return;
    mo = new MutationObserver(() => {
      if (attach()) {
        mo?.disconnect();
        mo = null;
      }
      cb();
    });
    mo.observe(document.body, { childList: true, subtree: true });
  };
  const attach = (): boolean => {
    const bar = document.querySelector('[data-save-bar]');
    if (!bar) return false;
    ro?.disconnect();
    ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        // The bar was replaced (a page that re-mounts it): look for the new one, and watch the page only until it is there.
        if (!bar.isConnected) {
          ro?.disconnect();
          ro = null;
          if (!attach()) searchBody();
        }
        cb();
      });
      ro.observe(bar);
    }
    return true;
  };
  if (!attach()) searchBody();
  return () => {
    window.removeEventListener('resize', cb);
    mo?.disconnect();
    ro?.disconnect();
  };
}
/** No page owns the bottom edge: nothing to measure, nothing to watch. */
const noSubscription = (): (() => void) => () => {};

export function Toasts() {
  const toasts = useToasts();
  // A page that owns the bottom edge with its own sticky save bar (the editors): the bars stand above it.
  const ownsBottomEdge = useBottomNavSuppressed();
  const barHeight = useSyncExternalStore(ownsBottomEdge ? subscribeSaveBar : noSubscription, saveBarHeight, () => 0);
  const style = ownsBottomEdge
    ? ({ '--toast-lift': barHeight > 0 ? `${barHeight}px` : 'calc(5.5rem + env(safe-area-inset-bottom, 0px))' } as CSSProperties)
    : undefined;
  return (
    <div
      data-toasts
      data-overlay
      data-print-hide
      style={style}
      className="pointer-events-none fixed inset-x-0 bottom-[calc(0.75rem+var(--toast-lift,0px))] z-40 flex flex-col items-center px-4 print:hidden"
    >
      <div role="status" className="flex w-full min-w-0 flex-col items-center">
        {toasts.filter((t) => t.tone === 'info').map((t) => (
          <ToastBar key={t.id} toast={t} />
        ))}
      </div>
      {toasts.filter((t) => t.tone === 'error').map((t) => (
        <ToastBar key={t.id} toast={t} />
      ))}
    </div>
  );
}
