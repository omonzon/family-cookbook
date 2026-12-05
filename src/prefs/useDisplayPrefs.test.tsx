import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfile } from './profileStore';
import type { TextSize } from './textSize';

// A quick run of size clicks must not be undone by the profile echo of an earlier click:
// users/{uid} can still report 112.5 after the user has already stepped on to 125.

const resolvers: (() => void)[] = [];
const writeProfile = vi.fn(() => new Promise<void>((r) => resolvers.push(r)));
vi.mock('./profile', () => ({ writeProfile: (...a: unknown[]) => writeProfile(...(a as [])) }));

const { useDisplayPrefs } = await import('./useDisplayPrefs');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UID = 'uDoda7Hq2LmXw9PzR4kT0001';
const seen: { api?: ReturnType<typeof useDisplayPrefs> } = {};
const report = (prefs: ReturnType<typeof useDisplayPrefs>) => {
  seen.api = prefs;
};
function Probe({ profile, out }: { profile: UserProfile | null; out: typeof report }) {
  out(useDisplayPrefs(UID, profile));
  return null;
}
const api = {
  get textSize() {
    return seen.api?.textSize;
  },
  setTextSize: (s: TextSize) => seen.api?.setTextSize(s),
};

let root: Root;
const render = (textScale: TextSize) => act(() => root.render(createElement(Probe, { profile: { theme: 'light', textScale }, out: report })));
const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  localStorage.clear();
  resolvers.length = 0;
  writeProfile.mockClear();
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('useDisplayPrefs text size sync', () => {
  it('a stale echo of an earlier click does not undo a later click', async () => {
    render(100);
    expect(api.textSize).toBe(100);
    act(() => api.setTextSize(112.5));
    act(() => api.setTextSize(125));
    await flush();
    render(112.5); // echo of the first write arrives after the second click
    expect(api.textSize).toBe(125);
    expect(document.documentElement.style.fontSize).toBe('125%');
    await act(async () => {
      for (const r of resolvers) r();
      await Promise.resolve();
    });
    render(125);
    expect(api.textSize).toBe(125);
  });

  it('a change from another device is adopted when nothing is pending here', async () => {
    render(100);
    act(() => api.setTextSize(112.5));
    await flush();
    await act(async () => {
      for (const r of resolvers) r();
      await Promise.resolve();
    });
    render(112.5);
    render(150); // the laptop picked 150%
    expect(api.textSize).toBe(150);
  });
});
