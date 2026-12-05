import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { dayNutritionNotes, formatDayNutritionText, summarizeDayNutrition } from './dayNutrition';
import { cellKey, type Cells } from './week';

const MEALS: OptionItem[] = [
  { id: 'm-breakfast', label: 'ארוחת בוקר', normLabel: 'ארוחת בוקר', order: 1, systemKey: 'breakfast', archived: false },
  { id: 'm-lunch', label: 'ארוחת צהריים', normLabel: 'ארוחת צהריים', order: 2, systemKey: 'lunch', archived: false },
  { id: 'm-dinner', label: 'ארוחת ערב', normLabel: 'ארוחת ערב', order: 3, systemKey: 'dinner', archived: false },
];

const UNITS: OptionItem[] = [
  { id: 'u-g', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false },
];

function makeRecipe(id: string, over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id,
    title: id,
    source: MANUAL_SOURCE,
    createdBy: 'u1',
    updatedBy: 'u1',
    version: 1,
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
  };
}

describe('summarizeDayNutrition', () => {
  it('returns null when the day has no planned recipes or none with nutrition data', () => {
    const rEmpty = makeRecipe('r-empty');
    const rDeleted = makeRecipe('r-del', {
      deletedAt: new Date('2026-11-01'),
      servings: 2,
      nutrition: { calories: 500, proteinG: 20, carbsG: 40, fatG: 15, source: 'ai' },
    });
    const byId = new Map<string, Recipe>([
      ['r-empty', rEmpty],
      ['r-del', rDeleted],
    ]);

    expect(summarizeDayNutrition('sun', {}, MEALS, byId, UNITS)).toBeNull();
    const cells: Cells = {
      [cellKey('sun', 'm-breakfast')]: ['r-empty', 'r-del', 'r-missing'],
    };
    expect(summarizeDayNutrition('sun', cells, MEALS, byId, UNITS)).toBeNull();
  });

  it('sums per-serving nutrition across all meals of the day and ignores recipes without data', () => {
    const r1 = makeRecipe('r1', {
      servings: 4,
      nutrition: { calories: 1200, proteinG: 80, carbsG: 100, fatG: 40, source: 'ai' },
    });
    const r2 = makeRecipe('r2', {
      servings: 2,
      nutrition: { calories: 600, proteinG: 40.4, carbsG: 50.3, fatG: 20.1, source: 'manual' },
    });
    const rNoData = makeRecipe('r-nodata', { title: 'תה צמחים' });
    const byId = new Map<string, Recipe>([
      ['r1', r1],
      ['r2', r2],
      ['r-nodata', rNoData],
    ]);

    const cells: Cells = {
      [cellKey('mon', 'm-breakfast')]: ['r1', 'r-nodata'],
      [cellKey('mon', 'm-dinner')]: ['r2'],
      [cellKey('tue', 'm-lunch')]: ['r1'],
    };

    const summary = summarizeDayNutrition('mon', cells, MEALS, byId, UNITS);
    expect(summary).toEqual({
      calories: 600, // 1200/4 + 600/2 = 300 + 300
      proteinG: 40.2, // 20 + 20.2
      carbsG: 50.2, // 25 + 25.15 -> 25.2 -> 50.2
      fatG: 20.1, // 10 + 10.05 -> 10.1 -> 20.1
      recipeCount: 2,
    });
  });

  it('falls back to local ingredient estimation when r.nutrition is absent', () => {
    const rLocal = makeRecipe('r-local', {
      servings: 2,
      ingredientGroups: [
        {
          id: 'g1',
          title: '',
          items: [{ id: 'i1', qty: 200, unitId: 'u-g', name: 'עוף', note: '' }],
        },
      ],
    });
    const byId = new Map<string, Recipe>([['r-local', rLocal]]);
    const cells: Cells = {
      [cellKey('wed', 'm-lunch')]: ['r-local'],
    };

    // 200g chicken = 330 cal, 62g protein, 0g carbs, 7.2g fat; per serving (/2) = 165 cal, 31g protein, 3.6g fat
    const summary = summarizeDayNutrition('wed', cells, MEALS, byId, UNITS);
    expect(summary).toEqual({
      calories: 165,
      proteinG: 31,
      carbsG: 0,
      fatG: 3.6,
      recipeCount: 1,
    });
  });
});

