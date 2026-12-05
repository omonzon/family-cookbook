import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, type RecipeContent, type RecipeNutrition } from '../model/recipe';
import type { RecipeProfile } from '../model/profile';
import { profileBasis } from '../model/profile';
import { freshProfileBasis, hasRatingsToFollow, keepStoredProfile, ratingsVersionsAdded, sameProfile, splitRatings } from './ratings';

// A create never carries the ratings profile or the nutrition extras (the rules' budget); they follow at
// once as a ratings-only write. splitRatings decides what goes where. Fixtures: Hebrew, generated ids.

const base: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'מג׳דרה של סבתא פורטונה',
  servings: 6,
  ingredientGroups: [{ id: 'gMjd8Lp2Qx7Z', title: '', items: [{ id: 'iMjd8Lp2Qx7Z', qty: 1, unitId: 'uKp0LmN8bVc2', name: 'עדשים חומות', note: '' }] }],
  steps: [{ id: 'sMjd8Lp2Qx7Z', text: 'מבשלים את העדשים עם האורז.', timerSec: null, imageId: null }],
};
const nutrition8: RecipeNutrition = { calories: 1800, proteinG: 70, carbsG: 300, fatG: 30, fiberG: 40, ingredientsFingerprint: 'עדשים חומות:uKp0LmN8bVc2:1', source: 'ai' };
const extras = { sugarG: 12.5, satFatG: 4.1, sodiumMg: 2400, weightG: 2100 };
const profile: RecipeProfile = {
  difficulty: 1,
  kidsCanHelp: true,
  waitMin: 0,
  spice: 0,
  freezable: true,
  allergens: [],
  equipment: [],
  clarity: { score: 4, fixes: [] },
  manual: [],
  basis: 'a1b2c3d4',
};

describe('splitRatings', () => {
  it('content with neither goes as it is, and nothing follows', () => {
    expect(splitRatings(base)).toEqual({ base, ratings: null });
    expect(splitRatings({ ...base, nutrition: nutrition8 })).toEqual({ base: { ...base, nutrition: nutrition8 }, ratings: null });
    expect(splitRatings({ ...base, profile: null }).ratings).toBeNull();
  });
  it('the profile follows; the create has none', () => {
    const { base: b, ratings } = splitRatings({ ...base, nutrition: nutrition8, profile });
    expect('profile' in b).toBe(false);
    expect(b.nutrition).toEqual(nutrition8);
    expect(ratings).toEqual({ profile });
  });
  it('nutrition with extras: the create keeps the eight older keys, the whole map follows', () => {
    const { base: b, ratings } = splitRatings({ ...base, nutrition: { ...nutrition8, ...extras }, profile });
    expect(b.nutrition).toEqual(nutrition8);
    expect(ratings).toEqual({ profile, nutrition: { ...nutrition8, ...extras } });
  });
  it('extras that are all null or absent do not count', () => {
    const { base: b, ratings } = splitRatings({ ...base, nutrition: { ...nutrition8, sugarG: null, weightG: undefined } });
    expect(ratings).toBeNull();
    expect(b.nutrition).toEqual(nutrition8);
  });
  it('hasRatingsToFollow says whether a follow-up write is needed', () => {
    expect(hasRatingsToFollow(base)).toBe(false);
    expect(hasRatingsToFollow({ ...base, profile })).toBe(true);
    expect(hasRatingsToFollow({ ...base, nutrition: { ...nutrition8, sodiumMg: 900 } })).toBe(true);
  });
});

describe('freshProfileBasis (an import is saved as the AI rated it)', () => {
  const drafted: RecipeContent = { ...base, profile: { ...profile, basis: profileBasis(base) } };

  it('after the review edited a step, the saved profile is for the saved text (not stale)', () => {
    const edited: RecipeContent = { ...drafted, steps: [{ id: 'sMjd8Lp2Qx7Z', text: 'מבשלים את העדשים עם האורז 40 דקות.', timerSec: null, imageId: null }] };
    const saved = freshProfileBasis(edited);
    expect(saved.profile?.basis).toBe(profileBasis(edited));
    expect(saved.profile?.basis).not.toBe(drafted.profile?.basis);
    // Everything else about the profile is untouched, including what a person set by hand.
    expect(saved.profile).toEqual({ ...profile, basis: profileBasis(edited) });
  });

  it('leaves content without a profile, and a profile the AI never estimated (basis null), as they are', () => {
    expect(freshProfileBasis(base)).toBe(base);
    const byHand: RecipeContent = { ...base, profile: { ...profile, basis: null, manual: ['difficulty'] } };
    expect(freshProfileBasis(byHand)).toBe(byHand);
  });

  it('an unchanged text returns the same object', () => {
    expect(freshProfileBasis(drafted)).toBe(drafted);
  });
});

describe('keepStoredProfile (an edit of a saved recipe never writes a changed profile in the full save)', () => {
  it('an unchanged profile rides along as stored and nothing follows', () => {
    const wanted: RecipeContent = { ...base, title: 'מג׳דרה משופרת', profile: { ...profile, allergens: [...profile.allergens] } };
    const r = keepStoredProfile(profile, wanted);
    expect(r.changed).toBeNull();
    expect(r.content.profile).toBe(profile);
    expect(r.content.title).toBe('מג׳דרה משופרת');
    expect(ratingsVersionsAdded(profile, wanted)).toBe(1);
  });

  it('a hand-set field is split off for the ratings-only write; the full save keeps the stored profile', () => {
    const edited: RecipeProfile = { ...profile, difficulty: 3, manual: ['difficulty'] };
    const r = keepStoredProfile(profile, { ...base, profile: edited });
    expect(r.changed).toEqual(edited);
    expect(r.content.profile).toBe(profile);
    expect(ratingsVersionsAdded(profile, { ...base, profile: edited })).toBe(2);
  });

  it('a recipe with no stored profile gets one: the full save has none, the new one follows', () => {
    const r = keepStoredProfile(null, { ...base, profile });
    expect('profile' in r.content).toBe(false);
    expect(r.changed).toEqual(profile);
  });

  it('no profile wanted and none stored: nothing to do', () => {
    const r = keepStoredProfile(undefined, base);
    expect(r.changed).toBeNull();
    expect('profile' in r.content).toBe(false);
  });

  it('sameProfile ignores key order and compares lists and clarity notes', () => {
    expect(sameProfile({ ...profile }, { ...profile })).toBe(true);
    expect(sameProfile(profile, { ...profile, allergens: ['eggs'] })).toBe(false);
    expect(sameProfile(profile, { ...profile, clarity: { score: 4, fixes: ['א'] } })).toBe(false);
    expect(sameProfile(profile, { ...profile, clarity: null })).toBe(false);
    expect(sameProfile(null, undefined)).toBe(true);
    expect(sameProfile(profile, null)).toBe(false);
  });
});
