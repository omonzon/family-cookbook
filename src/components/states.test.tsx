import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListSkeleton } from './states';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.useRealTimers();
});
function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

// UX B4: tile-shaped placeholders while the lists load.
describe('ListSkeleton', () => {
  it('is a busy region with five tile-shaped blocks, announced as "טוענים…" to screen readers only', () => {
    const el = render(<ListSkeleton />);
    const region = el.querySelector('[data-testid="list-skeleton"]');
    expect(region?.getAttribute('aria-busy')).toBe('true');
    expect(region?.querySelectorAll('li')).toHaveLength(5);
    // The announcement is a sibling of the busy region, not inside it (assistive technology ignores a busy region's updates).
    expect(region?.querySelector('[role="status"]')).toBeNull();
    const status = el.querySelector('[role="status"]');
    act(() => void vi.advanceTimersByTime(300));
    expect(status?.textContent).toBe('טוענים…');
    expect(status?.className).toContain('sr-only');
    expect(status?.nextElementSibling).toBe(region);
  });
  // Fable final review nit: a live region that is mounted with its text already inside is not announced.
  it('mounts the live region empty and puts "טוענים…" in a moment later, so that it is announced', () => {
    const el = render(<ListSkeleton />);
    const status = el.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status?.textContent).toBe('');
    act(() => void vi.advanceTimersByTime(300));
    expect(el.querySelector('[role="status"]')).toBe(status); // the same element: the text was added to it
    expect(status?.textContent).toBe('טוענים…');
  });
  it('hides the blocks from assistive technology and stops pulsing under prefers-reduced-motion', () => {
    const list = render(<ListSkeleton />).querySelector('ul');
    expect(list?.getAttribute('aria-hidden')).toBe('true');
    for (const li of list?.querySelectorAll('li') ?? []) {
      expect(li.className).toContain('animate-pulse');
      expect(li.className).toContain('motion-reduce:animate-none');
    }
  });
  it('takes the number of rows', () => {
    expect(render(<ListSkeleton rows={3} />).querySelectorAll('li')).toHaveLength(3);
  });
});
