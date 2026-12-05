import { describe, expect, it } from 'vitest';
import {
  EMPTY_CONTENT,
  LIMITS,
  buildSearchText,
  imageIdsOf,
  inFamilyFolder,
  newId,
  parseRecipe,
  tidyContent,
  trashDaysLeft,
  type RecipeContent,
} from './recipe';
import { RecipeContentSchema, RecipeValidationError, prepareContent } from './recipeSchema';

const yeastCake: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה',
  fromPerson: 'סבתא רוחמה',
  story: 'בכל יום שישי בבוקר',
  servings: 12,
  prepMin: 40,
  cookMin: 35,
  kashrut: 'dairy',
  ingredientGroups: [
    {
      id: 'g_Ab3dEf9hJk',
      title: 'לבצק',
      items: [
        { id: 'i_Q2wE4rT6yU', qty: 1.5, unitId: 'u_Kp0LmN8bVc', name: 'קֶמַח', note: '' },
        { id: 'i_Z9xC7vB5nM', qty: null, unitId: null, name: 'Butter', note: 'רכה' },
      ],
    },
  ],
  steps: [{ id: 's_Lk8Jh6Gf4D', text: 'מערבבים הכל ולשים 10 דקות', timerSec: 600, imageId: null }],
  courseIds: ['o_Vb3Nm1Qw9E'],
};

describe('RecipeContentSchema', () => {
  it('accepts a realistic recipe', () => {
    expect(RecipeContentSchema.safeParse(yeastCake).success).toBe(true);
  });
  it('enforces title 1–200 characters', () => {
    expect(RecipeContentSchema.safeParse({ ...yeastCake, title: '   ' }).success).toBe(false);
    expect(RecipeContentSchema.safeParse({ ...yeastCake, title: 'א'.repeat(200) }).success).toBe(true);
    expect(RecipeContentSchema.safeParse({ ...yeastCake, title: 'א'.repeat(201) }).success).toBe(false);
  });
  it('enforces ≤100 ingredients across groups and ≤60 steps', () => {
    const items = (n: number) => Array.from({ length: n }, () => ({ id: newId(), qty: 1, unitId: null, name: 'מלח', note: '' }));
    const g = (n: number) => ({ id: newId(), title: '', items: items(n) });
    expect(RecipeContentSchema.safeParse({ ...yeastCake, ingredientGroups: [g(50), g(50)] }).success).toBe(true);
    expect(RecipeContentSchema.safeParse({ ...yeastCake, ingredientGroups: [g(50), g(51)] }).success).toBe(false);
    const steps = (n: number) => Array.from({ length: n }, () => ({ id: newId(), text: 'ערבבו', timerSec: null, imageId: null }));
    expect(RecipeContentSchema.safeParse({ ...yeastCake, steps: steps(60) }).success).toBe(true);
    expect(RecipeContentSchema.safeParse({ ...yeastCake, steps: steps(61) }).success).toBe(false);
  });
  it('rejects bad ids, negative quantities and unknown kashrut', () => {
    expect(RecipeContentSchema.safeParse({ ...yeastCake, courseIds: ['../x'] }).success).toBe(false);
    const [g] = yeastCake.ingredientGroups;
    const bad = { ...yeastCake, ingredientGroups: [{ ...g, items: [{ ...g?.items[0], qty: -1 }] }] };
    expect(RecipeContentSchema.safeParse(bad).success).toBe(false);
    expect(RecipeContentSchema.safeParse({ ...yeastCake, kashrut: 'halal' }).success).toBe(false);
  });
});

describe('tidyContent', () => {
  it('drops blank rows, blank steps and empty untitled groups', () => {
    const messy: RecipeContent = {
      ...yeastCake,
      title: '  מרק  ',
      ingredientGroups: [
        { id: 'g1', title: '', items: [{ id: 'i1', qty: null, unitId: null, name: '  ', note: '' }] },
        { id: 'g2', title: 'למילוי', items: [] },
      ],
      steps: [{ id: 's1', text: '   ', timerSec: null, imageId: null }],
    };
    const t = tidyContent(messy);
    expect(t.title).toBe('מרק');
    expect(t.ingredientGroups.map((g) => g.id)).toEqual(['g2']);
    expect(t.steps).toEqual([]);
  });
});

describe('buildSearchText', () => {
  it('normalises niqqud and finals and includes ingredients', () => {
    const s = buildSearchText(yeastCake);
    expect(s).toContain('עוגת שמרימ');
    expect(s).toContain('קמח');
    expect(s).toContain('butter');
  });
  it('is capped', () => {
    expect(buildSearchText({ ...yeastCake, story: 'א '.repeat(40_000) }).length).toBeLessThanOrEqual(LIMITS.searchText);
  });
});

