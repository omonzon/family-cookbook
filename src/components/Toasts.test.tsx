import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSuppressBottomNav } from './suppressBottomNav';
import { Toasts } from './Toasts';
import { resetToasts, showToast, toastSnapshot } from './toastStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  resetToasts();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Toasts />));
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  resetToasts();
  vi.useRealTimers();
});

const status = () => host.querySelector('[role="status"]') as HTMLElement;
const alertRegion = () => host.querySelector('[role="alert"]') as HTMLElement;
const show = (...args: Parameters<typeof showToast>) => act(() => void showToast(...args));

describe('<Toasts>', () => {
  it('always has an (empty) polite status region, so the first message is announced, and no alert until there is an error', () => {
    expect(status()).not.toBeNull();
    expect(status().textContent).toBe('');
    // Pages and specs look for "the alert" on a page: an empty one of ours would be in their way.
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('an info toast sits in the status region with its message and a working action button', () => {
    const undo = vi.fn();
    show({ message: 'המתכון עבר לסל המחזור', durationMs: 8000, action: { label: 'ביטול', onClick: undo } });
    expect(status().textContent).toContain('המתכון עבר לסל המחזור');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    const button = Array.from(status().querySelectorAll('button')).find((b) => b.textContent === 'ביטול') as HTMLButtonElement;
    expect(button.className).toContain('min-h-11');
    act(() => button.click());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(toastSnapshot()).toEqual([]); // choosing the action closes the bar
  });

  it('an error toast sits in the alert region, with a link action and a close button, and never times out', () => {
    show({ message: 'השמירה נכשלה: אין לכם הרשאה לפעולה הזאת. הטיוטה נשמרה.', tone: 'error', durationMs: null, action: { label: 'חזרה לעריכה', href: '#/recipe/rKugelUXE2E000000001/edit' } });
    expect(alertRegion().textContent).toContain('השמירה נכשלה');
    const link = alertRegion().querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('#/recipe/rKugelUXE2E000000001/edit');
    expect(link.textContent).toBe('חזרה לעריכה');
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(alertRegion().textContent).toContain('השמירה נכשלה');
    const close = alertRegion().querySelector('button[aria-label="סגירת ההודעה"]') as HTMLButtonElement;
    act(() => close.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('closes by itself after its time, but not while the pointer is on it or focus is inside it', () => {
    show({ message: 'המתכון עבר לסל המחזור', durationMs: 8000, action: { label: 'ביטול', onClick: () => {} } });
    const toast = status().firstElementChild as HTMLElement;
    act(() => void toast.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    act(() => void vi.advanceTimersByTime(30_000));
    expect(status().textContent).toContain('המתכון עבר לסל המחזור');
    act(() => void toast.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    // Focus inside holds it as well (a keyboard user is on the undo button).
    const button = toast.querySelector('button') as HTMLButtonElement;
    act(() => void button.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    act(() => void vi.advanceTimersByTime(30_000));
    expect(status().textContent).toContain('המתכון עבר לסל המחזור');
    act(() => void button.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    act(() => void vi.advanceTimersByTime(8001));
    expect(status().textContent).toBe('');
  });

  it('stays above the bottom bar and the editor save bar through CSS variables, not fixed numbers', () => {
    show({ message: 'המתכון עבר לסל המחזור', durationMs: 8000 });
    const stack = host.querySelector('[data-toasts]') as HTMLElement;
    expect(stack.className).toMatch(/fixed/);
    expect(stack.className).toContain('--toast-lift');
    expect(stack.hasAttribute('data-overlay')).toBe(true); // an opaque layer on purpose: the layout guards skip it
    expect(stack.className).not.toMatch(/\b(left|right)-|\b[mp][lr]-/); // logical properties only
  });
});

// Fable review F9d: the editor's save bar wraps on a narrow screen, so its height is measured.
function Page({ barHeight }: { barHeight: number }) {
  useSuppressBottomNav();
  return (
    <div
      data-save-bar
      ref={(el) => {
        if (el) el.getBoundingClientRect = () => ({ height: barHeight, width: 390, top: 844 - barHeight, bottom: 844, left: 0, right: 390, x: 0, y: 844 - barHeight, toJSON: () => ({}) });
      }}
    >
      שמירת המתכון
    </div>
  );
}

describe('<Toasts> above an editor\'s save bar', () => {
  const stack = () => host.querySelector('[data-toasts]') as HTMLElement;

  it('lifts a bar by the measured height of the save bar, which grows when its buttons wrap', () => {
    const pageHost = document.createElement('div');
    document.body.append(pageHost);
    const pageRoot = createRoot(pageHost);
    act(() => pageRoot.render(<Page barHeight={72} />));
    show({ message: 'השמירה נכשלה: אין לכם הרשאה לפעולה הזאת. הטיוטה נשמרה.', tone: 'error', durationMs: null });
    expect(stack().style.getPropertyValue('--toast-lift')).toBe('72px');
    act(() => pageRoot.render(<Page barHeight={128} />));
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(stack().style.getPropertyValue('--toast-lift')).toBe('128px');
    act(() => pageRoot.unmount());
    pageHost.remove();
    expect(stack().style.getPropertyValue('--toast-lift')).toBe(''); // the page's own bar is gone: back to the default
  });

  it('falls back to a fixed lift when the page owns the edge without a marked bar', () => {
    function Bare() {
      useSuppressBottomNav();
      return <p>עורך העמוד</p>;
    }
    const pageHost = document.createElement('div');
    document.body.append(pageHost);
    const pageRoot = createRoot(pageHost);
    act(() => pageRoot.render(<Bare />));
    expect(stack().style.getPropertyValue('--toast-lift')).toContain('5.5rem');
    act(() => pageRoot.unmount());
    pageHost.remove();
  });
});

// Fable final review L6: no app-wide watching. The page's own bar is observed, and only while a page that owns
// the bottom edge is mounted.
describe('<Toasts> measuring only while a bottom-edge owner is mounted (L6)', () => {
  const resizeTargets: Element[] = [];
  let resizeCallbacks: (() => void)[] = [];
  let mutationObservers = 0;
  const RealMO = globalThis.MutationObserver;
  const RealRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  beforeEach(() => {
    resizeTargets.length = 0;
    resizeCallbacks = [];
    mutationObservers = 0;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe(el: Element) {
        resizeTargets.push(el);
      }
      disconnect() {}
      unobserve() {}
    };
    globalThis.MutationObserver = class extends RealMO {
      constructor(cb: MutationCallback) {
        super(cb);
        mutationObservers += 1;
      }
    };
  });
  afterEach(() => {
    globalThis.MutationObserver = RealMO;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RealRO;
  });
  const stack = () => host.querySelector('[data-toasts]') as HTMLElement;
  function mountPage(node: React.ReactNode) {
    const pageHost = document.createElement('div');
    document.body.append(pageHost);
    const pageRoot = createRoot(pageHost);
    act(() => pageRoot.render(node));
    return () => {
      act(() => pageRoot.unmount());
      pageHost.remove();
    };
  }

  it('watches nothing while no page owns the bottom edge', () => {
    act(() => root?.unmount()); // a fresh mount under the fakes
    root = createRoot(host);
    act(() => root?.render(<Toasts />));
    show({ message: 'המתכון עבר לסל המחזור', durationMs: 8000 });
    act(() => void document.body.append(document.createElement('div')));
    expect(mutationObservers).toBe(0);
    expect(resizeTargets).toEqual([]);
  });

  it('observes the page\'s own bar (not the whole body) once an owner is mounted, and re-measures when it resizes', () => {
    show({ message: 'השמירה נכשלה', tone: 'error', durationMs: null });
    const unmount = mountPage(<Page barHeight={72} />);
    const bar = document.querySelector('[data-save-bar]');
    expect(bar).not.toBeNull();
    expect(resizeTargets).toContain(bar);
    expect(mutationObservers).toBe(0); // the bar was there: no search of the body
    expect(stack().style.getPropertyValue('--toast-lift')).toBe('72px');
    unmount();
  });

  it('an owner whose bar shows up later is picked up, and the search of the body stops once it has', async () => {
    function LateBar() {
      useSuppressBottomNav();
      const [on, setOn] = useState(false);
      useEffect(() => {
        const t = setTimeout(() => setOn(true), 100);
        return () => clearTimeout(t);
      }, []);
      return on ? <div data-save-bar>שמירה</div> : <p>עורך</p>;
    }
    const unmount = mountPage(<LateBar />);
    expect(mutationObservers).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(150); // the bar renders; the observer's callback is a microtask
    });
    expect(resizeTargets.length).toBe(1);
    unmount();
  });
});

// Fable fix-release review F4: if the bar being watched is replaced, the new one is found.
describe('<Toasts> when the page\'s bar is replaced (F4)', () => {
  const targets: Element[] = [];
  const callbacks: (() => void)[] = [];
  let swap: (() => void) | null = null;
  const RealRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  beforeEach(() => {
    targets.length = 0;
    callbacks.length = 0;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
      observe(el: Element) {
        targets.push(el);
      }
      disconnect() {}
      unobserve() {}
    };
  });
  afterEach(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RealRO;
  });

  it('a removed bar (the observer reports it gone) is dropped and the one that replaced it is observed', () => {
    function Swapping() {
      useSuppressBottomNav();
      const [n, setN] = useState(1);
      useEffect(() => {
        swap = () => setN((x) => x + 1);
        return () => void (swap = null);
      }, []);
      return <div key={n} data-save-bar data-n={n}>שמירה</div>;
    }
    const pageHost = document.createElement('div');
    document.body.append(pageHost);
    const pageRoot = createRoot(pageHost);
    act(() => pageRoot.render(<Swapping />));
    expect(targets).toHaveLength(1);
    expect(targets[0]?.getAttribute('data-n')).toBe('1');
    act(() => swap?.()); // a new bar element takes the old one's place
    act(() => callbacks[0]?.()); // the observer reports the old one gone
    expect(targets).toHaveLength(2);
    expect(targets[1]?.getAttribute('data-n')).toBe('2');
    act(() => pageRoot.unmount());
    pageHost.remove();
  });
});
