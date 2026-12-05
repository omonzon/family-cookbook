import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { GRANDMA_CAKE } from '../demo/fixtures';
import { RecipePage } from './RecipePage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe('demo RecipePage ingredient rows (UX A1)', () => {
  it('the amount sits in a dir=rtl span, not an outer <bdi> that takes its direction from the first strong character', () => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root?.render(<RecipePage recipe={GRANDMA_CAKE} />));
    const rows = [...host.querySelectorAll('li')].filter((li) => li.querySelector('[data-qty]'));
    expect(rows.length).toBeGreaterThan(3);
    for (const li of rows) {
      const qty = li.querySelector('[data-qty]') as HTMLElement;
      const amount = qty.parentElement as HTMLElement;
      expect(amount.tagName).toBe('SPAN');
      expect(amount.getAttribute('dir')).toBe('rtl');
    }
  });
});
