import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setNavigationGuard } from '../router';
import { autoUpdateTarget, readLoopGuard } from './autoUpdate';
import type { UpdateState } from './updates';
import { useAutoUpdate } from './useAutoUpdate';

// The hook around decideAutoUpdate: when the app is opened or comes back, and a new version is
// there, it asks for the refresh itself, unless the person is in the middle of something.

const mocks = vi.hoisted(() => ({
  state: { status: 'idle', latest: null } as { status: string; latest: { version: string; sha: string } | null },
  hardRefresh: vi.fn(() => Promise.resolve()),
  runUpdateCheck: vi.fn(() => Promise.resolve()),
}));
vi.mock('./updates', () => ({
  useUpdateState: () => mocks.state as UpdateState,
  hardRefresh: mocks.hardRefresh,
  runUpdateCheck: mocks.runUpdateCheck,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEW_BUILD = { version: '9.9.9', sha: '1234567' };
const updateServiceWorker = vi.fn(() => Promise.resolve());

let root: Root | null = null;
let host: HTMLElement;
function Probe({ needRefresh }: { needRefresh: boolean }) {
  useAutoUpdate({ needRefresh, updateServiceWorker });
  return null;
}
function mount(needRefresh: boolean) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Probe needRefresh={needRefresh} />));
}
function visibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  mocks.state = { status: 'idle', latest: null };
  window.location.hash = '#/';
  sessionStorage.clear();
  visibility('visible');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  setNavigationGuard(null);
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('useAutoUpdate', () => {
  it('looks for a new version when the app is opened, and does nothing when there is none', () => {
    mount(false);
    expect(mocks.runUpdateCheck).toHaveBeenCalledTimes(1);
    expect(updateServiceWorker).not.toHaveBeenCalled();
    expect(mocks.hardRefresh).not.toHaveBeenCalled();
  });

  it('activates a waiting service worker on opening, and remembers the version for the loop guard', () => {
    mount(true);
    expect(updateServiceWorker).toHaveBeenCalledWith(true);
    expect(mocks.hardRefresh).not.toHaveBeenCalled();
    expect(readLoopGuard()).toEqual({ target: 'worker', at: Date.now() });
  });

  it('hard-refreshes when only a newer version.json is known (no worker controls the tab)', () => {
    mocks.state = { status: 'available', latest: NEW_BUILD };
    mount(false);
    expect(mocks.hardRefresh).toHaveBeenCalledTimes(1);
    expect(updateServiceWorker).not.toHaveBeenCalled();
    expect(readLoopGuard()?.target).toBe(autoUpdateTarget(NEW_BUILD));
  });

  it('leaves the banner alone on the recipe editor, in cook mode and on the import page', () => {
    for (const hash of ['#/recipe/new', '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/edit', '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/cook', '#/import']) {
      window.location.hash = hash;
      mount(true);
      act(() => root?.unmount());
      host.remove();
    }
    expect(updateServiceWorker).not.toHaveBeenCalled();
    expect(readLoopGuard()).toBeNull();
  });

  it('leaves the banner alone while a page holds unsaved changes (the navigation guard)', () => {
    setNavigationGuard(() => false);
    mount(true);
    expect(updateServiceWorker).not.toHaveBeenCalled();
  });

  it('leaves the banner alone while a menu is open (the settings panel)', () => {
    const button = document.createElement('button');
    button.setAttribute('aria-expanded', 'true');
    document.body.append(button);
    mount(true);
    expect(updateServiceWorker).not.toHaveBeenCalled();
    button.remove();
  });

  it('leaves the banner alone while a field has focus or a dialog is open', () => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    mount(true);
    expect(updateServiceWorker).not.toHaveBeenCalled();
    field.remove();

    act(() => root?.unmount());
    host.remove();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    mount(true);
    expect(updateServiceWorker).not.toHaveBeenCalled();
    dialog.remove();
  });

  it('does not reload twice for the same version', () => {
    mocks.state = { status: 'available', latest: NEW_BUILD };
    mount(false);
    expect(mocks.hardRefresh).toHaveBeenCalledTimes(1);
    act(() => root?.unmount());
    host.remove();
    // The page came back with the same newer version still showing (a reload that did not help).
    mount(false);
    expect(mocks.hardRefresh).toHaveBeenCalledTimes(1);
  });

  it('takes a version that is found a moment after opening, but not one that is found much later', () => {
    mount(false);
    expect(updateServiceWorker).not.toHaveBeenCalled();
    act(() => root?.render(<Probe needRefresh />)); // the service worker has finished installing
    expect(updateServiceWorker).toHaveBeenCalledWith(true);

    sessionStorage.clear();
    updateServiceWorker.mockClear();
    act(() => root?.unmount());
    host.remove();
    mount(false);
    act(() => void vi.advanceTimersByTime(31_000));
    act(() => root?.render(<Probe needRefresh />));
    expect(updateServiceWorker).not.toHaveBeenCalled();
  });

  it('reloads when the window comes back after a minute or more, not after a short look away', () => {
    mount(false);
    act(() => void vi.advanceTimersByTime(40_000)); // the opening is over
    visibility('hidden');
    act(() => void vi.advanceTimersByTime(20_000));
    act(() => root?.render(<Probe needRefresh />)); // the new worker waits meanwhile (a banner so far)
    expect(updateServiceWorker).not.toHaveBeenCalled();
    visibility('visible');
    expect(updateServiceWorker).not.toHaveBeenCalled(); // only 20 s away

    visibility('hidden');
    act(() => void vi.advanceTimersByTime(90_000));
    visibility('visible');
    expect(updateServiceWorker).toHaveBeenCalledWith(true);
  });

  it('does not reload on coming back after a while while the editor is open', () => {
    window.location.hash = '#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/edit';
    mount(true);
    act(() => void vi.advanceTimersByTime(40_000));
    visibility('hidden');
    act(() => void vi.advanceTimersByTime(5 * 60_000));
    visibility('visible');
    expect(updateServiceWorker).not.toHaveBeenCalled();
  });
});
