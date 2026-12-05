import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { formatWeeklyPlanForWhatsApp, openPlanWhatsAppShare } from './sharePlan';
import { DAY_NAMES, cellKey, dayLabel, weekDays, weekLabel, type Cells } from './week';

const MEALS: OptionItem[] = [
  { id: 'm-breakfast', label: 'ארוחת בוקר', normLabel: 'ארוחת בוקר', order: 1, systemKey: 'breakfast', archived: false },
  { id: 'm-lunch', label: 'ארוחת צהריים', normLabel: 'ארוחת צהריים', order: 2, systemKey: 'lunch', archived: false },
  { id: 'm-dinner', label: 'ארוחת ערב', normLabel: 'ארוחת ערב', order: 3, systemKey: 'dinner', archived: false },
];

function makeRecipe(id: string, title: string, deletedAt: Date | null = null): Recipe {
  return {
    ...EMPTY_CONTENT,
    id,
    title,
    source: MANUAL_SOURCE,
    createdBy: 'u1',
    updatedBy: 'u1',
    version: 1,
    schemaVersion: 2,
    createdAt: null,
    updatedAt: null,
    deletedAt,
    deletedBy: deletedAt ? 'u1' : null,
    layout: null,
    parentRecipeId: null,
    versionLabel: '',
    createdAtRaw: null,
  };
}

