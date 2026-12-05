import { describe, expect, it } from 'vitest';
import { EMPTY_PROFILE, profileBasis, type RecipeProfile } from '../model/profile';
import { EMPTY_CONTENT, type RecipeContent } from '../model/recipe';
import { PROFILE_ORIGIN_TEXT, profileBadges, profileIsStale, profileOrigin } from './ratingsView';

const content = (over: Partial<RecipeContent> = {}): RecipeContent => ({
  ...EMPTY_CONTENT,
  title: 'קוגל תפוחי אדמה של סבתא רחל',
  servings: 8,
  prepMin: 20,
  cookMin: 60,
  ingredientGroups: [{ id: 'gK3m9Qx2Lp7Z', title: '', items: [{ id: 'iK3m9Qx2Lp7Z', qty: 6, unitId: null, name: 'תפוחי אדמה', note: '' }] }],
  steps: [{ id: 'sK3m9Qx2Lp7Z', text: 'מוציאים לתבנית ואופים שעה.', timerSec: null, imageId: null }],
  ...over,
});
const profile = (over: Partial<RecipeProfile> = {}): RecipeProfile => ({ ...EMPTY_PROFILE, basis: 'k3x9q2m7a1', ...over });

describe('profileBadges', () => {
  it('is null without a profile, and null when the profile holds nothing to show', () => {
    expect(profileBadges(content())).toBeNull();
    expect(profileBadges(content({ profile: profile() }))).toBeNull();
    expect(profileBadges(content({ profile: profile({ spice: 0, waitMin: 0, kidsCanHelp: false, freezable: false }) }))).toBeNull();
  });

  it('shows what is known: difficulty with its hint, total time apart from waiting, kids, spice, freezer', () => {
    const b = profileBadges(
      content({ profile: profile({ difficulty: 1, waitMin: 90, kidsCanHelp: true, spice: 2, freezable: true, allergens: ['eggs', 'gluten'], equipment: ['oven', 'foodProcessor'] }) }),
    );
    expect(b?.difficulty).toEqual({ level: 1, label: 'קל', hint: 'מתאים לילדים בליווי מבוגר' });
    expect(b?.totalMin).toBe(80);
    expect(b?.waitMin).toBe(90);
    expect(b?.kidsCanHelp).toBe(true);
    expect(b?.spice).toEqual({ level: 2, label: 'חריף' });
    expect(b?.freezable).toBe(true);
    // The app's fixed order, not the order the AI listed them in.
    expect(b?.allergens).toEqual(['גלוטן', 'ביצים']);
    expect(b?.equipment).toEqual(['תנור', 'מעבד מזון']);
  });

  it('hides unknown and negative values: null difficulty, spice 0, waiting 0, a no for kids or the freezer', () => {
    const b = profileBadges(content({ profile: profile({ difficulty: null, spice: 0, waitMin: 0, kidsCanHelp: false, freezable: null, allergens: ['dairy'] }) }));
    expect(b?.difficulty).toBeNull();
    expect(b?.spice).toBeNull();
    expect(b?.waitMin).toBeNull();
    expect(b?.kidsCanHelp).toBe(false);
    expect(b?.freezable).toBe(false);
    expect(b?.allergens).toEqual(['חלב']);
  });

  it('total time is prep + cook, scaled like the times beside it, and null when neither is known', () => {
    const p = profile({ difficulty: 2 });
    expect(profileBadges(content({ prepMin: 15, cookMin: null, profile: p }))?.totalMin).toBe(15);
    expect(profileBadges(content({ prepMin: null, cookMin: 45, profile: p }))?.totalMin).toBe(45);
    expect(profileBadges(content({ prepMin: null, cookMin: null, profile: p }))?.totalMin).toBeNull();
    // Doubling the servings: prep ×2, cook ×1.5 (src/calc scaleMinutes).
    expect(profileBadges(content({ prepMin: 20, cookMin: 60, profile: p }), 2)?.totalMin).toBe(40 + 90);
  });

  it('a very long list of allergens and tools keeps one label each', () => {
    const b = profileBadges(
      content({
        profile: profile({
          allergens: ['gluten', 'eggs', 'dairy', 'peanuts', 'treeNuts', 'sesame', 'soy', 'fish', 'shellfish', 'celery', 'mustard'],
          equipment: ['oven', 'mixer', 'standMixer', 'foodProcessor', 'blender', 'immersionBlender', 'pressureCooker', 'slowCooker', 'grill', 'airFryer', 'deepFryer', 'thermometer', 'springform'],
        }),
      }),
    );
    expect(b?.allergens).toHaveLength(11);
    expect(new Set(b?.equipment).size).toBe(13);
  });
});

describe('profileOrigin and staleness', () => {
  it('says whether the AI, a person or both set the values', () => {
    expect(profileOrigin(profile())).toBe('ai');
    expect(profileOrigin(profile({ manual: ['difficulty'] }))).toBe('mixed');
    expect(profileOrigin(profile({ basis: null, manual: ['difficulty'] }))).toBe('manual');
    expect(PROFILE_ORIGIN_TEXT.ai).toBe('חושב ע״י AI');
  });

  it('is stale when the ingredients, steps or servings changed after the AI estimate', () => {
    const base = content();
    const rated = { ...base, profile: profile({ basis: profileBasis(base) }) };
    expect(profileIsStale(rated)).toBe(false);
    expect(profileIsStale({ ...rated, servings: 12 })).toBe(true);
    expect(profileIsStale({ ...rated, steps: [] })).toBe(true);
    // Never estimated by the AI (basis null): never stale.
    expect(profileIsStale({ ...rated, profile: profile({ basis: null }), servings: 12 })).toBe(false);
  });
});
