import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Live } from '../families/hooks';
import type { StarRating } from './model';

// The stars under a recipe: the family average and count, and my own rating as a radio group
// (tap the chosen star again to remove it). Firestore is faked; the listener is a plain value.
const FAMILY = 'fS7tArQ2mZ9xLp3Rt8Wv';
const RECIPE = 'rSc8mWq2Lp5Zx1Vb7Nk3';
const ME = 'uCarol7hNc4Ye2Ub';

const fake = vi.hoisted(() => ({
  live: { status: 'loading' } as Live<(StarRating | null)[]>,
  setMyStars: vi.fn<(uid: string, f: string, r: string, stars: number) => Promise<void>>(async () => {}),
  clearMyStars: vi.fn<(uid: string, f: string, r: string) => Promise<void>>(async () => {}),
}));
vi.mock('./useStarRatings', () => ({ useStarRatings: () => fake.live }));
vi.mock('./api', () => ({ setMyStars: fake.setMyStars, clearMyStars: fake.clearMyStars }));

const { RecipeStars } = await import('./RecipeStars');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  fake.setMyStars.mockClear();
  fake.clearMyStars.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

function render(ratings: (StarRating | null)[] | 'loading') {
  fake.live = ratings === 'loading' ? { status: 'loading' } : { status: 'ready', data: ratings };
  act(() => {
    root ??= createRoot(host);
    root.render(<RecipeStars uid={ME} familyId={FAMILY} recipeId={RECIPE} />);
  });
}
const radios = () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const summary = () => host.querySelector('[data-testid="stars-summary"]')?.textContent ?? '';

describe('RecipeStars', () => {
  it('shows the family average and count, and my own rating checked', () => {
    render([
      { uid: 'uAlice8f2LmZ0aTq', stars: 5 },
      { uid: 'uBob9kX93pWv1RdS', stars: 4 },
      { uid: ME, stars: 4 },
      null, // a doc with bad stars counts for nothing
    ]);
    expect(summary()).toContain('★ 4.3 (3 דירוגים)');
    const group = host.querySelector('[role="radiogroup"]');
    expect(group?.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(group?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('הדירוג שלי');
    expect(radios().map((r) => r.getAttribute('aria-label'))).toEqual(['דירוג 1 מתוך 5', 'דירוג 2 מתוך 5', 'דירוג 3 מתוך 5', 'דירוג 4 מתוך 5', 'דירוג 5 מתוך 5']);
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true', 'false']);
    // Roving focus: only the checked star is in the tab order.
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0, -1]);
  });

  it('nobody rated yet: says so, and the first star takes the focus', () => {
    render([]);
    expect(summary()).toContain('עוד אין דירוגים');
    expect(radios().every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1, -1]);
  });

  it('one rating reads "דירוג אחד"', () => {
    render([{ uid: 'uBob9kX93pWv1RdS', stars: 3 }]);
    expect(summary()).toContain('★ 3 (דירוג אחד)');
  });

  it('tapping a star saves my rating', () => {
    render([{ uid: 'uBob9kX93pWv1RdS', stars: 3 }]);
    act(() => radios()[4]?.click());
    expect(fake.setMyStars).toHaveBeenCalledWith(ME, FAMILY, RECIPE, 5);
    expect(fake.clearMyStars).not.toHaveBeenCalled();
  });

  it('tapping my chosen star again removes my rating', () => {
    render([{ uid: ME, stars: 2 }]);
    act(() => radios()[1]?.click());
    expect(fake.clearMyStars).toHaveBeenCalledWith(ME, FAMILY, RECIPE);
    expect(fake.setMyStars).not.toHaveBeenCalled();
  });

  it('arrow keys move the rating the RTL way (left is more), Home and End go to the ends', () => {
    render([{ uid: ME, stars: 3 }]);
    const key = (k: string) => act(() => radios()[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
    key('ArrowLeft');
    expect(fake.setMyStars).toHaveBeenLastCalledWith(ME, FAMILY, RECIPE, 4);
    key('ArrowRight');
    expect(fake.setMyStars).toHaveBeenLastCalledWith(ME, FAMILY, RECIPE, 2);
    key('ArrowDown');
    expect(fake.setMyStars).toHaveBeenLastCalledWith(ME, FAMILY, RECIPE, 4);
    key('ArrowUp');
    expect(fake.setMyStars).toHaveBeenLastCalledWith(ME, FAMILY, RECIPE, 2);
    key('End');
    expect(fake.setMyStars).toHaveBeenLastCalledWith(ME, FAMILY, RECIPE, 5);
    key('Home');
    expect(fake.setMyStars).toHaveBeenLastCalledWith(ME, FAMILY, RECIPE, 1);
    expect(document.activeElement).toBe(radios()[0]);
  });

  it('a failed save shows a Hebrew error', async () => {
    fake.setMyStars.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    render([]);
    await act(async () => radios()[3]?.click());
    expect(host.querySelector('[role="alert"], [data-tone="error"]')?.textContent ?? host.textContent).toMatch(/[א-ת]/);
    expect(host.textContent).not.toContain('denied');
  });

  it('while loading, the stars wait and nothing is claimed about the average', () => {
    render('loading');
    expect(summary()).not.toContain('★');
    expect(radios().every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
  });
});
