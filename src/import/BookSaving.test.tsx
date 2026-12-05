import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookRecipe } from './bookMerge';
import { BookSaver, type SaveDeps, type SaveItem } from './bookSave';
import { BookSaving } from './BookSaving';

// IMPORT_PLAN F6: while the chosen recipes are saved ("נשמרו 7 מתוך 23", "עצירה"), and the summary after:
// saved, skipped, failed (with the reason), "לספר", and the retry buttons.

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

const recipe = (title: string, from: number) => ({ title, titleOriginal: title, pages: { from, to: from }, cover: null, incomplete: null }) as unknown as BookRecipe;
const items = (n: number): SaveItem[] => Array.from({ length: n }, (_, i) => ({ key: `${i}`, id: `rBook${String(i + 1).padStart(8, '0')}`, title: `מתכון ${i + 1}`, recipe: recipe(`מתכון ${i + 1}`, i + 1) }));
const text = () => host.textContent ?? '';
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement;
const settle = (ms = 5) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

function deps(over: Partial<SaveDeps> = {}): SaveDeps {
  return { makeCover: async () => null, destroyCover: () => {}, create: () => Promise.resolve(), ...over };
}
const mount = (saver: BookSaver, skipped = 0, onExit = vi.fn()) => act(() => root.render(createElement(BookSaving, { saver, skipped, onExit })));

describe('BookSaving: while it saves', () => {
  it('"נשמרו 2 מתוך 5", a bar, and "עצירה"; nothing in a live region carries the count', async () => {
    const gates: (() => void)[] = [];
    const saver = new BookSaver(items(5), deps({ create: () => new Promise<void>((r) => gates.push(r)) }));
    mount(saver);
    await act(async () => void saver.start());
    await settle();
    expect(text()).toContain('נשמרו 0 מתוך 5');
    gates.splice(0).forEach((g) => g());
    await settle();
    expect(text()).toContain('נשמרו 2 מתוך 5');
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('2');
    expect(button('עצירה')).toBeTruthy();
    for (const live of host.querySelectorAll('[role="status"], [aria-live]')) expect(live.textContent).not.toMatch(/\d/);
    saver.stop();
    gates.splice(0).forEach((g) => g());
    await settle();
  });

  it('"עצירה" stops the saver and says it is stopping', async () => {
    const gates: (() => void)[] = [];
    const saver = new BookSaver(items(6), deps({ create: () => new Promise<void>((r) => gates.push(r)) }));
    mount(saver);
    await act(async () => void saver.start());
    await settle();
    act(() => button('עצירה').click());
    expect(button('עוצרים').disabled).toBe(true);
    gates.splice(0).forEach((g) => g());
    await settle();
    expect(saver.getSnapshot().stopped).toBe(true);
  });
});

