import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ClarityPanel } from './ClarityPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});
function render(node: React.ReactNode): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

describe('ClarityPanel', () => {
  it('shows nothing without a clarity score', () => {
    expect(render(<ClarityPanel clarity={null} />).innerHTML).toBe('');
    expect(render(<ClarityPanel clarity={undefined} />).innerHTML).toBe('');
  });

  it('is collapsed with the score as the button, and opens to the fixes under "what to improve in the writing"', () => {
    const el = render(<ClarityPanel clarity={{ score: 3, fixes: ['לא צוין גודל התבנית.', 'חסרה טמפרטורת אפייה.'] }} />);
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="clarity-toggle"]');
    expect(toggle?.textContent).toContain('ציון בהירות המתכון');
    expect(el.querySelector('[data-testid="clarity-score"]')?.textContent).toBe('3/5');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    const body = el.querySelector<HTMLElement>(`#${toggle?.getAttribute('aria-controls')}`);
    expect(body?.hidden).toBe(true);
    act(() => toggle?.click());
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(body?.hidden).toBe(false);
    expect(body?.textContent).toContain('מה אפשר לשפר בכתיבה');
    expect(body?.textContent).toContain('ולא כמה הוא טעים');
    expect([...el.querySelectorAll('[data-testid="clarity-fixes"] li')].map((li) => li.textContent)).toEqual(['לא צוין גודל התבנית.', 'חסרה טמפרטורת אפייה.']);
  });

  it('a full score with no notes says there is nothing to improve', () => {
    const el = render(<ClarityPanel clarity={{ score: 5, fixes: [] }} />);
    expect(el.querySelector('[data-testid="clarity-no-fixes"]')?.textContent).toBe('לא מצאנו מה לשפר בכתיבה.');
    expect(el.querySelector('[data-testid="clarity-fixes"]')).toBeNull();
  });

  it('AI text is shown as text, never as markup', () => {
    const el = render(<ClarityPanel clarity={{ score: 2, fixes: ['<img src=x onerror=alert(1)> חסרות כמויות'] }} />);
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