describe('formatWeeklyPlanForWhatsApp', () => {
  const weekId = '2026-W46';

  it('returns the empty-week message when no live recipes are planned', () => {
    const recipesById = new Map<string, Recipe>([
      ['r-deleted', makeRecipe('r-deleted', 'מרק ישן', new Date('2026-11-01'))],
      ['r-blank', makeRecipe('r-blank', '   ')],
    ]);

    expect(formatWeeklyPlanForWhatsApp(weekId, {}, MEALS, recipesById)).toBe(
      `📅 *תפריט שבועי — ${weekLabel(weekId)}*\n\nעדיין לא שובצו מתכונים לשבוע זה.`,
    );

    const onlyDeletedCells: Cells = {
      [cellKey('sun', 'm-lunch')]: ['r-deleted', 'r-missing', 'r-blank'],
    };
    expect(formatWeeklyPlanForWhatsApp(weekId, onlyDeletedCells, MEALS, recipesById)).toBe(
      `📅 *תפריט שבועי — ${weekLabel(weekId)}*\n\nעדיין לא שובצו מתכונים לשבוע זה.`,
    );
  });

  it('formats multi-day and multi-meal plans while ignoring deleted or missing recipes', () => {
    const recipesById = new Map<string, Recipe>([
      ['r1', makeRecipe('r1', 'שקשוקה')],
      ['r2', makeRecipe('r2', 'סלט ירקות')],
      ['r3', makeRecipe('r3', 'קציצות ברוטב')],
      ['r4', makeRecipe('r4', 'חמין שבת')],
      ['r-del', makeRecipe('r-del', 'מתכון שנמחק', new Date('2026-11-05'))],
    ]);
    const cells: Cells = {
      [cellKey('sun', 'm-breakfast')]: ['r1', 'r2'],
      [cellKey('sun', 'm-dinner')]: ['r-del', 'r3'],
      [cellKey('mon', 'm-lunch')]: ['r-del'],
      [cellKey('fri', 'm-dinner')]: ['r3'],
      [cellKey('sat', 'm-lunch')]: ['r4'],
    };
    const days = weekDays(weekId);

    const text = formatWeeklyPlanForWhatsApp(weekId, cells, MEALS, recipesById);

    expect(text).toBe(
      [
        `📅 *תפריט שבועי — ${weekLabel(weekId)}*`,
        '',
        `*יום ${DAY_NAMES.sun} (${dayLabel(days[0] ?? new Date())}):*`,
        '• ארוחת בוקר: שקשוקה, סלט ירקות',
        '• ארוחת ערב: קציצות ברוטב',
        '',
        `*יום ${DAY_NAMES.fri} (${dayLabel(days[5] ?? new Date())}):*`,
        '• ארוחת ליל שבת: קציצות ברוטב',
        '',
        `*יום ${DAY_NAMES.sat} (${dayLabel(days[6] ?? new Date())}):*`,
        '• סעודת צהרי שבת: חמין שבת',
      ].join('\n'),
    );
  });

  it('appends daily nutrition summary per day when planned recipes have nutrition data', () => {
    const r1 = { ...makeRecipe('r1', 'חזה עוף'), servings: 2, nutrition: { calories: 800, proteinG: 100, carbsG: 10, fatG: 20, source: 'ai' as const } };
    const r2 = { ...makeRecipe('r2', 'אורז'), servings: 4, nutrition: { calories: 800, proteinG: 16, carbsG: 160, fatG: 4, source: 'ai' as const } };
    const recipesById = new Map<string, Recipe>([
      ['r1', r1],
      ['r2', r2],
    ]);
    const cells: Cells = {
      [cellKey('sun', 'm-lunch')]: ['r1', 'r2'],
    };
    const days = weekDays(weekId);

    const text = formatWeeklyPlanForWhatsApp(weekId, cells, MEALS, recipesById);

    expect(text).toBe(
      [
        `📅 *תפריט שבועי — ${weekLabel(weekId)}*`,
        '',
        `*יום ${DAY_NAMES.sun} (${dayLabel(days[0] ?? new Date())}):*`,
        '• ארוחת צהריים: חזה עוף, אורז',
        '  ⚡ סה״כ ליום (למנה): 600 קק"ל · 54 ג׳ חלבון · 45 ג׳ פחמימות · 11 ג׳ שומן',
        '',
        'הערכה בלבד, אינה ייעוץ תזונתי',
      ].join('\n'),
    );
  });

  it('puts the disclaimer once at the end, only when some day shows nutrition (N2)', () => {
    const plain = new Map<string, Recipe>([['r1', makeRecipe('r1', 'שקשוקה')]]);
    const text = formatWeeklyPlanForWhatsApp(weekId, { [cellKey('sun', 'm-lunch')]: ['r1'] }, MEALS, plain);
    expect(text).not.toContain('הערכה בלבד');

    const withNut = { ...makeRecipe('r2', 'מרק'), servings: 2, nutrition: { calories: 400, proteinG: 20, carbsG: 40, fatG: 10, source: 'ai' as const } };
    const withNut2 = { ...makeRecipe('r3', 'קוגל'), servings: 2, nutrition: { calories: 400, proteinG: 20, carbsG: 40, fatG: 10, source: 'ai' as const } };
    const both = formatWeeklyPlanForWhatsApp(
      weekId,
      { [cellKey('sun', 'm-lunch')]: ['r2'], [cellKey('mon', 'm-lunch')]: ['r3'] },
      MEALS,
      new Map<string, Recipe>([
        ['r2', withNut],
        ['r3', withNut2],
      ]),
    );
    expect(both.split('הערכה בלבד, אינה ייעוץ תזונתי')).toHaveLength(2);
    expect(both.endsWith('הערכה בלבד, אינה ייעוץ תזונתי')).toBe(true);
  });

  it('says when a recipe was left out for missing servings, or only some ingredients were recognised', () => {
    const noServings = { ...makeRecipe('r4', 'לביבות'), servings: null, nutrition: { calories: 400, proteinG: 20, carbsG: 40, fatG: 10, source: 'ai' as const } };
    const withServings = { ...makeRecipe('r5', 'מרק'), servings: 2, nutrition: { calories: 400, proteinG: 20, carbsG: 40, fatG: 10, source: 'ai' as const } };
    const text = formatWeeklyPlanForWhatsApp(
      weekId,
      { [cellKey('sun', 'm-lunch')]: ['r4', 'r5'] },
      MEALS,
      new Map<string, Recipe>([
        ['r4', noServings],
        ['r5', withServings],
      ]),
    );
    expect(text).toContain('  ℹ️ לא כולל מתכון אחד ללא מספר מנות');
  });
});

