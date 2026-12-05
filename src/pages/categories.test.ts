import { describe, expect, it } from 'vitest';
import { labelKey } from '../model/normalize';
import { ORDER_STEP, checkLabel, type OptionItem } from '../model/options';
import {
  applyOrder,
  describeProblem,
  dragAnnouncements,
  nextOrder,
  planMove,
  removalAction,
  usageCounts,
  usageText,
  type UsageRecipe,
} from './categoriesLogic';

const item = (id: string, label: string, order: number, extra: Partial<OptionItem> = {}): OptionItem => ({
  id,
  label,
  normLabel: labelKey(label),
  order,
  systemKey: null,
  archived: false,
  ...extra,
});

const recipe = (over: Partial<UsageRecipe> = {}): UsageRecipe => ({
  deletedAt: null,
  courseIds: [],
  mainIngredientIds: [],
  cuisineIds: [],
  dietIds: [],
  occasionIds: [],
  ingredientGroups: [],
  ...over,
});

const SOUP = 'oS0uP4mN8bV2cX6zL1kJ';
const CAKE = 'q7WeR2tY9uI3oP5aS8dF';
const SALAD = 'zX1cV4bN7mL0kJ3hG6fD';
const CUP = 'u1N2i3T4c5U6p7a8B9c0';
const TBSP = 'u9N8i7T6c5U4p3a2B1c0';

describe('usageCounts', () => {
  it('counts recipes per id for a tag list and ignores trashed recipes', () => {
    const recipes = [
      recipe({ courseIds: [SOUP, SALAD] }),
      recipe({ courseIds: [SOUP] }),
      recipe({ courseIds: [SOUP, CAKE], deletedAt: new Date('2026-01-02T10:00:00Z') }),
    ];
    const counts = usageCounts(recipes, 'course');
    expect(counts.get(SOUP)).toBe(2);
    expect(counts.get(SALAD)).toBe(1);
    expect(counts.get(CAKE)).toBeUndefined();
  });

  it('does not mix up ids that sit in another list field', () => {
    const recipes = [recipe({ courseIds: [SOUP], mainIngredientIds: [CAKE] })];
    expect(usageCounts(recipes, 'mainIngredient').get(SOUP)).toBeUndefined();
    expect(usageCounts(recipes, 'mainIngredient').get(CAKE)).toBe(1);
    expect(usageCounts(recipes, 'cuisine').size).toBe(0);
  });

  it('counts each recipe once even when the id repeats in the same array', () => {
    const recipes = [recipe({ dietIds: [SOUP, SOUP] })];
    expect(usageCounts(recipes, 'diet').get(SOUP)).toBe(1);
  });

  it('counts units used only inside ingredient groups, once per recipe', () => {
    const ing = (id: string, unitId: string | null) => ({ id, unitId });
    const recipes = [
      recipe({ ingredientGroups: [{ items: [ing('a', CUP), ing('b', CUP), ing('c', null)] }, { items: [ing('d', TBSP)] }] }),
      recipe({ ingredientGroups: [{ items: [ing('e', CUP)] }] }),
      recipe({ ingredientGroups: [{ items: [ing('f', CUP)] }], deletedAt: new Date() }),
      recipe({ ingredientGroups: [] }),
    ];
    const counts = usageCounts(recipes, 'unit');
    expect(counts.get(CUP)).toBe(2);
    expect(counts.get(TBSP)).toBe(1);
    expect(counts.size).toBe(2);
  });

  it('returns an empty map for no recipes', () => {
    for (const list of ['course', 'unit'] as const) expect(usageCounts([], list).size).toBe(0);
  });
});

describe('usageText', () => {
  it('says it in Hebrew for zero, one and many', () => {
    expect(usageText(0)).toBe('לא בשימוש במתכונים');
    expect(usageText(1)).toBe('בשימוש במתכון אחד');
    expect(usageText(5)).toBe('בשימוש ב־5 מתכונים');
  });
});

