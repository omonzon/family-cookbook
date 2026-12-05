import { NUTRITION_DISCLAIMER } from '../calc/nutrition';
import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { shareText } from '../share/shareText';
import { SHARE_MAX_CHARS, capShareText, plainForWhatsApp } from '../share/whatsappText';
import { dayNutritionNotes, formatDayNutritionText, summarizeDayNutrition } from './dayNutrition';
import { DAYS, DAY_NAMES, cellKey, dayLabel, mealsForDay, weekDays, weekLabel, type Cells } from './week';

/**
 * The week's plan as a WhatsApp message. `url` (the week's page) is where a message that had to
 * be cut tells the reader to find the rest.
 */
export function formatWeeklyPlanForWhatsApp(
  weekId: string,
  cells: Cells,
  meals: readonly OptionItem[],
  recipesById: ReadonlyMap<string, Recipe>,
  units: readonly OptionItem[] = [],
  url?: string,
): string {
  const days = weekDays(weekId);
  const header = `📅 *תפריט שבועי — ${weekLabel(weekId)}*`;
  const lines: string[] = [header];
  let hasAny = false;
  let hasNutrition = false;

  for (const [i, day] of DAYS.entries()) {
    const dayMeals: string[] = [];

    for (const row of mealsForDay(day, meals, cells)) {
      const ids = cells[cellKey(day, row.mealId)] ?? [];
      const titles: string[] = [];
      for (const id of ids) {
        const r = recipesById.get(id);
        if (r && !r.deletedAt) {
          const title = plainForWhatsApp(r.title.trim());
          if (title) titles.push(title);
        }
      }
      if (titles.length > 0) {
        dayMeals.push(`• ${plainForWhatsApp(row.label)}: ${titles.join(', ')}`);
      }
    }

    if (dayMeals.length > 0) {
      hasAny = true;
      const dayNut = summarizeDayNutrition(day, cells, meals, recipesById, units);
      const notes = dayNut ? dayNutritionNotes(dayNut) : [];
      if (dayNut) hasNutrition = true;
      lines.push(
        '',
        `*יום ${DAY_NAMES[day]} (${dayLabel(days[i] ?? new Date())}):*`,
        ...dayMeals,
        ...(dayNut ? [`  ⚡ סה״כ ליום (למנה): ${formatDayNutritionText(dayNut)}`] : []),
        ...(notes.length > 0 ? [`  ℹ️ ${notes.join(' · ')}`] : []),
      );
    }
  }

  if (!hasAny) {
    return `${header}\n\nעדיין לא שובצו מתכונים לשבוע זה.`;
  }

  const body = lines.join('\n');
  const full = hasNutrition ? `${body}\n\n${NUTRITION_DISCLAIMER}` : body;
  if (full.length <= SHARE_MAX_CHARS) return full;
  // Too long: cut by whole lines. The disclaimer stays whenever a nutrition figure is still shown.
  return capShareText(body, {
    url,
    forceCut: true,
    tail: hasNutrition ? NUTRITION_DISCLAIMER : undefined,
    tailWhen: (kept) => kept.includes('⚡'),
  });
}

/** Shares the plan message: the native share sheet when there is one, else WhatsApp with the text filled in. */
export function openPlanWhatsAppShare(text: string): void {
  void shareText(text);
}
