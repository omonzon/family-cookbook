import { describe, expect, it } from 'vitest';
import {
  ALLERGENS,
  ALLERGEN_LABELS,
  CLARITY_LABELS,
  DIFFICULTY_LABELS,
  DIFFICULTY_LEVELS,
  EMPTY_PROFILE,
  EQUIPMENT,
  EQUIPMENT_LABELS,
  LIGHT_KEY_LABELS,
  LIGHT_LABELS,
  PROFILE_FIELDS,
  PROFILE_FIELD_LABELS,
  PROFILE_LIMITS,
  SPICE_LABELS,
  SPICE_LEVELS,
  clearManualField,
  combineAiProfiles,
  isProfileStale,
  mergeAiProfile,
  profileBasis,
  readProfile,
  setProfileField,
  type RecipeProfile,
} from './profile';
import { EMPTY_CONTENT, parseRecipe, contentOf, type RecipeContent } from './recipe';

// Recipe profile ("דירוגים"): AI estimates stored on the recipe, overridable by hand.
// Fixtures: generated-looking ids and Hebrew text, as the app stores them.

const shakshuka: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'שקשוקה חריפה של דודה מזל',
  servings: 4,
  ingredientGroups: [
    {
      id: 'gT7mQ2xLp9Ka',
      title: '',
      items: [
        { id: 'iW3eR5tY7uI9', qty: 6, unitId: null, name: 'ביצים', note: '' },
        { id: 'iA1sD3fG5hJ7', qty: 800, unitId: 'uG7hJ5kL3mN1', name: 'עגבניות מרוסקות', note: 'מקופסה' },
        { id: 'iZ2xC4vB6nM8', qty: 1, unitId: 'uKp0LmN8bVc2', name: 'חריסה', note: '', optional: true },
      ],
    },
  ],
  steps: [
    { id: 'sQ1wE2rT3yU4', text: 'מחממים שמן בסיר רחב ומטגנים בצל.', timerSec: null, imageId: null },
    { id: 'sA5sD6fG7hJ8', text: 'שוברים את הביצים לתוך הרוטב ומכסים 8 דקות.', timerSec: 480, imageId: null },
  ],
};

const aiProfile: RecipeProfile = {
  difficulty: 1,
  kidsCanHelp: false,
  waitMin: 0,
  spice: 2,
  freezable: false,
  allergens: ['eggs'],
  equipment: [],
  clarity: { score: 4, fixes: ['לא צוין כמה שמן לחמם.'] },
  manual: [],
  basis: null,
};

describe('enums and Hebrew labels (one module for the UI step)', () => {
  it('every enum value has a non-empty Hebrew label', () => {
    for (const a of ALLERGENS) expect(ALLERGEN_LABELS[a]).toMatch(/[֐-׿]/);
    for (const e of EQUIPMENT) expect(EQUIPMENT_LABELS[e]).toMatch(/[֐-׿]/);
    for (const d of DIFFICULTY_LEVELS) {
      expect(DIFFICULTY_LABELS[d].label).toMatch(/[֐-׿]/);
      expect(DIFFICULTY_LABELS[d].hint).toMatch(/[֐-׿]/);
    }
    for (const s of SPICE_LEVELS) expect(SPICE_LABELS[s]).toMatch(/[֐-׿]/);
    for (const c of [1, 2, 3, 4, 5] as const) expect(CLARITY_LABELS[c]).toMatch(/[֐-׿]/);
    for (const f of PROFILE_FIELDS) expect(PROFILE_FIELD_LABELS[f]).toMatch(/[֐-׿]/);
    for (const l of ['green', 'amber', 'red'] as const) expect(LIGHT_LABELS[l]).toMatch(/[֐-׿]/);
    for (const k of ['fat', 'satFat', 'sugar', 'salt'] as const) expect(LIGHT_KEY_LABELS[k]).toMatch(/[֐-׿]/);
  });
  it('the fixed lists are the app-defined sets the rules allow', () => {
    expect(ALLERGENS).toEqual(['gluten', 'eggs', 'dairy', 'peanuts', 'treeNuts', 'sesame', 'soy', 'fish', 'shellfish', 'celery', 'mustard']);
    expect(EQUIPMENT.length).toBeLessThanOrEqual(15);
    expect(new Set(EQUIPMENT).size).toBe(EQUIPMENT.length);
    expect(PROFILE_FIELDS).toEqual(['difficulty', 'kidsCanHelp', 'waitMin', 'spice', 'freezable', 'allergens', 'equipment', 'clarity']);
  });
});

