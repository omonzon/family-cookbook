import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { NutritionCard } from './NutritionCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

const OPTIONS: OptionLists = {
  course: [],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  meal: [],
  aisle: [],
  unit: [
    { id: 'uG', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false },
  ],
};

function makeRecipe(over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id: 'rTest1',
    title: 'מנת בדיקה',
    servings: 4,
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

function renderCard(recipe: Recipe, currentServings: number | null): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(createElement(NutritionCard, { recipe, options: OPTIONS, currentServings }));
  });
  return host;
}

describe('NutritionCard', () => {
  it('returns null when recipe has no nutrition and no recognizable local ingredients', () => {
    const container = renderCard(makeRecipe({ ingredientGroups: [] }), 4);
    expect(container.querySelector('[data-testid="recipe-nutrition-card"]')).toBeNull();
  });

  it('renders per-serving and total macros including fiber when servings > 1', () => {
    const recipe = makeRecipe({
      servings: 4,
      nutrition: {
        calories: 1000,
        proteinG: 80,
        carbsG: 100,
        fatG: 30,
        fiberG: 12,
        source: 'ai',
      },
    });
    const container = renderCard(recipe, 4);
    const card = container.querySelector('[data-testid="recipe-nutrition-card"]');
    expect(card).not.toBeNull();
    expect(card?.getAttribute('aria-label')).toBe('ערכים תזונתיים');

    const perServing = container.querySelector('[data-testid="nutrition-per-serving"]');
    expect(perServing?.textContent).toContain('למנה אחת');
    expect(perServing?.textContent).toContain('250 קק"ל');
    expect(perServing?.textContent).toContain('20 ג׳');
    expect(perServing?.textContent).toContain('25 ג׳');
    expect(perServing?.textContent).toContain('7.5 ג׳');
    expect(perServing?.textContent).toContain('3 ג׳');

    const total = container.querySelector('[data-testid="nutrition-total"]');
    expect(total?.textContent).toContain('לכל המאכל (4 מנות)');
    expect(total?.textContent).toContain('1000 קק"ל');
    expect(total?.textContent).toContain('80 ג׳');
    expect(total?.textContent).toContain('12 ג׳');
  });

  it('linearly scales total nutrition when currentServings changes while keeping per-serving steady', () => {
    const recipe = makeRecipe({
      servings: 4,
      nutrition: {
        calories: 1000,
        proteinG: 80,
        carbsG: 100,
        fatG: 30,
        fiberG: 12,
        source: 'ai',
      },
    });
    const container = renderCard(recipe, 6);
    const total = container.querySelector('[data-testid="nutrition-total"]');
    expect(total?.textContent).toContain('לכל המאכל (6 מנות)');
    expect(total?.textContent).toContain('1500 קק"ל');
    expect(total?.textContent).toContain('120 ג׳');
    expect(total?.textContent).toContain('150 ג׳');
    expect(total?.textContent).toContain('45 ג׳');
    expect(total?.textContent).toContain('18 ג׳');

    const perServing = container.querySelector('[data-testid="nutrition-per-serving"]');
    expect(perServing?.textContent).toContain('250 קק"ל');
    expect(perServing?.textContent).toContain('20 ג׳');
  });

  it('shows only total block labeled סה"כ when activeServings is 1, and omits zero/absent fiber', () => {
    const recipe = makeRecipe({
      servings: null,
      nutrition: {
        calories: 400,
        proteinG: 30,
        carbsG: 40,
        fatG: 10,
        fiberG: 0,
        source: 'local',
      },
    });
    const container = renderCard(recipe, null);
    expect(container.querySelector('[data-testid="nutrition-per-serving"]')).toBeNull();
    const total = container.querySelector('[data-testid="nutrition-total"]');
    expect(total?.textContent).toContain('לכל המאכל (סה"כ)');
    expect(total?.textContent).toContain('400 קק"ל');
    expect(total?.textContent).not.toContain('סיבים');
  });

  it('falls back to estimateLocalNutrition when recipe.nutrition is absent', () => {
    const recipe = makeRecipe({
      servings: 2,
      ingredientGroups: [
        {
          id: 'g1',
          title: '',
          items: [{ id: 'i1', qty: 200, unitId: 'uG', name: 'קמח לבן', note: '' }],
        },
      ],
    });
    const container = renderCard(recipe, 2);
    const total = container.querySelector('[data-testid="nutrition-total"]');
    // 200g flour = 728 kcal, 20g protein
    expect(total?.textContent).toContain('728 קק"ל');
    expect(total?.textContent).toContain('20 ג׳');
  });

  it('says "דורש חישוב מחדש" for stale values and keeps showing them (N1)', () => {
    const recipe = makeRecipe({
      servings: 4,
      nutrition: { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai', stale: true },
    });
    const container = renderCard(recipe, 4);
    expect(container.querySelector('[data-testid="nutrition-stale"]')?.textContent).toContain('דורש חישוב מחדש');
    expect(container.querySelector('[data-testid="nutrition-total"]')?.textContent).toContain('1000 קק"ל');
  });

  it('shows no stale note for fresh values', () => {
    const recipe = makeRecipe({ nutrition: { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai' } });
    expect(renderCard(recipe, 4).querySelector('[data-testid="nutrition-stale"]')).toBeNull();
  });
});

describe('NutritionCard honesty about what it knows (N2)', () => {
  const groupsOf = (...names: string[]) => [
    {
      id: 'gNc1Aa2Bb3Cc',
      title: '',
      items: names.map((name, i) => ({ id: `iNc${i}Aa2Bb3Cc`, qty: 100, unitId: 'uG', name, note: '' })),
    },
  ];

  it('says "מבוסס על 2 מתוך 4 מרכיבים" when a local estimate recognised only some ingredients', () => {
    const recipe = makeRecipe({ servings: 4, ingredientGroups: groupsOf('קמח לבן', 'סוכר', 'סומאק טחון', 'דגנים') });
    const note = renderCard(recipe, 4).querySelector('[data-testid="nutrition-coverage"]');
    expect(note?.textContent).toBe('מבוסס על 2 מתוך 4 מרכיבים');
  });

  it('says nothing about coverage when every ingredient was recognised, or when the values are from AI', () => {
    const all = makeRecipe({ servings: 4, ingredientGroups: groupsOf('קמח לבן', 'סוכר') });
    expect(renderCard(all, 4).querySelector('[data-testid="nutrition-coverage"]')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    const ai = makeRecipe({
      servings: 4,
      ingredientGroups: groupsOf('קמח לבן', 'סומאק טחון'),
      nutrition: { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai' },
    });
    expect(renderCard(ai, 4).querySelector('[data-testid="nutrition-coverage"]')).toBeNull();
  });

  it('hides the per-serving figure and does not rescale when the recipe has no servings', () => {
    const recipe = makeRecipe({
      servings: null,
      nutrition: { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai' },
    });
    const container = renderCard(recipe, 4);
    expect(container.querySelector('[data-testid="nutrition-per-serving"]')).toBeNull();
    const total = container.querySelector('[data-testid="nutrition-total"]');
    expect(total?.textContent).toContain('לכל המאכל (סה"כ)');
    expect(total?.textContent).toContain('1000 קק"ל');
    expect(container.querySelector('[data-testid="nutrition-no-servings"]')?.textContent).toContain('לא צוין מספר מנות');
  });

  it('carries the disclaimer "הערכה בלבד, אינה ייעוץ תזונתי"', () => {
    const recipe = makeRecipe({ nutrition: { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai' } });
    expect(renderCard(recipe, 4).querySelector('[data-testid="nutrition-disclaimer"]')?.textContent).toBe('הערכה בלבד, אינה ייעוץ תזונתי');
  });
});