describe('removalAction', () => {
  it('deletes only an unused item without a system key', () => {
    expect(removalAction(item(SOUP, 'מרקים', 1000), 0)).toBe('delete');
  });
  it('archives an item that is in use, even when its label looks like "other"', () => {
    expect(removalAction(item(SOUP, 'אחר', 1000), 3)).toBe('archive-in-use');
  });
  it('archives a system item even when nothing uses it, and never decides by label', () => {
    expect(removalAction(item(CAKE, 'ערב שבת', 1000, { systemKey: 'shabbat-eve' }), 0)).toBe('archive-system');
    expect(removalAction(item(CAKE, 'אחר', 1000), 0)).toBe('delete');
  });
  it('prefers the in-use reason when both apply', () => {
    expect(removalAction(item(CAKE, 'טבעוני', 1000, { systemKey: 'vegan' }), 2)).toBe('archive-in-use');
  });
});

describe('nextOrder', () => {
  it('starts at one step for an empty list', () => {
    expect(nextOrder([])).toBe(ORDER_STEP);
  });
  it('goes after the highest order, archived included', () => {
    const items = [item(SOUP, 'מרקים', 1000), item(CAKE, 'עוגות', 2500, { archived: true }), item(SALAD, 'סלטים', 2000)];
    expect(nextOrder(items)).toBe(2500 + ORDER_STEP);
  });
});

describe('applyOrder', () => {
  const a = item(SOUP, 'מרקים', 1000);
  const b = item(CAKE, 'עוגות', 2000);
  const c = item(SALAD, 'סלטים', 3000);
  it('reorders by ids and keeps unknown/extra ids out', () => {
    expect(applyOrder([a, b, c], [SALAD, 'gone-id', SOUP, CAKE]).map((i) => i.id)).toEqual([SALAD, SOUP, CAKE]);
  });
  it('appends active items missing from the ids in their server order', () => {
    expect(applyOrder([a, b, c], [CAKE]).map((i) => i.id)).toEqual([CAKE, SOUP, SALAD]);
  });
});

describe('planMove', () => {
  const soup = item(SOUP, 'מָרָקִים', 1000);
  const cake = item(CAKE, 'עוגות', 2000);
  const salad = item(SALAD, 'סלטים', 3000);
  const full = [soup, cake, salad];
  const ids = [SOUP, CAKE, SALAD];

  it('does nothing when the position does not change or is out of range', () => {
    expect(planMove(full, ids, CAKE, 1).kind).toBe('none');
    expect(planMove(full, ids, CAKE, -1).kind).toBe('none');
    expect(planMove(full, ids, CAKE, 3).kind).toBe('none');
    expect(planMove(full, ids, 'missing-id', 0).kind).toBe('none');
  });

  it('moves to the end after the last order', () => {
    const plan = planMove(full, ids, SOUP, 2);
    expect(plan).toEqual({ kind: 'set', id: SOUP, order: 3000 + ORDER_STEP, ids: [CAKE, SALAD, SOUP] });
  });

  it('moves to the start before the first order', () => {
    const plan = planMove(full, ids, SALAD, 0);
    expect(plan).toEqual({ kind: 'set', id: SALAD, order: 1000 - ORDER_STEP, ids: [SALAD, SOUP, CAKE] });
  });

  it('moves to the middle with a midpoint order', () => {
    const plan = planMove(full, ids, SALAD, 1);
    expect(plan).toEqual({ kind: 'set', id: SALAD, order: 1500, ids: [SOUP, SALAD, CAKE] });
  });

  it('ignores archived neighbours when computing the midpoint', () => {
    const arch = item('aR1c2H3i4V5e6D7i8T9m', 'ישן', 1500, { archived: true });
    const plan = planMove([soup, arch, cake, salad], ids, SALAD, 1);
    expect(plan).toMatchObject({ kind: 'set', order: 1500 });
  });

  it('renumbers the full list (archived included) when midpoints run out', () => {
    const tight = [item(SOUP, 'מרקים', 1000), item(CAKE, 'עוגות', 1000.0000001), item(SALAD, 'סלטים', 3000)];
    const arch = item('aR1c2H3i4V5e6D7i8T9m', 'ישן', 3500, { archived: true });
    const plan = planMove([...tight, arch], [SOUP, CAKE, SALAD], SALAD, 1);
    expect(plan.kind).toBe('renumber');
    if (plan.kind === 'renumber') {
      expect(plan.ids).toEqual([SOUP, SALAD, CAKE]);
      expect(plan.sorted.map((i) => i.id)).toEqual([SOUP, SALAD, arch.id, CAKE]);
    }
  });

  it('renumbers when the displayed order disagrees with stored orders (optimistic state)', () => {
    // Displayed after an earlier, not yet confirmed move: CAKE, SOUP, SALAD (stored orders 2000, 1000, 3000).
    const plan = planMove(full, [CAKE, SOUP, SALAD], SALAD, 1);
    expect(plan.kind).toBe('renumber');
    if (plan.kind === 'renumber') expect(plan.sorted.map((i) => i.id)).toEqual([CAKE, SALAD, SOUP]);
  });

  it('keeps an archived item next to the active item that preceded it when renumbering', () => {
    const tight = [item(SOUP, 'מרקים', 1000), item(CAKE, 'עוגות', 1000.0000001), item(SALAD, 'סלטים', 1000.0000002)];
    const arch = item('aR1c2H3i4V5e6D7i8T9m', 'ישן', 1000.00000015, { archived: true });
    const [t0, t1, t2] = tight as [OptionItem, OptionItem, OptionItem];
    const plan = planMove([t0, t1, arch, t2], [SOUP, CAKE, SALAD], SALAD, 1);
    expect(plan.kind).toBe('renumber');
    if (plan.kind === 'renumber') expect(plan.sorted.map((i) => i.id)).toEqual([SOUP, SALAD, CAKE, arch.id]);
  });

  it('handles a one item list', () => {
    expect(planMove([soup], [SOUP], SOUP, 0).kind).toBe('none');
  });
});