describe('profileBasis / isProfileStale', () => {
  it('is a short lowercase hash, the same for the same ingredients, steps and servings', () => {
    const b = profileBasis(shakshuka);
    expect(b).toMatch(/^[a-z0-9]{6,32}$/);
    const renamed: RecipeContent = { ...shakshuka, title: 'שם אחר לגמרי', story: 'סיפור חדש', dietIds: ['dVg4nTq8ZpLx'] };
    expect(profileBasis(renamed)).toBe(b);
  });
  it('changes when an ingredient, a quantity, a step or the servings change', () => {
    const b = profileBasis(shakshuka);
    const g = shakshuka.ingredientGroups[0];
    if (!g) throw new Error('fixture');
    const items = g.items.map((i, n) => (n === 0 ? { ...i, qty: 8 } : i));
    expect(profileBasis({ ...shakshuka, ingredientGroups: [{ ...g, items }] })).not.toBe(b);
    const renamed = g.items.map((i, n) => (n === 1 ? { ...i, name: 'רסק עגבניות' } : i));
    expect(profileBasis({ ...shakshuka, ingredientGroups: [{ ...g, items: renamed }] })).not.toBe(b);
    expect(profileBasis({ ...shakshuka, steps: shakshuka.steps.slice(0, 1) })).not.toBe(b);
    expect(profileBasis({ ...shakshuka, servings: 6 })).not.toBe(b);
  });
  it('works for an empty recipe and a very long one', () => {
    expect(profileBasis(EMPTY_CONTENT)).toMatch(/^[a-z0-9]{6,32}$/);
    const long = { ...shakshuka, steps: Array.from({ length: 60 }, (_, i) => ({ id: `sLong${String(i).padStart(7, '0')}`, text: 'ממשיכים לערבב בעדינות '.repeat(80), timerSec: null, imageId: null })) };
    expect(profileBasis(long)).toMatch(/^[a-z0-9]{6,32}$/);
  });
  it('stale only when the profile was computed for other ingredients or steps', () => {
    expect(isProfileStale(shakshuka)).toBe(false);
    const fresh = { ...shakshuka, profile: { ...aiProfile, basis: profileBasis(shakshuka) } };
    expect(isProfileStale(fresh)).toBe(false);
    expect(isProfileStale({ ...fresh, servings: 2 })).toBe(true);
    // No basis (set by hand, never computed): nothing to compare, so not stale.
    expect(isProfileStale({ ...shakshuka, profile: { ...aiProfile, basis: null } })).toBe(false);
    expect(isProfileStale({ ...shakshuka, profile: null })).toBe(false);
  });
});

describe('readProfile (lenient reader for stored maps)', () => {
  it('reads a stored profile back unchanged', () => {
    const stored = { ...aiProfile, manual: ['spice'], basis: 'k3x9q2m7a1' };
    expect(readProfile(stored)).toEqual(stored);
  });
  it('drops unknown enum values and keys, clamps nothing silently into range', () => {
    const p = readProfile({
      difficulty: 4,
      kidsCanHelp: 'כן',
      waitMin: 20_000,
      spice: -1,
      freezable: true,
      allergens: ['eggs', 'lupin', 'eggs', 7],
      equipment: ['oven', 'thermomix'],
      clarity: { score: 9, fixes: ['x'] },
      manual: ['spice', 'title', 'spice'],
      basis: 'NOT A HASH!',
      extra: 'נתון זר',
    });
    expect(p).toEqual({
      difficulty: null,
      kidsCanHelp: null,
      waitMin: null,
      spice: null,
      freezable: true,
      allergens: ['eggs'],
      equipment: ['oven'],
      clarity: null,
      manual: ['spice'],
      basis: null,
    });
  });
  it('cuts the clarity fixes to 5 notes of 120 characters', () => {
    const p = readProfile({ ...aiProfile, clarity: { score: 2, fixes: Array.from({ length: 8 }, () => 'ח'.repeat(300)) } });
    expect(p?.clarity?.fixes).toHaveLength(PROFILE_LIMITS.fixes);
    expect(p?.clarity?.fixes[0]).toHaveLength(PROFILE_LIMITS.fixText);
  });
  it('is null for anything that is not a map', () => {
    for (const v of [null, undefined, 'קל', 3, [aiProfile]]) expect(readProfile(v)).toBeNull();
  });
  it('parseRecipe and contentOf carry the profile; an old doc without one has none', () => {
    const doc = { ...shakshuka, profile: { ...aiProfile, basis: 'ab12cd34' } } as unknown as Record<string, unknown>;
    const r = parseRecipe('rShk8Lp2Qx7Zm4Nb1Vc0', doc);
    expect(r.profile).toEqual({ ...aiProfile, basis: 'ab12cd34' });
    expect(contentOf(r).profile).toEqual({ ...aiProfile, basis: 'ab12cd34' });
    const old = parseRecipe('rOld8Lp2Qx7Zm4Nb1Vc0', shakshuka as unknown as Record<string, unknown>);
    expect('profile' in old).toBe(false);
    expect('profile' in contentOf(old)).toBe(false);
  });
});

