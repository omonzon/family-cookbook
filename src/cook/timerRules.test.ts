import { describe, expect, it } from 'vitest';
import { applyTimerCommand, startStepTimer, timerBlocksStart, TIMER_BUSY_NOTE, type StepTimerContext } from './timerRules';
import { createTimerStore, type Timer } from './timers';
import { at } from './test-helpers';

function fakeStorage() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const T0 = 1_700_000_000_000;
const RECIPE = 'rChaminTimerRules01';
const OTHER_RECIPE = 'rKugelTimerRules0001';

function makeStore() {
  let n = 0;
  const storage = fakeStorage();
  const store = createTimerStore(storage, 'cookbook.timers', { newId: () => `tmr_${++n}` });
  return { store, storage };
}

const ctx = (over: Partial<StepTimerContext> = {}): StepTimerContext => ({
  recipeId: RECIPE,
  stepId: 'stpBakeStep0001',
  stepNumber: 3,
  suggestion: { label: '20 דק׳', seconds: 1200 },
  now: T0,
  ...over,
});

const mine = (store: ReturnType<typeof makeStore>['store'], now = T0): Timer[] => store.list(now).filter((t) => t.recipeId === RECIPE);

describe('one timer at a time', () => {
  it('starts the step timer when nothing is active, with the step number in the label', () => {
    const { store } = makeStore();
    const out = startStepTimer(store, ctx());
    expect(out).toMatchObject({ ok: true, effect: 'started' });
    const t = at(mine(store), 0);
    expect(t).toMatchObject({ label: 'שלב 3: 20 דק׳', recipeId: RECIPE, stepId: 'stpBakeStep0001', durationMs: 1_200_000, state: 'running' });
  });

  it('refuses a second start while one is running, and keeps the first one untouched', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    const before = JSON.stringify(store.list(T0));
    const out = startStepTimer(store, ctx({ now: T0 + 5000, suggestion: { label: '5 דק׳', seconds: 300 } }));
    expect(out).toEqual({ ok: false, reason: 'busy', message: TIMER_BUSY_NOTE });
    expect(mine(store, T0)).toHaveLength(1);
    expect(JSON.stringify(store.list(T0))).toBe(before); // nothing deleted, replaced or edited
  });

  it('also refuses while the running one is paused (it has not ended or been cancelled)', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    store.pause(at(mine(store), 0).id, T0 + 1000);
    expect(startStepTimer(store, ctx({ now: T0 + 2000 }))).toMatchObject({ ok: false, reason: 'busy' });
    expect(mine(store, T0 + 2000)).toHaveLength(1);
  });

  it('allows a new one once the previous finished, and the finished one stays in the list', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    const later = T0 + 1_200_001;
    expect(timerBlocksStart(mine(store, later))).toBe(false);
    expect(startStepTimer(store, ctx({ now: later, suggestion: { label: '5 דק׳', seconds: 300 } }))).toMatchObject({ ok: true, effect: 'started' });
    expect(mine(store, later).map((t) => t.state)).toEqual(['done', 'running']);
  });

  it('allows a new one after the previous was cancelled', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    store.cancel(at(mine(store), 0).id);
    expect(startStepTimer(store, ctx({ now: T0 + 1000 }))).toMatchObject({ ok: true });
    expect(mine(store, T0 + 1000)).toHaveLength(1);
  });

  it('a timer of another recipe does not block this page (the page shows only its own)', () => {
    const { store } = makeStore();
    store.start({ label: 'שלב 1: 10 דק׳', recipeId: OTHER_RECIPE, stepId: null, seconds: 600 }, T0);
    expect(startStepTimer(store, ctx())).toMatchObject({ ok: true });
    expect(store.list(T0)).toHaveLength(2);
  });

  it('says so when the step has no timer, and starts nothing', () => {
    const { store } = makeStore();
    const out = startStepTimer(store, ctx({ suggestion: undefined }));
    expect(out).toMatchObject({ ok: false, reason: 'no-timer-in-step' });
    expect(out.message).toBe('אין טיימר בשלב הזה.');
    expect(store.list(T0)).toEqual([]);
  });

  it('reports a refused start (store full of live timers) as blocked, not as an error', () => {
    const { store } = makeStore();
    for (let i = 0; i < 20; i++) store.start({ label: `t${i}`, recipeId: OTHER_RECIPE, stepId: null, seconds: 600 }, T0);
    expect(startStepTimer(store, ctx())).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('timerBlocksStart: running and paused block, done does not', () => {
    const base = { id: 'a', label: 'x', recipeId: RECIPE, stepId: null, durationMs: 1000, endsAt: T0, remainingMs: 1000 };
    expect(timerBlocksStart([])).toBe(false);
    expect(timerBlocksStart([{ ...base, state: 'running' }])).toBe(true);
    expect(timerBlocksStart([{ ...base, state: 'paused', endsAt: null }])).toBe(true);
    expect(timerBlocksStart([{ ...base, state: 'done', remainingMs: 0 }])).toBe(false);
  });
});