describe('describeProblem', () => {
  const items = [item(SOUP, 'מרקים', 1000), item(CAKE, 'עוגות', 2000, { archived: true })];

  it('returns null for a free label', () => {
    expect(describeProblem(checkLabel(items, 'קינוחים'))).toBeNull();
  });
  it('explains empty and too long input', () => {
    expect(describeProblem(checkLabel(items, '   '))?.text).toBe('צריך לכתוב שם.');
    expect(describeProblem(checkLabel(items, 'א'.repeat(41)))?.text).toBe('עד 40 תווים.');
  });
  it('names the clashing item and treats niqqud and plural as the same label', () => {
    const p = describeProblem(checkLabel(items, 'מָרָק'));
    expect(p?.text).toBe('כבר יש ברשימה ערך כזה: "מרקים".');
    expect(p?.archivedClashId).toBeNull();
  });
  it('says so and offers restore when the clash sits in the archive', () => {
    const p = describeProblem(checkLabel(items, 'עוגות'));
    expect(p?.text).toBe('כבר יש ברשימה ערך כזה: "עוגות". הוא נמצא בארכיון.');
    expect(p?.archivedClashId).toBe(CAKE);
  });
});

describe('dragAnnouncements', () => {
  const list = [
    { id: SOUP, label: 'מרקים' },
    { id: CAKE, label: 'Cheese cake עוגות גבינה' },
    { id: SALAD, label: 'סלטים' },
  ];
  const a = dragAnnouncements(list);
  it('announces pick up with instructions', () => {
    expect(a.start(SOUP)).toBe('הרמתם את מרקים. השתמשו בחצים למעלה ולמטה כדי להזיז, ורווח כדי להניח.');
  });
  it('announces the new position while moving and on drop', () => {
    expect(a.over(SOUP, CAKE)).toBe('מרקים נמצא כעת במקום 2 מתוך 3.');
    expect(a.over(SOUP, null)).toBe('מרקים מחוץ לרשימה.');
    expect(a.end(SOUP, SALAD)).toBe('מרקים הונח במקום 3 מתוך 3.');
    expect(a.end(SOUP, null)).toBe('מרקים הונח במקומו המקורי.');
  });
  it('announces cancel', () => {
    expect(a.cancel(CAKE)).toBe('הגרירה בוטלה. Cheese cake עוגות גבינה חזר למקומו.');
  });
});