describe('setProfileField / mergeAiProfile (a person’s values always win)', () => {
  it('setting a field by hand records it in manual (once)', () => {
    const p1 = setProfileField(aiProfile, 'spice', 0);
    expect(p1.spice).toBe(0);
    expect(p1.manual).toEqual(['spice']);
    const p2 = setProfileField(p1, 'spice', 1);
    expect(p2.manual).toEqual(['spice']);
    expect(aiProfile.manual).toEqual([]);
  });
  it('works on a recipe with no profile yet (starts empty, never computed)', () => {
    const p = setProfileField(null, 'allergens', ['sesame']);
    expect(p).toEqual({ ...EMPTY_PROFILE, allergens: ['sesame'], manual: ['allergens'] });
  });
  it('an AI recompute keeps every hand-set field and takes the rest, with the new basis', () => {
    const mine = setProfileField(setProfileField(aiProfile, 'spice', 0), 'freezable', true);
    const next = mergeAiProfile(mine, { ...aiProfile, spice: 3, freezable: false, difficulty: 2, allergens: ['eggs', 'dairy'] }, 'new0basis1');
    expect(next).toMatchObject({ spice: 0, freezable: true, difficulty: 2, allergens: ['eggs', 'dairy'], manual: ['spice', 'freezable'], basis: 'new0basis1' });
  });
  it('a first AI estimate has no hand-set fields', () => {
    const { manual: _m, basis: _b, ...ai } = aiProfile;
    void _m;
    void _b;
    expect(mergeAiProfile(undefined, ai, 'zz99')).toEqual({ ...aiProfile, basis: 'zz99' });
  });
});

describe('clearManualField ("חזרה לערך של ה-AI")', () => {
  const hand = setProfileField(setProfileField(aiProfile, 'spice', 0), 'allergens', ['sesame']);

  it('removes only that field from manual and keeps every value as it is', () => {
    const next = clearManualField(hand, 'spice');
    expect(next?.manual).toEqual(['allergens']);
    expect(next?.spice).toBe(0);
    expect(next?.allergens).toEqual(['sesame']);
    expect(next?.basis).toBe(hand.basis);
    // Pure: the input is untouched.
    expect(hand.manual).toEqual(['spice', 'allergens']);
  });
  it('a field that was not set by hand changes nothing (the same object comes back)', () => {
    expect(clearManualField(hand, 'difficulty')).toBe(hand);
    expect(clearManualField(aiProfile, 'spice')).toBe(aiProfile);
  });
  it('no profile stays no profile', () => {
    expect(clearManualField(null, 'spice')).toBeNull();
    expect(clearManualField(undefined, 'spice')).toBeNull();
  });
  it('after the reset the next AI estimate takes the field, and the other hand-set field still wins', () => {
    const { manual: _m, basis: _b, ...ai } = aiProfile;
    void _m;
    void _b;
    const reset = clearManualField(hand, 'spice');
    const next = mergeAiProfile(reset, { ...ai, spice: 3, allergens: ['eggs', 'dairy'] }, 'new0basis2');
    expect(next).toMatchObject({ spice: 3, allergens: ['sesame'], manual: ['allergens'], basis: 'new0basis2' });
  });
  it('clearing every hand-set field leaves an empty manual list (stored as such)', () => {
    const none = clearManualField(clearManualField(hand, 'spice'), 'allergens');
    expect(none?.manual).toEqual([]);
  });
});

describe('combineAiProfiles (two halves of one recipe, a cookbook page apart)', () => {
  const { manual: _m, basis: _b, ...first } = aiProfile;
  void _m;
  void _b;
  it('is conservative: the harder, the spicier, every allergen and tool, waiting added up', () => {
    const second = { ...first, difficulty: 2 as const, spice: 1 as const, waitMin: 120, allergens: ['gluten' as const, 'eggs' as const], equipment: ['oven' as const], clarity: { score: 2 as const, fixes: ['לא צוין זמן אפייה.'] } };
    expect(combineAiProfiles(first, second)).toEqual({
      difficulty: 2,
      kidsCanHelp: false,
      waitMin: 120,
      spice: 2,
      freezable: false,
      allergens: ['gluten', 'eggs'],
      equipment: ['oven'],
      clarity: { score: 2, fixes: ['לא צוין כמה שמן לחמם.', 'לא צוין זמן אפייה.'] },
    });
  });
  it('a yes needs both halves to say yes; a no from either wins', () => {
    const a = { ...first, kidsCanHelp: true, freezable: true };
    expect(combineAiProfiles(a, { ...a, kidsCanHelp: null, freezable: true })).toMatchObject({ kidsCanHelp: null, freezable: true });
    expect(combineAiProfiles(a, { ...a, kidsCanHelp: false, freezable: null })).toMatchObject({ kidsCanHelp: false, freezable: null });
  });
  it('one half without a profile: the other one as it is; neither: null', () => {
    expect(combineAiProfiles(first, null)).toEqual(first);
    expect(combineAiProfiles(undefined, first)).toEqual(first);
    expect(combineAiProfiles(null, undefined)).toBeNull();
  });
  it('waiting stays within a week, notes within five', () => {
    const long = { ...first, waitMin: 9000, clarity: { score: 3 as const, fixes: ['א', 'ב', 'ג', 'ד'] } };
    const c = combineAiProfiles(long, { ...long, clarity: { score: 4 as const, fixes: ['ה', 'ו', 'ג'] } });
    expect(c?.waitMin).toBe(PROFILE_LIMITS.waitMin);
    expect(c?.clarity).toEqual({ score: 3, fixes: ['א', 'ב', 'ג', 'ד', 'ה'] });
  });
});
