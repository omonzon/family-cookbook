import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTimerStore, type Timer, type TimerStore } from './timers';
import { createClock, useNow, useTimers } from './useTimers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_700_000_000_000;
const spec = { label: '5 דק׳', recipeId: 'rcp_1', stepId: null, seconds: 300 };

describe('createClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps one value between ticks and advances on each tick', () => {
    const clock = createClock(1000);
    const cb = vi.fn();
    const off = clock.subscribe(cb);
    const first = clock.getSnapshot();
    expect(clock.getSnapshot()).toBe(first);
    vi.advanceTimersByTime(1000);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(clock.getSnapshot()).toBe(first + 1000);
    vi.advanceTimersByTime(2000);
    expect(cb).toHaveBeenCalledTimes(3);
    off();
    vi.advanceTimersByTime(5000);
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('re-reads the time when the tab becomes visible again', () => {
    const clock = createClock(1000);
    const cb = vi.fn();
    const off = clock.subscribe(cb);
    vi.setSystemTime(T0 + 60_000); // interval was throttled while hidden
    document.dispatchEvent(new Event('visibilitychange'));
    expect(clock.getSnapshot()).toBe(T0 + 60_000);
    expect(cb).toHaveBeenCalled();
    off();
  });
});

describe('hooks', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  function Probe(props: { store: TimerStore }) {
    const now = useNow(1000);
    const timers: Timer[] = useTimers(props.store, now);
    return createElement(
      'ul',
      null,
      timers.map((t) => createElement('li', { key: t.id }, `${t.label}|${t.state}|${t.remainingMs}`)),
    );
  }

  const text = () => [...container.querySelectorAll('li')].map((li) => li.textContent);

  it('shows timers, counts down every second and flips to done', () => {
    const store = createTimerStore(null, 'k', { newId: () => 'a' });
    store.start({ ...spec, seconds: 3 }, Date.now());
    act(() => root.render(createElement(Probe, { store })));
    expect(text()).toEqual(['5 דק׳|running|3000']);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(text()).toEqual(['5 דק׳|running|2000']);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(text()).toEqual(['5 דק׳|done|0']);
  });

  it('re-renders when the store changes', () => {
    const store = createTimerStore(null);
    act(() => root.render(createElement(Probe, { store })));
    expect(text()).toEqual([]);
    let id = '';
    act(() => {
      id = store.start(spec, Date.now());
    });
    expect(text()).toHaveLength(1);
    act(() => store.pause(id, Date.now()));
    expect(text()[0]).toContain('paused');
    act(() => store.cancel(id));
    expect(text()).toEqual([]);
  });

  it('stops its interval on unmount', () => {
    const store = createTimerStore(null);
    act(() => root.render(createElement(Probe, { store })));
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    root = createRoot(container); // so afterEach can unmount again
  });
});