describe('parseRecipe', () => {
  it('reads a Phase 1 title-only stub with defaults', () => {
    const r = parseRecipe('rA1', { title: 'מרק', createdBy: 'u1', schemaVersion: 1 });
    expect(r.title).toBe('מרק');
    expect(r.ingredientGroups).toEqual([]);
    expect(r.version).toBe(0);
    expect(r.deletedAt).toBeNull();
    expect(r.source.kind).toBe('manual');
  });
  it('survives malformed fields instead of crashing the list', () => {
    const r = parseRecipe('r2', { title: 42, steps: 'oops', kashrut: 'x', deletedAt: { toDate: () => new Date(0) } });
    expect(r.title).toBe('');
    expect(r.steps).toEqual([]);
    expect(r.kashrut).toBeNull();
    expect(r.deletedAt?.getTime()).toBe(0);
  });
});

describe('trash', () => {
  it('counts down 30 days', () => {
    const del = new Date(2026, 10, 1, 12);
    expect(trashDaysLeft(del, new Date(2026, 10, 1, 13))).toBe(30);
    expect(trashDaysLeft(del, new Date(2026, 11, 2, 12))).toBe(0);
  });
});

describe('newId', () => {
  it('makes distinct url-safe ids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9]{12}$/);
  });
});

describe('image fields (Phase 3)', () => {
  const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
  const mine = (n: string) => `families/${FAM}/${n}`;
  it('accepts public_ids in the family folder and lists them all', () => {
    const r = {
      ...yeastCake,
      coverImageId: mine('cover_x9Kq2LmZ'),
      originalScanIds: [mine('scan_1')],
      steps: [{ id: 's1aaaaaaaaaa', text: 'ללוש', timerSec: null, imageId: mine('2026/step-1') }],
    };
    expect(prepareContent(r, FAM).coverImageId).toBe(mine('cover_x9Kq2LmZ'));
    expect(imageIdsOf(r)).toEqual([mine('cover_x9Kq2LmZ'), mine('scan_1'), mine('2026/step-1')]);
  });
  it('rejects URLs, traversal, other families and too many scans', () => {
    expect(() => prepareContent({ ...yeastCake, coverImageId: 'https://res.cloudinary.com/x/image/upload/a.jpg' }, FAM)).toThrow(RecipeValidationError);
    expect(() => prepareContent({ ...yeastCake, coverImageId: `families/${FAM}/../x` }, FAM)).toThrow(RecipeValidationError);
    expect(() => prepareContent({ ...yeastCake, coverImageId: 'families/fB4hN8cY2eUb6Ls0Qj5D/cover' }, FAM)).toThrow(RecipeValidationError);
    const scans = Array.from({ length: 21 }, (_, i) => mine(`scan_${i}`));
    expect(() => prepareContent({ ...yeastCake, originalScanIds: scans }, FAM)).toThrow(RecipeValidationError);
  });
  it('inFamilyFolder is exact about the folder', () => {
    expect(inFamilyFolder(mine('a'), FAM)).toBe(true);
    expect(inFamilyFolder(`families/${FAM}x/a`, FAM)).toBe(false);
    expect(inFamilyFolder(`families/${FAM}/`, FAM)).toBe(false);
  });
  it('reads old documents without image fields', () => {
    const r = parseRecipe('rOld', { title: 'מרק', steps: [{ id: 's1', text: 'x' }] });
    expect(r.coverImageId).toBeNull();
    expect(r.originalScanIds).toEqual([]);
    expect(r.steps[0]?.imageId).toBeNull();
  });
});

describe('stale nutrition flag (N1)', () => {
  const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
  const nut = { calories: 1450, proteinG: 31, carbsG: 330, fatG: 4.2, fiberG: 9, ingredientsFingerprint: 'קמח:uG:300', source: 'ai' as const };
  it('is read back from a stored document, and is absent on old documents', () => {
    expect(parseRecipe('rN1', { title: 'עוגה', nutrition: { ...nut, stale: true } }).nutrition?.stale).toBe(true);
    expect(parseRecipe('rN2', { title: 'עוגה', nutrition: nut }).nutrition).not.toHaveProperty('stale');
    expect(parseRecipe('rN3', { title: 'עוגה', nutrition: { ...nut, stale: 'yes' } }).nutrition).not.toHaveProperty('stale');
  });
  it('survives the save schema (same limits as the rules) and a non-boolean is rejected', () => {
    const saved = prepareContent({ ...yeastCake, nutrition: { ...nut, stale: true } }, FAM);
    expect(saved.nutrition?.stale).toBe(true);
    expect(() => prepareContent({ ...yeastCake, nutrition: { ...nut, stale: 'כן' as unknown as boolean } }, FAM)).toThrow(RecipeValidationError);
  });
  it('a fully populated nutrition map stays within the 8 keys the rules allow', () => {
    expect(Object.keys(prepareContent({ ...yeastCake, nutrition: { ...nut, stale: true } }, FAM).nutrition ?? {})).toHaveLength(8);
  });
});
