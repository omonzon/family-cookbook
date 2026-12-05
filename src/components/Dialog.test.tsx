import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  document.documentElement.style.overflow = '';
});

function Harness({ onClose = () => {}, withAutofocus = true }: { onClose?: () => void; withAutofocus?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button id="opener" onClick={() => setOpen(true)}>
        הוספת מתכון
      </button>
      {open && (
        <Dialog
          title="הוספת מתכון לשבת, סעודת צהרי שבת"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        >
          <input id="first" aria-label="חיפוש מתכון" {...(withAutofocus ? {} : {})} data-autofocus={withAutofocus ? '' : undefined} />
          <button id="middle">עוגת שוקולד</button>
          <button id="last">סלט חצילים של אמא</button>
        </Dialog>
      )}
    </div>
  );
}

function setup(props: Parameters<typeof Harness>[0] = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Harness {...props} />));
  const opener = host.querySelector('#opener') as HTMLButtonElement;
  opener.focus();
  act(() => opener.click());
  return { opener };
}
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;

describe('<Dialog>', () => {
  it('is a modal dialog named by its title', () => {
    setup();
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    const name = document.getElementById(dialog().getAttribute('aria-labelledby') ?? '');
    expect(name?.textContent).toBe('הוספת מתכון לשבת, סעודת צהרי שבת');
  });

  it('puts the focus on the marked field (the search), or on the first control when none is marked', () => {
    setup();
    expect(document.activeElement?.id).toBe('first');
    act(() => root?.unmount());
    host.remove();
    setup({ withAutofocus: false });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('סגירה'); // the close button comes first in the dialog
  });

  it('keeps Tab inside: from the last control to the first, and Shift+Tab the other way round', () => {
    setup();
    const focusables = () => Array.from(dialog().querySelectorAll<HTMLElement>('button, input'));
    const all = focusables();
    const last = all.at(-1) as HTMLElement;
    const first = all[0] as HTMLElement;
    last.focus();
    press(last, 'Tab');
    expect(document.activeElement).toBe(first);
    first.focus();
    press(first, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(last);
    // In the middle Tab is left to the browser (not cancelled).
    const middle = document.getElementById('middle') as HTMLElement;
    middle.focus();
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => void middle.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(false);
  });

  it('Escape closes it once, and the key goes no further', () => {
    const onClose = vi.fn();
    const outside = vi.fn();
    document.addEventListener('keydown', outside);
    setup({ onClose });
    press(document.getElementById('middle') as HTMLElement, 'Escape');
    document.removeEventListener('keydown', outside);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(outside).not.toHaveBeenCalled();
  });

  it('Escape and Tab still work when the focus has dropped to the page (a tapped button that turned disabled)', () => {
    const onClose = vi.fn();
    setup({ onClose });
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => void document.body.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(true);
    expect(dialog().contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    press(document.body, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes from the close button and from a click on the backdrop, not from a click inside', () => {
    const onClose = vi.fn();
    setup({ onClose });
    act(() => (document.getElementById('middle') as HTMLElement).click());
    expect(onClose).not.toHaveBeenCalled();
    act(() => (dialog().querySelector('button[aria-label="סגירה"]') as HTMLButtonElement).click());
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => (document.getElementById('opener') as HTMLButtonElement).click());
    act(() => ((dialog().parentElement as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }))));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('gives the focus back to what opened it, and the page its scrolling', () => {
    const { opener } = setup();
    expect(document.documentElement.style.overflow).toBe('hidden');
    press(document.getElementById('middle') as HTMLElement, 'Escape');
    expect(document.activeElement).toBe(opener);
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('is a full-height sheet on a phone and a centred panel from sm up (classes, logical properties only)', () => {
    setup();
    const panel = dialog();
    expect(panel.className).toContain('h-dvh');
    expect(panel.className).toContain('sm:h-auto');
    expect(panel.className).not.toMatch(/\b(left|right)-|\b[mp][lr]-/);
    expect(panel.parentElement?.hasAttribute('data-overlay')).toBe(true);
  });
});
