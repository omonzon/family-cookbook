import { estimateLocalNutritionWithCoverage, nutritionPerServing } from '../calc/nutrition';
import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { cellKey, mealsForDay, type Cells, type Day } from './week';

export interface DayNutritionSummary {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  recipeCount: number;
  /** Planned recipes left out because their number of servings is unknown (absent when none). */
  skippedNoServings?: number;
  /** Local estimates only: ingredients recognised out of all ingredients, when some were not recognised (absent when all were). */
  partial?: { matched: number; total: number };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Summarizes the total per-serving nutrition across all live recipes planned for `day`.
 * Counts one serving per planned recipe occurrence; a recipe without a number of servings is left out (its whole
 * dish is not a serving) and counted in `skippedNoServings`. Returns null if no recipe has usable nutrition data.
 */
export function summarizeDayNutrition(
  day: Day,
  cells: Cells,
  meals: readonly OptionItem[],
  recipesById: ReadonlyMap<string, Recipe>,
  units: readonly OptionItem[],
): DayNutritionSummary | null {
  let calories = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;
  let recipeCount = 0;
  let skippedNoServings = 0;
  let matched = 0;
  let total = 0;

  for (const row of mealsForDay(day, meals, cells)) {
    const ids = cells[cellKey(day, row.mealId)] ?? [];
    for (const id of ids) {
      const r = recipesById.get(id);
      if (!r || r.deletedAt) continue;
      const local = !r.nutrition || r.nutrition.source === 'local' ? estimateLocalNutritionWithCoverage(r.ingredientGroups, units) : null;
      const base = r.nutrition ?? local?.nutrition ?? null;
      if (!base) continue;
      const perServing = nutritionPerServing(base, r.servings);
      if (!perServing) {
        skippedNoServings += 1;
        continue;
      }
      calories += perServing.calories;
      proteinG += perServing.proteinG;
      carbsG += perServing.carbsG;
      fatG += perServing.fatG;
      recipeCount += 1;
      if (local) {
        matched += local.matched;
        total += local.total;
      }
    }
  }

  if (recipeCount === 0) return null;
  return {
    calories: Math.round(calories),
    proteinG: round1(proteinG),
    carbsG: round1(carbsG),
    fatG: round1(fatG),
    recipeCount,
    ...(skippedNoServings > 0 ? { skippedNoServings } : {}),
    ...(matched < total ? { partial: { matched, total } } : {}),
  };
}

/** Formats a daily nutrition summary as a single Hebrew display line. */
export function formatDayNutritionText(s: DayNutritionSummary): string {
  return `${s.calories.toLocaleString('he-IL')} קק"ל · ${Math.round(s.proteinG)} ג׳ חלבון · ${Math.round(s.carbsG)} ג׳ פחמימות · ${Math.round(s.fatG)} ג׳ שומן`;
}

/** What the day's figure does not cover, as short Hebrew notes (empty when nothing is missing). */
export function dayNutritionNotes(s: DayNutritionSummary): string[] {
  const notes: string[] = [];
  if (s.skippedNoServings) {
    notes.push(s.skippedNoServings === 1 ? 'לא כולל מתכון אחד ללא מספר מנות' : `לא כולל ${s.skippedNoServings} מתכונים ללא מספר מנות`);
  }
  if (s.partial) notes.push(`מבוסס על ${s.partial.matched} מתוך ${s.partial.total} מרכיבים`);
  return notes;
}