describe('formatDayNutritionText', () => {
  it('formats calories with he-IL locale and rounded macros', () => {
    expect(
      formatDayNutritionText({
        calories: 1420,
        proteinG: 115.4,
        carbsG: 129.6,
        fatG: 48.2,
        recipeCount: 3,
      }),
    ).toBe('1,420 קק"ל · 115 ג׳ חלבון · 130 ג׳ פחמימות · 48 ג׳ שומן');
  });
});

describe('summarizeDayNutrition honesty (N2)', () => {
  const ai = { calories: 1200, proteinG: 80, carbsG: 100, fatG: 40, source: 'ai' as const };
  const oneDay = (ids: string[]): Cells => ({ [cellKey('mon', 'm-lunch')]: ids });

  it('leaves out a recipe with no servings (its whole dish is not a serving) and says how many', () => {
    const withServings = makeRecipe('rS1', { servings: 4, nutrition: ai });
    const without = makeRecipe('rS2', { servings: null, nutrition: ai });
    const byId = new Map<string, Recipe>([
      ['rS1', withServings],
      ['rS2', without],
    ]);
    expect(summarizeDayNutrition('mon', oneDay(['rS1', 'rS2']), MEALS, byId, UNITS)).toMatchObject({
      calories: 300,
      recipeCount: 1,
      skippedNoServings: 1,
    });
    expect(summarizeDayNutrition('mon', oneDay(['rS2']), MEALS, byId, UNITS)).toBeNull();
  });

  it('reports partial ingredient coverage of local estimates, and nothing when everything was recognised', () => {
    const items = (...names: string[]) => [{ id: 'gDn1Aa2Bb3Cc', title: '', items: names.map((name, i) => ({ id: `iDn${i}Aa2Bb3Cc`, qty: 100, unitId: 'u-g', name, note: '' })) }];
    const partial = makeRecipe('rP1', { servings: 2, ingredientGroups: items('עוף', 'סומאק טחון', 'דגנים') });
    const full = makeRecipe('rP2', { servings: 2, ingredientGroups: items('עוף', 'אורז') });
    const byId = new Map<string, Recipe>([
      ['rP1', partial],
      ['rP2', full],
    ]);
    expect(summarizeDayNutrition('mon', oneDay(['rP1']), MEALS, byId, UNITS)?.partial).toEqual({ matched: 1, total: 3 });
    expect(summarizeDayNutrition('mon', oneDay(['rP2']), MEALS, byId, UNITS)).not.toHaveProperty('partial');
    expect(summarizeDayNutrition('mon', oneDay(['rP1', 'rP2']), MEALS, byId, UNITS)?.partial).toEqual({ matched: 3, total: 5 });
  });
});

describe('dayNutritionNotes (N2)', () => {
  const s = { calories: 600, proteinG: 40, carbsG: 50, fatG: 20, recipeCount: 2 };
  it('is empty for a complete summary', () => {
    expect(dayNutritionNotes(s)).toEqual([]);
  });
  it('mentions recipes left out for missing servings (singular and plural) and partial ingredient coverage', () => {
    expect(dayNutritionNotes({ ...s, skippedNoServings: 1 })).toEqual(['לא כולל מתכון אחד ללא מספר מנות']);
    expect(dayNutritionNotes({ ...s, skippedNoServings: 3 })).toEqual(['לא כולל 3 מתכונים ללא מספר מנות']);
    expect(dayNutritionNotes({ ...s, partial: { matched: 3, total: 5 } })).toEqual(['מבוסס על 3 מתוך 5 מרכיבים']);
  });
});
