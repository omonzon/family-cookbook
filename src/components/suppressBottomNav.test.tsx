import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { useBottomNavSuppressed, useSuppressBottomNav } from './suppressBottomNav';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// UX B1 (review): a page that renders its own sticky bottom bar (the editor, also inline in the
// advisor) switches the bottom navigation off while it is mounted, whatever the route says.
function Probe() {
  const suppressed = useBottomNavSuppressed();
  return <p data-testid="state">{suppressed ? 'suppressed' : 'shown'}</p>;
}
function Editor() {
  useSuppressBottomNav();
  return <p>editor</p>;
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
  return { host, root };
}
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  for (const h of hosts.splice(0)) h.remove();
});
const state = () => document.querySelector('[data-testid="state"]')?.textContent;

describe('useSuppressBottomNav', () => {
  it('is off by default', () => {
    mount(<Probe />);
    expect(state()).toBe('shown');
  });
  it('is on while an editor is mounted and off again when it goes', () => {
    const { root } = mount(
      <>
        <Probe />
        <Editor />
      </>,
    );
    expect(state()).toBe('suppressed');
    act(() => root.render(<Probe />));
    expect(state()).toBe('shown');
  });
  it('counts: two editors at once keep it on until both are gone', () => {
    const { root } = mount(
      <>
        <Probe />
        <Editor />
        <Editor />
      </>,
    );
    expect(state()).toBe('suppressed');
    act(() =>
      root.render(
        <>
          <Probe />
          <Editor />
        </>,
      ),
    );
    expect(state()).toBe('suppressed');
    act(() => root.render(<Probe />));
    expect(state()).toBe('shown');
  });
});

// Fable fix-release review F4: a page that has no bottom bar of its own (cook mode with no steps) does not suppress anything.
describe('useSuppressBottomNav(enabled)', () => {
  function Maybe({ on }: { on: boolean }) {
    useSuppressBottomNav(on);
    return <p>page</p>;
  }
  it('does nothing when it is told the page has no bar, and starts and stops with that flag', () => {
    const { root } = mount(
      <>
        <Probe />
        <Maybe on={false} />
      </>,
    );
    expect(state()).toBe('shown');
    act(() =>
      root.render(
        <>
          <Probe />
          <Maybe on />
        </>,
      ),
    );
    expect(state()).toBe('suppressed');
    act(() =>
      root.render(
        <>
          <Probe />
          <Maybe on={false} />
        </>,
      ),
    );
    expect(state()).toBe('shown');
  });
});
