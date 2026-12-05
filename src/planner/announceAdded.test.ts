import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetToasts, toastSnapshot } from '../components/toastStore';
import { announceAdded } from './announceAdded';

const flush = () => new Promise((r) => setTimeout(r, 0));
const bars = () => toastSnapshot().map((t) => [t.key, t.tone, t.message]);
beforeEach(() => resetToasts());
afterEach(() => resetToasts());

describe('announceAdded (UX C4 review)', () => {
  it('shows "נוסף לתכנון השבועי" with a link to the planner at once', () => {
    announceAdded(new Promise(() => {}));
    expect(bars()).toEqual([['plan-added', 'info', 'נוסף לתכנון השבועי']]);
    expect(toastSnapshot()[0]?.action).toEqual({ label: 'לתכנון', href: '#/planner' });
  });

  it('when the server refuses the write the success bar is replaced by an error, with the reason', async () => {
    let reject!: (e: unknown) => void;
    announceAdded(new Promise<void>((_, rej) => (reject = rej)));
    reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    await flush();
    expect(bars()).toEqual([['plan-add-failed', 'error', 'ההוספה לתכנון השבועי נכשלה: אין לכם הרשאה לפעולה הזאת.']]);
  });

  it('a write that is accepted leaves the success bar alone', async () => {
    announceAdded(Promise.resolve());
    await flush();
    expect(bars()).toEqual([['plan-added', 'info', 'נוסף לתכנון השבועי']]);
  });
});

describe('announceAdded after a sign-out (L4)', () => {
  it('a refusal that arrives after the sign-out raises no error bar for the next person', async () => {
    let reject!: (e: unknown) => void;
    announceAdded(new Promise<void>((_, rej) => (reject = rej)));
    resetToasts();
    reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    await flush();
    expect(bars()).toEqual([]);
  });
});
