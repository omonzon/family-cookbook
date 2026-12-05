import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { Kashrut } from '../model/recipe';
import { KashrutNotes } from './KashrutNotes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

function show(props: { kashrut: Kashrut | null; meatNames: string[]; autoNames?: string[] }): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<KashrutNotes kashrut={props.kashrut} meatNames={props.meatNames} autoNames={props.autoNames ?? []} />));
  return host;
}
const note = (h: HTMLElement) => h.querySelector('[data-testid="kashrut-auto-note"]');
const warning = (h: HTMLElement) => h.querySelector('[data-testid="kashrut-meat-warning"]');

describe('KashrutNotes', () => {
  it('after an automatic switch to meat: a status note names the ingredient, and no warning', () => {
    const h = show({ kashrut: 'meat', meatNames: ['פרגיות'], autoNames: ['פרגיות'] });
    expect(note(h)?.textContent).toBe('סומן בשרי כי יש: פרגיות');
    expect(note(h)?.querySelector('[role="status"]')).not.toBeNull();
    expect(warning(h)).toBeNull();
  });
  it('parve chosen on purpose with meat in the list: an alert names the ingredient; saving is not blocked (it is text only)', () => {
    const h = show({ kashrut: 'parve', meatNames: ['פרגיות', 'חזה עוף'] });
    expect(warning(h)?.textContent).toBe('יש במתכון רכיב בשרי: פרגיות, חזה עוף');
    expect(warning(h)?.querySelector('[role="alert"]')).not.toBeNull();
    expect(note(h)).toBeNull();
    expect(h.querySelector('button, a, input')).toBeNull();
  });
  it('dairy with meat: the warning says meat and milk do not go together', () => {
    const h = show({ kashrut: 'dairy', meatNames: ['נקניקיות'] });
    expect(warning(h)?.textContent).toBe('יש במתכון רכיב בשרי: נקניקיות. בשר וחלב לא מתאימים יחד.');
  });
  it('no kashrut chosen and meat in the list: the warning shows', () => {
    expect(warning(show({ kashrut: null, meatNames: ['אסאדו'] }))?.textContent).toBe('יש במתכון רכיב בשרי: אסאדו');
  });
  it('the note is gone once the person picks another kashrut (the page passes no autoNames then)', () => {
    const h = show({ kashrut: 'parve', meatNames: ['פרגיות'], autoNames: [] });
    expect(note(h)).toBeNull();
    expect(warning(h)).not.toBeNull();
  });
  it('a note is never shown for a kashrut that is not meat, even with stale autoNames', () => {
    expect(note(show({ kashrut: 'parve', meatNames: ['פרגיות'], autoNames: ['פרגיות'] }))).toBeNull();
  });
  it('nothing at all for a recipe without meat, or an empty one', () => {
    expect(show({ kashrut: 'parve', meatNames: [] }).childElementCount).toBe(0);
  });
  it('a very long ingredient name is cut, the list keeps three names and counts the rest', () => {
    const long = 'פרגיות '.repeat(20).trim();
    const h = show({ kashrut: 'parve', meatNames: [long, 'בקר', 'עוף', 'הודו', 'כבש'] });
    const text = warning(h)?.textContent ?? '';
    expect(text).toContain('…');
    expect(text).toContain('ועוד 2');
    expect(text.length).toBeLessThan(120);
  });
});
