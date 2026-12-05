import { describe, expect, it, vi } from 'vitest';
import type { OptionItem } from '../model/options';
import { profileBasis, setProfileField, type AiProfile } from '../model/profile';
import { ProfileRequestSchema } from '../model/profileSchema';
import { EMPTY_CONTENT, type Recipe } from '../model/recipe';
import { RecipeProfileSchema } from '../model/recipeSchema';
import { buildProfileRequest, requestProfile, runProfileRecompute } from './profileRecompute';

// Ratings of a saved recipe (POST /ai/profile), for the step that adds the UI: what leaves the device,
// what comes back, and what is saved (the fields a person set by hand always win).

const FAMILY = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const U_CUP = 'uKp0LmN8bVc2Qx7Z';
const UNITS: OptionItem[] = [{ id: U_CUP, label: 'כוס', normLabel: 'כוס', order: 1, systemKey: 'cup', archived: false }];

const makeRecipe = (o: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: 'rKbb8Lp2Qx7Zm4Nb1Vc0',
  title: 'קובה סלק של סבתא נעימה',
  story: 'סבתא נעימה הכינה את זה כל שבת. טלפון: 054-7654321',
  fromPerson: 'סבתא נעימה',
  servings: 6,
  prepMin: 90,
  cookMin: 40,
  ingredientGroups: [
    {
      id: 'gKbb0000000a',
      title: 'לבצק',
      items: [
        { id: 'iKbb0000000a', qty: 2, unitId: U_CUP, name: 'סולת', note: 'דקה' },
        { id: 'iKbb0000000b', qty: 300, unitId: null, name: 'בשר טחון', note: '' },
        { id: 'iKbb0000000c', qty: null, unitId: null, name: 'כוסברה', note: '', optional: true },
      ],
    },
  ],
  steps: [
    { id: 'sKbb0000000a', text: 'משרים את הסולת חצי שעה.', timerSec: 1800, imageId: null },
    { id: 'sKbb0000000b', text: 'ממלאים ומבשלים במרק 40 דקות.', timerSec: null, imageId: null },
  ],
  source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 3,
  schemaVersion: 2,
  createdAt: null,
  updatedAt: null,
  deletedAt: null,
  deletedBy: null,
  layout: null,
  parentRecipeId: null,
  versionLabel: '',
  createdAtRaw: null,
  ...o,
});

const AI: AiProfile = {
  difficulty: 3,
  kidsCanHelp: true,
  waitMin: 30,
  spice: 1,
  freezable: true,
  allergens: ['gluten'],
  equipment: [],
  clarity: { score: 4, fixes: ['לא צוין כמה מים.'] },
};

describe('buildProfileRequest: what leaves the device', () => {
  it('title, numbers, ingredient names with unit LABELS (optional rows too), step texts; never ids, notes, story or person', () => {
    const req = buildProfileRequest(FAMILY, makeRecipe(), UNITS);
    expect(req).toEqual({
      familyId: FAMILY,
      title: 'קובה סלק של סבתא נעימה',
      servings: 6,
      prepMin: 90,
      cookMin: 40,
      ingredients: [
        { name: 'סולת', qty: 2, unit: 'כוס' },
        { name: 'בשר טחון', qty: 300, unit: '' },
        { name: 'כוסברה', qty: null, unit: '' },
      ],
      steps: ['משרים את הסולת חצי שעה.', 'ממלאים ומבשלים במרק 40 דקות.'],
    });
    const wire = JSON.stringify(req);
    for (const never of [U_CUP, 'דקה', 'סבתא נעימה הכינה', '054-7654321', 'gKbb0000000a']) expect(wire).not.toContain(never);
    expect(ProfileRequestSchema.safeParse(req).success).toBe(true);
  });
  it('null when there is nothing to rate; empty and very long recipes stay within the request limits', () => {
    expect(buildProfileRequest(FAMILY, makeRecipe({ ingredientGroups: [], steps: [] }), UNITS)).toBeNull();
    const long = makeRecipe({
      title: 'ש'.repeat(500),
      steps: Array.from({ length: 70 }, (_, i) => ({ id: `sLong${String(i).padStart(7, '0')}`, text: 'מערבבים '.repeat(400), timerSec: null, imageId: null })),
    });
    expect(ProfileRequestSchema.safeParse(buildProfileRequest(FAMILY, long, UNITS)).success).toBe(true);
  });
});

describe('requestProfile: one call to the Worker, the answer checked again', () => {
  const deps = (body: unknown, status = 200) => ({
    workerUrl: 'http://127.0.0.1:8797',
    getToken: async () => 'tok-abc-1234567890',
    fetch: vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch,
  });
  it('returns the profile when it has the exact shape', async () => {
    const req = buildProfileRequest(FAMILY, makeRecipe(), UNITS);
    if (!req) throw new Error('no request');
    const d = deps({ profile: AI });
    await expect(requestProfile(d, req)).resolves.toEqual(AI);
    expect(vi.mocked(d.fetch).mock.calls[0]?.[0]).toBe('http://127.0.0.1:8797/ai/profile');
  });
  it('ATTACK: anything else is ai_bad_output (extra keys, forged manual, out-of-range values)', async () => {
    const req = buildProfileRequest(FAMILY, makeRecipe(), UNITS);
    if (!req) throw new Error('no request');
    for (const body of [{ profile: { ...AI, manual: ['spice'] } }, { profile: { ...AI, spice: 7 } }, { profile: null }, { ok: true }]) {
      await expect(requestProfile(deps(body), req)).rejects.toMatchObject({ code: 'ai_bad_output' });
    }
  });
});

describe('runProfileRecompute: ask, then save on the newest copy', () => {
  it('saves the AI values over everything but the hand-set fields, with the basis of what was asked', async () => {
    const recipe = makeRecipe({ profile: setProfileField(null, 'spice', 3) });
    const save = vi.fn(async () => {});
    const out = await runProfileRecompute({ call: async () => AI, latest: () => recipe, save }, FAMILY, recipe, UNITS);
    expect(out).toBe('saved');
    const saved = (save.mock.calls[0] as unknown as [Recipe, unknown])[1];
    expect(saved).toEqual({ ...AI, spice: 3, manual: ['spice'], basis: profileBasis(recipe) });
    expect(RecipeProfileSchema.safeParse(saved).success).toBe(true);
  });
  it("'changed' (nothing saved) when the ingredients or steps changed while the AI worked; 'nothing' with nothing to rate", async () => {
    const recipe = makeRecipe();
    const save = vi.fn(async () => {});
    const edited = makeRecipe({ steps: [{ id: 'sKbb0000000a', text: 'משרים את הסולת שעה.', timerSec: null, imageId: null }] });
    expect(await runProfileRecompute({ call: async () => AI, latest: () => edited, save }, FAMILY, recipe, UNITS)).toBe('changed');
    expect(await runProfileRecompute({ call: async () => AI, latest: () => ({ ...recipe, deletedAt: new Date() }), save }, FAMILY, recipe, UNITS)).toBe('changed');
    const call = vi.fn(async () => AI);
    expect(await runProfileRecompute({ call, latest: () => recipe, save }, FAMILY, makeRecipe({ ingredientGroups: [], steps: [] }), UNITS)).toBe('nothing');
    expect(call).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
