import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { HELP_SECTIONS } from '../help/content';
import { HelpPage } from './HelpPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}

describe('HelpPage', () => {
  it('has one h1, one collapsed <details> per section with the title in its summary, and the bullets as a list', () => {
    const el = render(<HelpPage />);
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    const details = el.querySelectorAll('details');
    expect(details).toHaveLength(HELP_SECTIONS.length);
    HELP_SECTIONS.forEach((s, i) => {
      const d = details[i];
      expect(d?.hasAttribute('open')).toBe(false);
      expect(d?.querySelector('summary')?.textContent).toContain(s.title);
      expect(d?.id).toBe(`help-${s.id}`);
      const items = [...(d?.querySelectorAll('li') ?? [])].map((li) => li.textContent);
      expect(items).toEqual(s.bullets);
    });
  });

  it('ends with links to the privacy and legal pages and to the back of the book', () => {
    const el = render(<HelpPage />);
    const links = [...el.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(['#/privacy', '#/terms', '#/ai', '#/accessibility']));
  });

  it('shows the version and the update check', () => {
    const el = render(<HelpPage />);
    expect(el.querySelector('[data-testid="help-version"]')?.textContent).toContain('בדיקת עדכון');
  });
});
