import { act, createElement, useEffect, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./updates', () => ({ hardRefresh: vi.fn(() => Promise.resolve()) }));
const { ChunkErrorBoundary } = await import('./lazyWithReload');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ui-1113 / CI run 43407944977: the boundary around the app's routes was keyed by the hash, so
// every navigation unmounted the whole signed-in app and re-created every Firestore listener;
// until the new listeners answered, pages showed the local snapshot copy, and a save from that
// copy was refused. Navigating must keep the subtree mounted and only clear a shown error.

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

const at = (resetKey: string, child: ComponentType) => act(() => root.render(createElement(ChunkErrorBoundary, { resetKey, children: createElement(child) })));

describe('ChunkErrorBoundary', () => {
  it('keeps its children mounted when the route (resetKey) changes', () => {
    const mounts = vi.fn();
    function Listener() {
      useEffect(() => mounts(), []);
      return createElement('p', null, 'ספר המתכונים');
    }
    at('#/', Listener);
    at('#/recipe/rKubbe/edit', Listener);
    at('#/recipe/rKubbe', Listener);
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe('ספר המתכונים');
  });

  it('shows the reload screen after an error, and clears it on the next navigation', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    function Page() {
      if (broken) throw new Error('boom');
      return createElement('p', null, 'עמוד המתכון');
    }
    at('#/a', Page);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    broken = false;
    at('#/a', Page);
    expect(host.querySelector('[role="alert"]')).not.toBeNull(); // same route: still the error
    at('#/b', Page);
    expect(host.textContent).toBe('עמוד המתכון');
    spy.mockRestore();
  });
});
