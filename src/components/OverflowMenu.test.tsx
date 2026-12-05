import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverflowMenu } from './OverflowMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function setup(onDelete = vi.fn()) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(
      <div>
        <OverflowMenu
          label="פעולות נוספות"
          entries={[
            { key: 'edit', label: 'עריכה', href: '#/recipe/rQ3wE5rT7yU9iO1pA2sD/edit' },
            { key: 'layout', label: 'עריכת עמוד', href: '#/recipe/rQ3wE5rT7yU9iO1pA2sD/layout' },
            { key: 'delete', label: 'מחיקה', onSelect: onDelete, tone: 'danger' },
          ]}
        />
        <p id="outside">מחוץ לתפריט</p>
      </div>,
    ),
  );
  const trigger = host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
  return { trigger, onDelete, items: () => Array.from(host.querySelectorAll('[role="menuitem"]')) as HTMLElement[], menu: () => host.querySelector('[role="menu"]') };
}
const key = (el: Element, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

describe('OverflowMenu', () => {
  it('is a closed button with the label, aria-haspopup=menu and aria-expanded=false', () => {
    const { trigger, menu } = setup();
    expect(trigger.getAttribute('aria-label')).toBe('פעולות נוספות');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(menu()).toBeNull();
  });
  it('opens a role=menu of menuitems in the given order and focuses the first', () => {
    const { trigger, items, menu } = setup();
    act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(menu()).not.toBeNull();
    expect(items().map((i) => i.textContent)).toEqual(['עריכה', 'עריכת עמוד', 'מחיקה']);
    expect(document.activeElement).toBe(items()[0]);
    expect(trigger.getAttribute('aria-controls')).toBe(menu()?.id);
  });
  it('Escape closes it and focus returns to the trigger', () => {
    const { trigger, items, menu } = setup();
    act(() => trigger.click());
    key(items()[1] as HTMLElement, 'Escape');
    expect(menu()).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
  it('arrow keys, Home and End move between items and wrap', () => {
    const { trigger, items } = setup();
    act(() => trigger.click());
    key(items()[0] as HTMLElement, 'ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    key(items()[1] as HTMLElement, 'End');
    expect(document.activeElement).toBe(items()[2]);
    key(items()[2] as HTMLElement, 'ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    key(items()[0] as HTMLElement, 'ArrowUp');
    expect(document.activeElement).toBe(items()[2]);
    key(items()[2] as HTMLElement, 'Home');
    expect(document.activeElement).toBe(items()[0]);
  });
  it('a click outside closes it', () => {
    const { trigger, menu } = setup();
    act(() => trigger.click());
    act(() => void host.querySelector('#outside')?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(menu()).toBeNull();
  });
  it('choosing an action runs it, closes the menu and returns focus to the trigger', () => {
    const { trigger, items, menu, onDelete } = setup();
    act(() => trigger.click());
    act(() => (items()[2] as HTMLElement).click());
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it('links keep their href; the toggle button closes an open menu', () => {
    const { trigger, items, menu } = setup();
    act(() => trigger.click());
    expect(items()[0]?.getAttribute('href')).toBe('#/recipe/rQ3wE5rT7yU9iO1pA2sD/edit');
    act(() => trigger.click());
    expect(menu()).toBeNull();
  });
});
