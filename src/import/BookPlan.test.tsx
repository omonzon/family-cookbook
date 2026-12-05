import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookPlan } from './BookPlan';

// IMPORT_PLAN F1: the cost screen shown before a cookbook is read: the file, the pages, how many AI
// calls and how long, who pays, the page-range fields, and the two buttons.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const FILE = 'ספר המתכונים של סבתא רחל.pdf';
const render = (over: Partial<Parameters<typeof BookPlan>[0]> = {}) => {
  const onStart = vi.fn();
  const onCancel = vi.fn();
  act(() => root.render(createElement(BookPlan, { fileName: FILE, numPages: 24, personalKey: false, onStart, onCancel, ...over })));
  return { onStart, onCancel };
};
const input = (id: string) => host.querySelector<HTMLInputElement>(`[data-testid="${id}"]`) as HTMLInputElement;
const type = (el: HTMLInputElement, value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const text = () => host.textContent ?? '';
const startButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('התחלת סריקה')) as HTMLButtonElement;

// Final review L1: the import page's wait screen is gone when the cost screen appears, so the heading takes the focus.
describe('BookPlan: focus', () => {
  it('the heading takes the focus when the screen appears (and can, without joining the tab order)', () => {
    render();
    const h = host.querySelector('h2');
    expect(h?.textContent).toBe('נמצא ספר מתכונים');
    expect(h?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(h);
  });
});

describe('BookPlan', () => {
  it('shows the file, the pages, the number of calls, the time and who pays', () => {
    render();
    expect(text()).toContain(FILE);
    expect(text()).toContain('24 עמודים');
    // Final review L6: a window that fails is read again (a retry is another call), so the number is a minimum.
    expect(host.querySelector('[data-testid="book-calls"]')?.textContent).toBe('קריאות ל-AI: לפחות 5');
    expect(host.querySelector('[data-testid="book-minutes"]')?.textContent).toContain('כ-3 דקות');
    expect(text()).toContain('הסריקה משתמשת במכסה המשותפת של המשפחה');
  });

  it('with a personal key the cost line says so', () => {
    render({ personalKey: true });
    expect(text()).toContain('הסריקה משתמשת במפתח האישי שלכם');
    expect(text()).not.toContain('במכסה המשותפת');
  });

  it('the range fields start at 1 and the last page', () => {
    render();
    expect(input('book-from').value).toBe('1');
    expect(input('book-to').value).toBe('24');
  });

  it('changing the range changes the number of calls (pages 1-6 are one call, 1-11 two)', () => {
    render();
    type(input('book-to'), '6');
    expect(host.querySelector('[data-testid="book-calls"]')?.textContent).toContain('1');
    type(input('book-to'), '11');
    expect(host.querySelector('[data-testid="book-calls"]')?.textContent).toContain('2');
  });

  it('"התחלת סריקה" hands over the chosen range', () => {
    const { onStart } = render();
    type(input('book-from'), '3');
    type(input('book-to'), '20');
    act(() => startButton().click());
    expect(onStart).toHaveBeenCalledWith({ from: 3, to: 20 });
  });

  it.each([
    ['from 0', '0', '10'],
    ['to past the last page', '1', '25'],
    ['text', 'א', '10'],
    ['reversed', '9', '3'],
    ['empty', '', ''],
  ])('an invalid range (%s) disables the start button and says why, linked to the field', (_name, from, to) => {
    const { onStart } = render();
    type(input('book-from'), from);
    type(input('book-to'), to);
    expect(startButton().disabled).toBe(true);
    const alert = host.querySelector('[data-testid="book-range-error"]');
    expect(alert?.textContent).toMatch(/\S/);
    expect([input('book-from').getAttribute('aria-invalid'), input('book-to').getAttribute('aria-invalid')]).toContain('true');
    act(() => startButton().click());
    expect(onStart).not.toHaveBeenCalled();
  });

  it('"ביטול" calls onCancel', () => {
    const { onCancel } = render();
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'ביטול')?.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('a very long file name is allowed to wrap (no fixed width) and is shown as typed', () => {
    const long = `${'ספר מתכונים של המשפחה '.repeat(12)}.pdf`;
    render({ fileName: long });
    const el = host.querySelector('[data-testid="book-file-name"]');
    expect(el?.textContent).toBe(long);
    expect(el?.className).toContain('break-words');
  });

  it('a hint asks to keep the screen open', () => {
    render();
    expect(text()).toContain('השאירו את המסך פתוח');
  });
});

// IMPORT_PLAN F7: a scan of this file that was left unfinished (a reload) is offered before a new one starts.
describe('BookPlan: resuming an earlier scan', () => {
  const resume = (over: Partial<NonNullable<Parameters<typeof BookPlan>[0]['resume']>> = {}) => ({ ranges: [{ from: 1, to: 16 }], onContinue: vi.fn(), onRestart: vi.fn(), ...over });

  it('without an earlier scan there is no offer', () => {
    render();
    expect(host.querySelector('[data-testid="book-resume"]')).toBeNull();
  });

  it('offers "נמצאה סריקה קודמת של עמודים 1–16. להמשיך משם?" with "המשך" and "להתחיל מחדש"', () => {
    const r = resume();
    render({ resume: r });
    const box = host.querySelector('[data-testid="book-resume"]') as HTMLElement;
    expect(box.textContent).toContain('נמצאה סריקה קודמת של עמודים 1–16. להמשיך משם?');
    act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === 'המשך')?.click());
    expect(r.onContinue).toHaveBeenCalledTimes(1);
    act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === 'להתחיל מחדש')?.click());
    expect(r.onRestart).toHaveBeenCalledTimes(1);
  });

  it('a scan with a hole names each range, not one span over the pages that were never read', () => {
    render({ resume: resume({ ranges: [{ from: 1, to: 11 }, { from: 21, to: 26 }] }) });
    const box = host.querySelector('[data-testid="book-resume"]') as HTMLElement;
    expect(box.textContent).toContain('נמצאה סריקה קודמת של עמודים 1–11 ו-21–26. להמשיך משם?');
    expect(box.textContent).not.toContain('עמודים 1–26');
  });

  it('one page scanned says "עמוד 1"; the offer is a status message (announced), and the cost screen is still there', () => {
    render({ resume: resume({ ranges: [{ from: 1, to: 1 }] }) });
    const box = host.querySelector('[data-testid="book-resume"]') as HTMLElement;
    expect(box.textContent).toContain('סריקה קודמת של עמוד 1.');
    expect(box.getAttribute('role')).toBe('status');
    expect(host.querySelector('[data-testid="book-calls"]')).not.toBeNull();
  });
});
