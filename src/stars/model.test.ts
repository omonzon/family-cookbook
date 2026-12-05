import { describe, expect, it } from 'vitest';
import { averageText, countLabel, readStarRating, starLabel, summarizeStars } from './model';

// Family star ratings: pure readers and the summary shown on a recipe ("★ 4.3 (5 דירוגים)").
const ME = 'uCarol7hNc4Ye2Ub';
const BOB = 'uBob9kX93pWv1RdS';
const ALICE = 'uAlice8f2LmZ0aTq';

describe('readStarRating', () => {
  it('keeps a stored whole number from 1 to 5, with the uid from the doc id', () => {
    expect(readStarRating(ME, { uid: ME, stars: 4, updatedAt: null })).toEqual({ uid: ME, stars: 4 });
  });
  it('drops anything the rules would refuse (a stale or hand-edited doc counts for nothing)', () => {
    for (const stars of [0, 6, 2.5, '5', null, undefined, Number.NaN]) expect(readStarRating(ME, { uid: ME, stars })).toBeNull();
  });
});

describe('summarizeStars', () => {
  it('nobody has rated yet', () => {
    expect(summarizeStars([], ME)).toEqual({ count: 0, average: null, mine: null });
  });
  it('averages everyone, rounded to one decimal, and picks out my own', () => {
    const s = summarizeStars(
      [
        { uid: ALICE, stars: 5 },
        { uid: BOB, stars: 4 },
        { uid: ME, stars: 4 },
      ],
      ME,
    );
    expect(s).toEqual({ count: 3, average: 4.3, mine: 4 });
  });
  it('my rating is null when only others rated', () => {
    expect(summarizeStars([{ uid: BOB, stars: 2 }], ME)).toEqual({ count: 1, average: 2, mine: null });
  });
});

describe('Hebrew labels', () => {
  it('names each star for screen readers', () => {
    expect(starLabel(4)).toBe('דירוג 4 מתוך 5');
    expect(starLabel(1)).toBe('דירוג 1 מתוך 5');
  });
  it('counts ratings with the right Hebrew form', () => {
    expect(countLabel(1)).toBe('דירוג אחד');
    expect(countLabel(5)).toBe('5 דירוגים');
  });
  it('shows the average with one decimal, and a whole one without', () => {
    expect(averageText(4.3)).toBe('4.3');
    expect(averageText(4)).toBe('4');
  });
});
