import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiProgress, SLOW_NOTE } from './AiProgress';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// UX D1: the stages of an AI wait come from real events (the page moves `stage`), never from a
// timer here; a screen reader hears only stage changes; seconds show after 5 s; a reassuring
// line after 20 s.
const STAGES = ['מכינים את התמונות', 'שולחים', 'ה-AI קורא את המתכון (עד דקה)', 'מסדרים את התוצאה'];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (stage: number) => act(() => root.render(createElement(AiProgress, { stages: STAGES, stage })));
const status = () => host.querySelector('[role="status"]');
const items = () => [...host.querySelectorAll('li')].map((li) => ({ text: li.textContent ?? '', state: li.getAttribute('data-state') }));

describe('AiProgress', () => {
  it('lists every stage, marks done ones, the current one, and the rest as waiting', () => {
    show(2);
    expect(items()).toEqual([
      { text: expect.stringContaining('מכינים את התמונות'), state: 'done' },
      { text: expect.stringContaining('שולחים'), state: 'done' },
      { text: expect.stringContaining('ה-AI קורא את המתכון (עד דקה)'), state: 'current' },
      { text: expect.stringContaining('מסדרים את התוצאה'), state: 'waiting' },
    ]);
    expect(host.querySelector('[aria-current="step"]')?.textContent).toContain('ה-AI קורא');
  });

  it('never moves a stage by itself: time passing leaves the current stage where the page put it', () => {
    show(1);
    act(() => void vi.advanceTimersByTime(45_000));
    expect(items().map((i) => i.state)).toEqual(['done', 'current', 'waiting', 'waiting']);
  });

  it('announces only the current stage, and only when it changes (the seconds are not announced)', () => {
    show(0);
    expect(status()?.textContent).toBe('מכינים את התמונות');
    const node = status();
    act(() => void vi.advanceTimersByTime(8_000)); // the counter ticks, the announcement stays
    expect(status()).toBe(node);
    expect(status()?.textContent).toBe('מכינים את התמונות');
    show(1);
    expect(status()?.textContent).toBe('שולחים');
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('shows the elapsed seconds only after 5 s, outside the live region', () => {
    show(1);
    expect(host.querySelector('[data-testid="ai-elapsed"]')).toBeNull();
    act(() => void vi.advanceTimersByTime(4_000));
    expect(host.querySelector('[data-testid="ai-elapsed"]')).toBeNull();
    act(() => void vi.advanceTimersByTime(2_000));
    const el = host.querySelector('[data-testid="ai-elapsed"]');
    expect(el?.textContent).toContain('6');
    expect(status()?.contains(el)).toBe(false);
    act(() => void vi.advanceTimersByTime(3_000));
    expect(host.querySelector('[data-testid="ai-elapsed"]')?.textContent).toContain('9');
  });

  it('says "זה לוקח יותר מהרגיל, עוד רגע…" after 20 s and not before', () => {
    show(2);
    act(() => void vi.advanceTimersByTime(19_000));
    expect(host.textContent).not.toContain('זה לוקח יותר מהרגיל');
    act(() => void vi.advanceTimersByTime(2_000));
    expect(host.textContent).toContain('זה לוקח יותר מהרגיל, עוד רגע…');
    expect(SLOW_NOTE).toBe('זה לוקח יותר מהרגיל, עוד רגע…');
  });

  it('keeps counting through a stage change (one wait, one clock)', () => {
    show(0);
    act(() => void vi.advanceTimersByTime(7_000));
    show(2);
    expect(host.querySelector('[data-testid="ai-elapsed"]')?.textContent).toContain('7');
  });
});