describe('formatWeeklyPlanForWhatsApp: formatting characters and length', () => {
  const weekId = '2026-W46';
  const url = 'https://my-family-cooks.web.app/#/planner/2026-W46';

  it('neutralises * _ ~ and backtick in recipe titles and meal labels', () => {
    const meals: OptionItem[] = [{ id: 'm-lunch', label: '*צהריים* _קלים_', normLabel: 'x', order: 1, systemKey: null, archived: false }];
    const recipesById = new Map<string, Recipe>([['r1', makeRecipe('r1', '*שקשוקה* ~חריפה~ `חמה`')]]);
    const text = formatWeeklyPlanForWhatsApp(weekId, { [cellKey('sun', 'm-lunch')]: ['r1'] }, meals, recipesById);
    // Own markers only: the header and the day heading, two asterisks each.
    expect(text.match(/\*/g)).toHaveLength(4);
    expect(text).not.toMatch(/[_~`]/);
    expect(text).toContain('שקשוקה');
  });

  function bigWeek(withNutrition: boolean) {
    const recipesById = new Map<string, Recipe>();
    const cells: Cells = {};
    for (const day of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const) {
      const ids: string[] = [];
      for (let i = 0; i < 4; i++) {
        const id = `r-${day}-${i}`;
        const base = makeRecipe(id, `מתכון ארוך מאוד ומפורט מספר ${i + 1} של יום ${day} עם הרבה מאוד מילים`);
        recipesById.set(id, withNutrition ? { ...base, servings: 2, nutrition: { calories: 400, proteinG: 20, carbsG: 40, fatG: 10, source: 'ai' as const } } : base);
        ids.push(id);
      }
      cells[cellKey(day, 'm-lunch')] = ids;
      cells[cellKey(day, 'm-dinner')] = ids;
    }
    return { recipesById, cells };
  }

  it('a very full week is cut at a line boundary with the continue line and the link', () => {
    const { recipesById, cells } = bigWeek(false);
    const text = formatWeeklyPlanForWhatsApp(weekId, cells, MEALS, recipesById, [], url);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.endsWith(`…ההמשך באתר:\n${url}`)).toBe(true);
    expect(text).toContain(`📅 *תפריט שבועי — ${weekLabel(weekId)}*`);
    const kept = text.slice(0, text.indexOf('\n\n…ההמשך')).split('\n');
    expect(kept.at(-1)).toMatch(/^• /); // ends on a whole meal line
  });

  it('when cut, the nutrition disclaimer stays with any nutrition figure that is still shown', () => {
    const { recipesById, cells } = bigWeek(true);
    const text = formatWeeklyPlanForWhatsApp(weekId, cells, MEALS, recipesById, [], url);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text).toContain('⚡');
    expect(text).toContain('\n\nהערכה בלבד, אינה ייעוץ תזונתי\n\n…ההמשך באתר:\n' + url);
  });

  it('a normal week is unchanged by the link argument', () => {
    const recipesById = new Map<string, Recipe>([['r1', makeRecipe('r1', 'שקשוקה')]]);
    const cells: Cells = { [cellKey('sun', 'm-lunch')]: ['r1'] };
    expect(formatWeeklyPlanForWhatsApp(weekId, cells, MEALS, recipesById, [], url)).toBe(formatWeeklyPlanForWhatsApp(weekId, cells, MEALS, recipesById));
  });
});

describe('openPlanWhatsAppShare', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens wa.me share URL with encoded plan text in a new tab', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const message = '📅 *תפריט שבועי*\n• ארוחת ערב: שקשוקה';

    openPlanWhatsAppShare(message);

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(
      `https://wa.me/?text=${encodeURIComponent(message)}`,
      '_blank',
      'noopener,noreferrer',
    );
  });
});