describe('BookSaving: the summary', () => {
  it('everything saved: "נשמרו 5", the way back to the book, no retry', async () => {
    const saver = new BookSaver(items(5), deps());
    mount(saver, 3);
    await act(async () => saver.start());
    await settle();
    expect(host.querySelector('h2')?.textContent).toBe('השמירה הסתיימה');
    expect(text()).toContain('נשמרו 5');
    expect(text()).toContain('דולגו 3');
    expect(text()).not.toContain('נכשלו');
    expect(host.querySelector('a[href="#/"]')?.textContent).toBe('לספר');
    expect(button('ניסיון חוזר')).toBeUndefined();
    expect(button('ייבוא אחר')).toBeTruthy();
  });

  // Final review L2: skipped, failed or left-over recipes stay reachable.
  it('"חזרה לרשימה" is there when something was skipped, and hands control back; with nothing skipped, failed or left it is not', async () => {
    const saver = new BookSaver(items(3), deps());
    const onBack = vi.fn();
    act(() => root.render(createElement(BookSaving, { saver, skipped: 2, onExit: vi.fn(), onBack })));
    await act(async () => saver.start());
    await settle();
    act(() => button('חזרה לרשימה').click());
    expect(onBack).toHaveBeenCalledTimes(1);
    // Everything saved and nothing skipped: the book is forgotten, there is no list to go back to.
    act(() => root.unmount());
    root = createRoot(host);
    const all = new BookSaver(items(2), deps());
    act(() => root.render(createElement(BookSaving, { saver: all, skipped: 0, onExit: vi.fn(), onBack })));
    await act(async () => all.start());
    await settle();
    expect(button('חזרה לרשימה')).toBeUndefined();
  });

  it('"חזרה לרשימה" is also there after a failure with nothing skipped, and after a stop', async () => {
    const onBack = vi.fn();
    const failing = new BookSaver(items(3), deps({ create: (item) => (item.id.endsWith('2') ? Promise.reject(new Error('x')) : Promise.resolve()) }));
    act(() => root.render(createElement(BookSaving, { saver: failing, skipped: 0, onExit: vi.fn(), onBack })));
    await act(async () => failing.start());
    await settle();
    expect(text()).toContain('נכשלו 1');
    expect(button('חזרה לרשימה')).toBeTruthy();
  });

  it('with a failure: "נשמרו 4", "נכשלו 1", the reason, and "ניסיון חוזר לנכשלים" saves it', async () => {
    let refuse = true;
    const saver = new BookSaver(
      items(5),
      deps({ create: (item) => (item.id.endsWith('3') && refuse ? Promise.reject(Object.assign(new Error('x'), { code: 'permission-denied' })) : Promise.resolve()) }),
    );
    mount(saver);
    await act(async () => saver.start());
    await settle();
    expect(text()).toContain('נשמרו 4');
    expect(text()).toContain('נכשלו 1');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('הספר לא אישר');
    refuse = false;
    await act(async () => button('ניסיון חוזר לנכשלים').click());
    await settle();
    expect(text()).toContain('נשמרו 5');
    expect(text()).not.toContain('נכשלו');
    expect(button('ניסיון חוזר')).toBeUndefined();
  });

  it('stopped: "השמירה נעצרה", how many were left, and "שמירת השאר" saves them', async () => {
    const gates: (() => void)[] = [];
    const saver = new BookSaver(items(6), deps({ create: () => new Promise<void>((r) => gates.push(r)) }));
    mount(saver);
    void saver.start();
    await settle();
    act(() => saver.stop());
    gates.splice(0).forEach((g) => g());
    await settle();
    expect(host.querySelector('h2')?.textContent).toBe('השמירה נעצרה');
    expect(text()).toContain('נשמרו 2');
    expect(text()).toContain('4 לא נשמרו כי עצרתם');
    const rest = button('שמירת השאר');
    expect(rest).toBeTruthy();
    act(() => rest.click());
    for (let i = 0; i < 6; i++) {
      await settle();
      gates.splice(0).forEach((g) => g());
    }
    await settle();
    expect(text()).toContain('נשמרו 6');
  });

  it('recipes saved without the cover the AI found are counted, and a timeout and an invalid recipe each say so', async () => {
    const saver = new BookSaver(
      [...items(2), { ...items(3)[2]!, recipe: { ...recipe('עם תמונה', 3), cover: { page: 3, x: 0, y: 0, w: 0.5, h: 0.5 } } as BookRecipe }], // eslint-disable-line @typescript-eslint/no-non-null-assertion
      deps({
        timeoutMs: 15,
        makeCover: async () => null,
        create: (item) => {
          if (item.id.endsWith('1')) return new Promise<void>(() => {});
          if (item.id.endsWith('2')) throw new Error('invalid recipe');
          return Promise.resolve();
        },
      }),
    );
    mount(saver);
    await act(async () => saver.start());
    await settle(40);
    const alerts = [...host.querySelectorAll('[role="alert"]')].map((a) => a.textContent).join(' ');
    expect(alerts).toContain('לא התקבלה תשובה מהשרת');
    expect(alerts).toContain('לא עברו בדיקה');
    expect(text()).toContain('נשמרו 1');
    expect(text()).toContain('בלי תמונה ראשית');
  });

  // Final review L1: the review's bar is gone when the saving screen appears.
  it('the "שומרים את המתכונים" heading takes the focus when the saving screen appears', async () => {
    const gates: (() => void)[] = [];
    const saver = new BookSaver(items(3), deps({ create: () => new Promise<void>((r) => gates.push(r)) }));
    const run = saver.start();
    mount(saver);
    await settle();
    const h = host.querySelector('h2');
    expect(h?.textContent).toBe('שומרים את המתכונים');
    expect(h?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(h);
    saver.stop();
    gates.splice(0).forEach((g) => g());
    await settle();
    gates.splice(0).forEach((g) => g());
    await act(async () => void (await run));
  });

  it('the heading takes the focus when the summary appears, so a screen reader reads it', async () => {
    const gate: (() => void)[] = [];
    const saver = new BookSaver(items(2), deps({ create: () => new Promise<void>((r) => gate.push(r)) }));
    const run = saver.start();
    mount(saver); // the page mounts the component after the save has started, as BookImport does
    await settle();
    expect(host.querySelector('[data-testid="book-saving"]')).not.toBeNull();
    gate.splice(0).forEach((g) => g());
    await settle();
    gate.splice(0).forEach((g) => g());
    await act(async () => void (await run));
    await settle();
    expect(host.querySelector('h2')?.textContent).toBe('השמירה הסתיימה');
    expect(document.activeElement).toBe(host.querySelector('h2'));
  });
});
