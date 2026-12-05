import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { useBareChrome, useBareChromeActive } from './bareChrome';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Fable final review L5: the app's header, footer and page padding go away only while cook mode itself is on
// the screen, not for every state of the cook route (loading, a missing recipe, a data error, the consent gate).
function Probe() {
  return <p data-testid="state">{useBareChromeActive() ? 'bare' : 'chrome'}</p>;
}
function CookPage() {
  useBareChrome();
  return <p>cook</p>;
}

const roots: Root[] = [];
const hosts: HTMLElement[] = [];
function mount(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  roots.push(root);
  hosts.push(host);
  return root;
}
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  for (const h of hosts.splice(0)) h.remove();
});
const state = () => document.querySelector('[data-testid="state"]')?.textContent;

describe('useBareChrome', () => {
  it('the normal chrome is the default (a loading or missing-recipe fallback on the cook route keeps it)', () => {
    mount(<Probe />);
    expect(state()).toBe('chrome');
  });
  it('bare while the cook page is mounted, and back to the chrome when it goes', () => {
    const root = mount(
      <>
        <Probe />
        <CookPage />
      </>,
    );
    expect(state()).toBe('bare');
    act(() => root.render(<Probe />));
    expect(state()).toBe('chrome');
  });
  it('counts: a remount (a new key) never leaves the chrome off', () => {
    const root = mount(
      <>
        <Probe />
        <CookPage key="a" />
      </>,
    );
    act(() =>
      root.render(
        <>
          <Probe />
          <CookPage key="b" />
        </>,
      ),
    );
    expect(state()).toBe('bare');
    act(() => root.render(<Probe />));
    expect(state()).toBe('chrome');
  });
});