describe('voice timer commands', () => {
  it('timer-start starts the current step timer; again while it runs is blocked', () => {
    const { store } = makeStore();
    expect(applyTimerCommand('timer-start', store, ctx())).toMatchObject({ ok: true, effect: 'started' });
    expect(applyTimerCommand('timer-start', store, ctx({ now: T0 + 1000 }))).toMatchObject({ ok: false, reason: 'busy' });
    expect(mine(store, T0 + 1000)).toHaveLength(1);
  });

  it('timer-start on a step without a timer: blocked with a short note, nothing thrown', () => {
    const { store } = makeStore();
    expect(applyTimerCommand('timer-start', store, ctx({ suggestion: undefined }))).toMatchObject({ ok: false, reason: 'no-timer-in-step' });
  });

  it('timer-pause freezes the running timer at its remaining time', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    const out = applyTimerCommand('timer-pause', store, ctx({ now: T0 + 60_000 }));
    expect(out).toMatchObject({ ok: true, effect: 'paused' });
    const t = at(mine(store, T0 + 120_000), 0);
    expect(t).toMatchObject({ state: 'paused', endsAt: null, remainingMs: 1_140_000 });
  });

  it('timer-pause with nothing running, or already paused, is blocked', () => {
    const { store } = makeStore();
    expect(applyTimerCommand('timer-pause', store, ctx())).toMatchObject({ ok: false, reason: 'nothing-to-pause' });
    startStepTimer(store, ctx());
    applyTimerCommand('timer-pause', store, ctx({ now: T0 + 1000 }));
    expect(applyTimerCommand('timer-pause', store, ctx({ now: T0 + 2000 }))).toMatchObject({ ok: false, reason: 'already-paused' });
  });

  it('timer-start on a paused timer resumes it (it does not start a second one)', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    applyTimerCommand('timer-pause', store, ctx({ now: T0 + 60_000 }));
    const out = applyTimerCommand('timer-start', store, ctx({ now: T0 + 500_000 }));
    expect(out).toMatchObject({ ok: true, effect: 'resumed' });
    expect(mine(store, T0 + 500_000)).toHaveLength(1);
    expect(at(mine(store, T0 + 500_000), 0)).toMatchObject({ state: 'running', endsAt: T0 + 500_000 + 1_140_000 });
  });

  it('a paused timer resumes even on a step with no timer of its own (the timer belongs to the recipe)', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    applyTimerCommand('timer-pause', store, ctx({ now: T0 + 1000 }));
    expect(applyTimerCommand('timer-start', store, ctx({ now: T0 + 2000, suggestion: undefined, stepNumber: 4, stepId: 'stpOther000001' }))).toMatchObject({ ok: true, effect: 'resumed' });
  });

  it('timer-stop cancels (resets) the running timer, and then a new one may start', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    expect(applyTimerCommand('timer-stop', store, ctx({ now: T0 + 1000 }))).toMatchObject({ ok: true, effect: 'stopped' });
    expect(mine(store, T0 + 1000)).toEqual([]);
    expect(applyTimerCommand('timer-start', store, ctx({ now: T0 + 2000 }))).toMatchObject({ ok: true, effect: 'started' });
  });

  it('timer-stop cancels a paused timer too', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    applyTimerCommand('timer-pause', store, ctx({ now: T0 + 1000 }));
    expect(applyTimerCommand('timer-stop', store, ctx({ now: T0 + 2000 }))).toMatchObject({ ok: true, effect: 'stopped' });
    expect(mine(store, T0 + 2000)).toEqual([]);
  });

  it('timer-stop on a finished (ringing) timer dismisses it', () => {
    const { store } = makeStore();
    startStepTimer(store, ctx());
    const later = T0 + 1_300_000;
    expect(applyTimerCommand('timer-stop', store, ctx({ now: later }))).toMatchObject({ ok: true, effect: 'dismissed' });
    expect(mine(store, later)).toEqual([]);
  });

  it('timer-stop only touches this recipe, and with nothing to stop it is blocked', () => {
    const { store } = makeStore();
    store.start({ label: 'שלב 1: 10 דק׳', recipeId: OTHER_RECIPE, stepId: null, seconds: 600 }, T0);
    expect(applyTimerCommand('timer-stop', store, ctx())).toMatchObject({ ok: false, reason: 'nothing-to-stop' });
    expect(store.list(T0)).toHaveLength(1);
  });

  it('survives a reload: a timer restored from storage still blocks a new start', () => {
    const { store, storage } = makeStore();
    startStepTimer(store, ctx());
    const reloaded = createTimerStore(storage, 'cookbook.timers');
    expect(startStepTimer(reloaded, ctx({ now: T0 + 3000 }))).toMatchObject({ ok: false, reason: 'busy' });
    expect(reloaded.list(T0 + 3000)).toHaveLength(1);
  });

  it('with several live timers left over from before the rule, stop removes one at a time, oldest first', () => {
    const { store } = makeStore();
    store.start({ label: 'א', recipeId: RECIPE, stepId: null, seconds: 600 }, T0);
    store.start({ label: 'ב', recipeId: RECIPE, stepId: null, seconds: 600 }, T0);
    applyTimerCommand('timer-stop', store, ctx({ now: T0 + 1 }));
    expect(mine(store, T0 + 1).map((t) => t.label)).toEqual(['ב']);
  });
});
