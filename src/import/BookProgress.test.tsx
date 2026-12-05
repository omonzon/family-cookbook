import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookProgressView } from './BookProgress';

// IMPORT_PLAN F3 and the final review L1: the screen while a book is read. The cost screen's buttons are gone when it
// appears, so its heading takes the focus; a screen reader then reads "סורקים את הספר" instead of nothing.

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

describe('BookProgressView', () => {
  it('the heading takes the focus when the screen appears', () => {
    act(() => root.render(createElement(BookProgressView, { progress: null, totalPages: 24, startedAt: Date.now(), stopping: false, onStop: vi.fn() })));
    const h = host.querySelector('h2');
    expect(h?.textContent).toBe('סורקים את הספר');
    expect(h?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(h);
  });

  it('a later render (the next window) does not pull the focus back from the "עצירה" button', () => {
    const props = { progress: null, totalPages: 24, startedAt: Date.now(), stopping: false, onStop: vi.fn() };
    act(() => root.render(createElement(BookProgressView, props)));
    const stop = [...host.querySelectorAll('button')].find((b) => b.textContent === 'עצירה') as HTMLButtonElement;
    stop.focus();
    act(() => root.render(createElement(BookProgressView, { ...props, progress: { window: { start: 1, end: 6 }, phase: 'reading', done: 0, total: 5, found: 0, failed: [] } as never })));
    expect(document.activeElement).toBe(stop);
  });
});
