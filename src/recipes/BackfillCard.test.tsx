import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '../ai/aiError';
import { EMPTY_PROFILE, profileBasis } from '../model/profile';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { BackfillCard } from './BackfillCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const make = (n: number, over: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: `rBc${String(n).padStart(2, '0')}Qx7Zm4Nb1Vc0Lp2`,
  title: `קוגל תפוחי אדמה ${n}`,
  servings: 6,
  ingredientGroups: [{ id: `gBc${n}Lp2Qx7Z`, title: '', items: [{ id: `iBc${n}Lp2Qx7Z`, qty: 3, unitId: null, name: `תפוחי אדמה ${n}`, note: '' }] }],
  steps: [{ id: `sBc${n}Lp2Qx7Z`, text: `אופים ${n} שעות.`, timerSec: null, imageId: null }],
  source: MANUAL_SOURCE,
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 2,
  schemaVersion: 2,
  createdAt: null,
  updatedAt: null,
  deletedAt: null,
  deletedBy: null,
  layout: null,
  parentRecipeId: null,
  versionLabel: '',
  createdAtRaw: null,
  ...over,
});
const rated = (r: Recipe): Recipe => ({ ...r, profile: { ...EMPTY_PROFILE, difficulty: 2, basis: profileBasis(r) } });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

type Rate = (r: Recipe, latest: () => Recipe) => Promise<'saved' | 'changed' | 'nothing'>;

/** Mounts the card over a book held in state: a saved recipe becomes "rated" in the list, like the live list does. */
function mount(initial: Recipe[], rate: Rate, props: { online?: boolean; sleep?: (ms: number, s: AbortSignal) => Promise<void> } = {}) {
  let setBook: (f: (b: Recipe[]) => Recipe[]) => void = () => {};
  function Harness() {
    const [book, set] = useState(initial);
    setBook = set;
    const wrapped: Rate = async (r, latest) => {
      const out = await rate(r, latest);
      if (out === 'saved') set((b) => b.map((x) => (x.id === r.id ? rated(x) : x)));
      return out;
    };
    return <BackfillCard recipes={book} online={props.online ?? true} rate={wrapped} {...(props.sleep ? { sleep: props.sleep } : {})} />;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Harness />));
  return { setBook: (f: (b: Recipe[]) => Recipe[]) => act(() => setBook(f)) };
}
const q = (id: string) => host?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe('BackfillCard', () => {
  it('shows nothing when every recipe has up-to-date ratings', () => {
    mount([rated(make(1)), rated(make(2))], vi.fn());
    expect(host?.innerHTML).toBe('');
  });

  it('says how many recipes need ratings and offers the button', () => {
    mount([make(1), rated(make(2)), make(3)], vi.fn());
    expect(q('backfill-todo')?.textContent).toContain('ל-2 מתכונים אין עדיין מדדים');
    expect(q('backfill-start')?.textContent).toBe('חישוב מדדים לכל המתכונים');
  });

  it('offline: the button is disabled and says why', () => {
    mount([make(1)], vi.fn(), { online: false });
    expect((q('backfill-start') as HTMLButtonElement).disabled).toBe(true);
    expect(host?.textContent).toContain('אין חיבור לרשת');
  });

  it('runs through the recipes with "N מתוך M", then reports and offers nothing more to do', async () => {
    const gates: (() => void)[] = [];
    const rate: Rate = () => new Promise((resolve) => gates.push(() => resolve('saved')));
    mount([make(1), make(2), make(3)], rate);
    act(() => q('backfill-start')?.click());
    await flush();
    expect(q('backfill-progress')?.textContent).toBe('מחשבים מדדים: 0 מתוך 3');
    expect(q('backfill-current')?.textContent).toBe('קוגל תפוחי אדמה 1');
    for (let i = 1; i <= 3; i++) {
      await act(async () => gates.shift()?.());
      await flush();
      if (i < 3) expect(q('backfill-progress')?.textContent).toBe(`מחשבים מדדים: ${i} מתוך 3`);
    }
    expect(q('backfill-result')?.textContent).toContain('3 מתכונים קיבלו מדדים.');
    expect(q('backfill-continue')).toBeNull();
    act(() => host?.querySelector<HTMLButtonElement>('button[aria-label="סגירה"]')?.click());
    expect(host?.innerHTML).toBe('');
  });

  it('can be stopped, and then continues from what is left', async () => {
    const calls: string[] = [];
    let gate: () => void = () => {};
    const rate: Rate = (r) =>
      new Promise((resolve) => {
        calls.push(r.title);
        gate = () => resolve('saved');
      });
    mount([make(1), make(2), make(3)], rate);
    act(() => q('backfill-start')?.click());
    await flush();
    act(() => q('backfill-stop')?.click());
    expect((q('backfill-stop') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => gate());
    await flush();
    expect(q('backfill-result')?.textContent).toContain('עצרתם את החישוב');
    expect(q('backfill-result')?.textContent).toContain('מתכון אחד קיבל מדדים.');
    expect(calls).toEqual(['קוגל תפוחי אדמה 1']);
    expect(q('backfill-continue')?.textContent).toBe('להמשיך עם 2 המתכונים שנשארו');
    // Continue: only the two that are left.
    act(() => q('backfill-continue')?.click());
    await flush();
    expect(calls).toEqual(['קוגל תפוחי אדמה 1', 'קוגל תפוחי אדמה 2']);
  });

  it('a busy AI shows the wait, then goes on by itself', async () => {
    let n = 0;
    const waits: number[] = [];
    const rate: Rate = async () => {
      n += 1;
      if (n === 1) throw new ImportError('ai_busy', 503, 'busy', 12);
      return 'saved';
    };
    mount([make(1)], rate, {
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await act(async () => q('backfill-start')?.click());
    await flush();
    expect(waits).toEqual([12_000]);
    expect(q('backfill-result')?.textContent).toContain('מתכון אחד קיבל מדדים.');
  });

  it('while waiting it says why and for how long', async () => {
    let release: () => void = () => {};
    const rate: Rate = async () => {
      throw new ImportError('ai_quota', 429, 'quota', 40);
    };
    mount([make(1)], rate, { sleep: () => new Promise<void>((r) => (release = r)) });
    await act(async () => q('backfill-start')?.click());
    await flush();
    expect(q('backfill-waiting')?.textContent).toContain('מכסת ה-AI נגמרה לעכשיו');
    expect(q('backfill-waiting')?.textContent).toContain('40 שניות');
    act(() => q('backfill-stop')?.click());
    await act(async () => release());
    await flush();
    expect(q('backfill-result')?.textContent).toContain('עצרתם את החישוב');
  });

  it('the daily limit ends the run with the Worker\'s Hebrew message and a way to continue later', async () => {
    mount([make(1), make(2)], async () => Promise.reject(new ImportError('daily_limit_exceeded', 429, 'daily')));
    await act(async () => q('backfill-start')?.click());
    await flush();
    expect(q('backfill-result')?.textContent).toContain('מכסת ה-AI היומית');
    expect(q('backfill-result')?.textContent).toContain('אפשר להמשיך מאוחר יותר');
    expect(q('backfill-continue')?.textContent).toBe('להמשיך עם 2 המתכונים שנשארו');
  });

  it('leaving the page stops the run: nothing more is asked', async () => {
    const rate = vi.fn<Rate>(() => new Promise(() => {}));
    mount([make(1), make(2)], rate);
    act(() => q('backfill-start')?.click());
    await flush();
    act(() => root?.unmount());
    root = null;
    expect(rate).toHaveBeenCalledTimes(1);
  });
});
