import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import {
  DAYS,
  PENDING_TTL_MS,
  PLAN_LIMITS,
  addToSlot,
  addWeeks,
  cellKey,
  defaultMealId,
  encodeCells,
  forgetPending,
  mealRefsOf,
  mealsForDay,
  moveBetweenSlots,
  planRecipeIds,
  prunePending,
  readPlan,
  recordPending,
  readStoredPlan,
  removeFromSlot,
  slotAvailability,
  weekDays,
  weekIdOf,
  weekLabel,
  withPending,
  type Cells,
  type Pending,
} from './week';

describe('Sunday-first weeks with ISO-style ids', () => {
  it('a week runs Sunday to Saturday and is named after its Monday’s ISO week', () => {
    // Sun 8 Nov 2026 … Sat 14 Nov 2026; Monday 9 Nov is ISO week 46.
    expect(weekIdOf(new Date(2026, 10, 8))).toBe('2026-W46');
    expect(weekIdOf(new Date(2026, 10, 11))).toBe('2026-W46');
    expect(weekIdOf(new Date(2026, 10, 14, 23, 59))).toBe('2026-W46');
    expect(weekIdOf(new Date(2026, 10, 15))).toBe('2026-W47');
    // Saturday 7 Nov belongs to the previous week (Sunday 1 Nov).
    expect(weekIdOf(new Date(2026, 10, 7))).toBe('2026-W45');
  });
  it('handles the year boundary like ISO (the week holding 1 January’s Thursday)', () => {
    // Sun 27 Dec 2026 → Mon 28 Dec 2026 is ISO 2026-W53.
    expect(weekIdOf(new Date(2026, 11, 27))).toBe('2026-W53');
    // Sun 3 Jan 2027 → Mon 4 Jan 2027 is ISO 2027-W01.
    expect(weekIdOf(new Date(2027, 0, 3))).toBe('2027-W01');
    // Thu 1 Jan 2026 sits in the week of Sun 28 Dec 2025 → Mon 29 Dec 2025 = 2026-W01.
    expect(weekIdOf(new Date(2026, 0, 1))).toBe('2026-W01');
  });
  it('lists the seven days from Sunday and moves by weeks', () => {
    const days = weekDays('2026-W46');
    expect(days).toHaveLength(7);
    expect(days[0]?.getDay()).toBe(0);
    expect(days[0]?.getDate()).toBe(8);
    expect(days[6]?.getDate()).toBe(14);
    expect(addWeeks('2026-W46', 1)).toBe('2026-W47');
    expect(addWeeks('2026-W46', -1)).toBe('2026-W45');
    expect(addWeeks('2026-W53', 1)).toBe('2027-W01');
    expect(addWeeks('2027-W01', -1)).toBe('2026-W53');
  });
  it('labels the week in Hebrew', () => {
    expect(weekLabel('2026-W46')).toMatch(/8/);
    expect(weekLabel('2026-W46')).toMatch(/14/);
  });
});


// 1113b item 2: every meal of every day. Meals are the family's "meal" option list (generated ids;
// breakfast/lunch/dinner found by systemKey, never by label).
const meal = (id: string, label: string, order: number, systemKey: string | null, extra: Partial<OptionItem> = {}): OptionItem => ({ id, label, normLabel: label, order, systemKey, archived: false, ...extra });
const BREAKFAST = 'mB4kfQ2mZ9xLp3Rt8Wv1';
const LUNCH = 'mLnC7hNc4Ye2UbQ56x1a';
const DINNER = 'mDnR9kX93pWv1RdSzz34';
const TEN = 'mTeN0qJr8LsPz6Kj7Lh1';
const MEALS: OptionItem[] = [
  meal(DINNER, 'ארוחת ערב', 3000, 'dinner'),
  meal(BREAKFAST, 'ארוחת בוקר', 1000, 'breakfast'),
  meal(TEN, 'ארוחת עשר', 1500, null),
  meal(LUNCH, 'ארוחת צהריים', 2000, 'lunch'),
];
const R1 = 'rC8mWq2Lp5Zx1Vb7Nk3T';
const R2 = 'rV3rSi0nMm7Lp5Zx1Vb7';
const R3 = 'rB6bFm3Kj7Lh1Gf5Ds9A';

describe('meals of the day', () => {
  it('every day shows the visible meals in the family order; Shabbat keeps its special names', () => {
    expect(DAYS).toEqual(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    expect(mealsForDay('mon', MEALS, {}).map((m) => m.label)).toEqual(['ארוחת בוקר', 'ארוחת עשר', 'ארוחת צהריים', 'ארוחת ערב']);
    const fri = mealsForDay('fri', MEALS, {});
    expect(fri.find((m) => m.mealId === DINNER)).toMatchObject({ label: 'ארוחת ליל שבת', shabbat: true });
    const sat = mealsForDay('sat', MEALS, {});
    expect(sat.find((m) => m.mealId === LUNCH)).toMatchObject({ label: 'סעודת צהרי שבת', shabbat: true });
    expect(sat.find((m) => m.mealId === DINNER)).toMatchObject({ label: 'ארוחת ערב', shabbat: false });
  });
  it('the special names follow the systemKey, not the label (a renamed dinner is still Shabbat dinner)', () => {
    const renamed = MEALS.map((m) => (m.id === DINNER ? { ...m, label: 'סעודת ערב' } : m));
    expect(mealsForDay('fri', renamed, {}).find((m) => m.mealId === DINNER)?.label).toBe('ארוחת ליל שבת');
    expect(mealsForDay('sun', renamed, {}).find((m) => m.mealId === DINNER)?.label).toBe('סעודת ערב');
  });
  it('hidden and archived meals are left out, unless that day already has recipes in them', () => {
    const meals = MEALS.map((m) => (m.id === TEN ? { ...m, hidden: true } : m.id === BREAKFAST ? { ...m, archived: true } : m));
    expect(mealsForDay('sun', meals, {}).map((m) => m.mealId)).toEqual([LUNCH, DINNER]);
    const kept = mealsForDay('sun', meals, { [cellKey('sun', TEN)]: [R1] });
    expect(kept.map((m) => m.mealId)).toEqual([TEN, LUNCH, DINNER]);
    expect(kept[0]).toMatchObject({ label: 'ארוחת עשר', hidden: true });
  });
  it('recipes in a meal that no longer exists still show, under "ארוחה שהוסרה"', () => {
    const rows = mealsForDay('tue', MEALS, { [cellKey('tue', 'mGone00000000000000x')]: [R2] });
    expect(rows.at(-1)).toMatchObject({ mealId: 'mGone00000000000000x', label: 'ארוחה שהוסרה' });
  });
});

describe('plans: reading, migration and the stored form', () => {
  const refs = mealRefsOf(MEALS);
  it('finds lunch and dinner by systemKey', () => {
    expect(refs).toEqual({ lunch: LUNCH, dinner: DINNER });
  });
  it('a v2 plan: "<day>_<mealId>" → "id,id"', () => {
    const data = { slots: { [cellKey('sun', BREAKFAST)]: `${R1},${R2}`, [cellKey('sat', TEN)]: R3, [cellKey('mon', LUNCH)]: '' }, schemaVersion: 2 };
    expect(readPlan(data, refs)).toEqual({ cells: { [cellKey('sun', BREAKFAST)]: [R1, R2], [cellKey('sat', TEN)]: [R3] }, legacy: false });
  });
  it('migrates a v1 plan without losing anything: weekday dinners, Friday dinner, Shabbat lunch', () => {
    const v1 = { slots: { sun: [R1], mon: [R2], tue: [], wed: [R3], thu: [R1], friDinner: [R2, R3], satLunch: [R1] }, schemaVersion: 1 };
    const read = readPlan(v1, refs);
    expect(read.legacy).toBe(true);
    expect(read.cells).toEqual({
      [cellKey('sun', DINNER)]: [R1],
      [cellKey('mon', DINNER)]: [R2],
      [cellKey('wed', DINNER)]: [R3],
      [cellKey('thu', DINNER)]: [R1],
      [cellKey('fri', DINNER)]: [R2, R3],
      [cellKey('sat', LUNCH)]: [R1],
    });
    expect(planRecipeIds(read.cells).sort()).toEqual([R1, R2, R3].sort());
  });
  it('a v1 plan read before the meal list exists keeps its recipes under stand-in meals', () => {
    const read = readPlan({ slots: { sun: [R1], satLunch: [R2] }, schemaVersion: 1 }, { lunch: null, dinner: null });
    expect(read.cells).toEqual({ [cellKey('sun', 'dinner')]: [R1], [cellKey('sat', 'lunch')]: [R2] });
  });
  it('keeps only id-shaped strings, at most 8 per meal; bad keys and non-strings are dropped', () => {
    const data = {
      schemaVersion: 2,
      slots: {
        [cellKey('sun', DINNER)]: [R1, '../../x', 'א', '', 'a'.repeat(129), 'r_ok-2', R1].join(','),
        [cellKey('mon', DINNER)]: Array.from({ length: 12 }, (_, i) => `rMon${i}aaaa`).join(','),
        [cellKey('tue', DINNER)]: 7,
        'fun_x': R1,
        friDinner: [R1],
      },
    };
    expect(readPlan(data, refs).cells).toEqual({
      [cellKey('sun', DINNER)]: [R1, 'r_ok-2'],
      [cellKey('mon', DINNER)]: Array.from({ length: 8 }, (_, i) => `rMon${i}aaaa`),
    });
    expect(readPlan(undefined, refs)).toEqual({ cells: {}, legacy: false });
  });
  it('the stored form: comma lists, an empty meal becomes null (deleted on a merge)', () => {
    expect(encodeCells({ [cellKey('sun', DINNER)]: [R1, R2], [cellKey('mon', LUNCH)]: [] })).toEqual({ [cellKey('sun', DINNER)]: `${R1},${R2}`, [cellKey('mon', LUNCH)]: null });
  });
  it('readStoredPlan keeps the version for backups', () => {
    expect(readStoredPlan({ slots: { sun: [R1] }, schemaVersion: 1 })).toEqual({ version: 1, slots: { sun: [R1] } });
    expect(readStoredPlan({ slots: { [cellKey('sun', DINNER)]: R1 }, schemaVersion: 2 })).toEqual({ version: 2, slots: { [cellKey('sun', DINNER)]: [R1] } });
  });
});

describe('cells', () => {
  const a = cellKey('sun', DINNER);
  const b = cellKey('fri', DINNER);
  it('adds without duplicates, up to the limit', () => {
    expect(addToSlot({}, a, R1)).toEqual({ [a]: [R1] });
    expect(addToSlot({ [a]: [R1] }, a, R1)).toEqual({ [a]: [R1] });
    const full = { [a]: Array.from({ length: PLAN_LIMITS.perSlot }, (_, i) => `r${i}`) };
    expect(addToSlot(full, a, 'rX')[a]).toHaveLength(PLAN_LIMITS.perSlot);
  });
  it('moves between meals and removes', () => {
    expect(moveBetweenSlots({ [a]: [R1, R2] }, a, R1, b)).toEqual({ [a]: [R2], [b]: [R1] });
    expect(moveBetweenSlots({ [a]: [R1] }, a, R1, a)).toEqual({ [a]: [R1] });
    expect(removeFromSlot({ [a]: [R1, R2] }, a, R1)).toEqual({ [a]: [R2] });
  });
  it('collects the week’s recipes once each, by day and then meal key', () => {
    expect(planRecipeIds({ [cellKey('sat', LUNCH)]: [R3], [a]: [R1, R2], [b]: [R1] })).toEqual([R1, R2, R3]);
  });
});

describe('UX C4: adding to a meal', () => {
  const a = cellKey('sun', DINNER);
  const b = cellKey('mon', LUNCH);
  const eight = Array.from({ length: PLAN_LIMITS.perSlot }, (_, i) => `rFill${String(i).padStart(2, '0')}Aa1Bb2Cc3Dd`);

  it('names why a meal cannot take a recipe: duplicate, eight in the meal, 84 meals in the week', () => {
    expect(slotAvailability({}, a, R1)).toBe('ok');
    expect(slotAvailability({ [a]: [R1] }, a, R1)).toBe('duplicate');
    expect(slotAvailability({ [a]: eight }, a, R1)).toBe('full');
    expect(slotAvailability({ [a]: eight }, a, eight[0] ?? '')).toBe('duplicate');
    // 84 meals each with a recipe: a new meal is refused, one that already has recipes is not.
    const week: Record<string, string[]> = {};
    for (const day of DAYS) for (let i = 0; i < 12; i++) week[cellKey(day, `mealQ${String(i).padStart(2, '0')}Zx8Lm2Kv3Rt`)] = [R2];
    expect(Object.keys(week)).toHaveLength(PLAN_LIMITS.cells);
    expect(slotAvailability(week, a, R1)).toBe('week-full');
    expect(slotAvailability(week, Object.keys(week)[0] ?? '', R1)).toBe('ok');
    // An emptied meal (a key with no recipes) is not a meal in use.
    expect(slotAvailability({ ...week, [Object.keys(week)[0] ?? '']: [] }, a, R1)).toBe('ok');
  });

  it('addToSlot refuses at the limits and leaves every other meal as it was', () => {
    const before = { [b]: [R2], [a]: eight };
    expect(addToSlot(before, a, R1)).toBe(before);
    const added = addToSlot({ [b]: [R2] }, a, R1);
    expect(added).toEqual({ [b]: [R2], [a]: [R1] });
    expect(addToSlot(added, a, R1)).toBe(added);
  });

  it('the default meal is the next one by the time of day, found by systemKey, never by label', () => {
    const at = (h: number, m = 0) => new Date(2026, 10, 14, h, m);
    expect(defaultMealId(MEALS, at(7))).toBe(BREAKFAST);
    expect(defaultMealId(MEALS, at(10, 29))).toBe(BREAKFAST);
    expect(defaultMealId(MEALS, at(10, 30))).toBe(LUNCH);
    expect(defaultMealId(MEALS, at(14, 59))).toBe(LUNCH);
    expect(defaultMealId(MEALS, at(15))).toBe(DINNER);
    expect(defaultMealId(MEALS, at(23, 59))).toBe(DINNER);
    expect(defaultMealId(MEALS, at(0, 5))).toBe(BREAKFAST); // after midnight: the day's first meal
    // A renamed dinner is still the dinner.
    expect(defaultMealId(MEALS.map((m) => (m.id === DINNER ? { ...m, label: 'סעודה בערב' } : m)), at(19))).toBe(DINNER);
    // No lunch in this family: the next visible meal after the time, else the last one.
    const noLunch = MEALS.filter((m) => m.id !== LUNCH);
    expect(defaultMealId(noLunch, at(12))).toBe(DINNER);
    // Hidden and archived meals are never the default; nothing visible: null.
    expect(defaultMealId(MEALS.map((m) => (m.id === DINNER ? { ...m, hidden: true } : m)), at(19))).toBe(LUNCH);
    expect(defaultMealId([], at(12))).toBeNull();
  });
});

describe('UX C4: two quick picks into one meal (the planner lost-update)', () => {
  const key = cellKey('sat', LUNCH);
  const T0 = 1_000_000;

  it('the second pick builds on the first even though the snapshot has not re-rendered yet', () => {
    const snapshot: Cells = {}; // what the page last saw: neither pick yet
    let pending: Pending = {};
    // Pick 1
    const first = addToSlot(withPending(snapshot, pending, T0), key, R1);
    pending = recordPending(pending, first, [key], T0);
    // Pick 2, 40 ms later, with the same stale snapshot
    const second = addToSlot(withPending(snapshot, pending, T0 + 40), key, R2);
    pending = recordPending(pending, second, [key], T0 + 40);
    expect(second[key]).toEqual([R1, R2]); // without the pending list this was [R2]: pick 1 was lost
    // Pick 3 as well, then a removal
    const third = addToSlot(withPending(snapshot, pending, T0 + 80), key, R3);
    expect(third[key]).toEqual([R1, R2, R3]);
    pending = recordPending(pending, third, [key], T0 + 80);
    expect(removeFromSlot(withPending(snapshot, pending, T0 + 90), key, R2)[key]).toEqual([R1, R3]);
  });

  it('leaves other meals to the snapshot, so an edit by someone else there is not overwritten', () => {
    const other = cellKey('mon', DINNER);
    const pending = recordPending({}, { [key]: [R1] }, [key], T0);
    const view = withPending({ [other]: [R2] }, pending, T0 + 10);
    expect(view).toEqual({ [other]: [R2], [key]: [R1] });
  });

  it('once the snapshot shows the pick, or after five seconds, the snapshot rules again', () => {
    const pending = recordPending({}, { [key]: [R1, R2] }, [key], T0);
    expect(withPending({ [key]: [R1, R2] }, pending, T0 + 10)[key]).toEqual([R1, R2]);
    // Someone else changed that meal after the echo: the stale pick must not shadow it.
    expect(withPending({ [key]: [R1, R2, R3] }, prunePending(pending, { [key]: [R1, R2] }, T0 + 20), T0 + 30)[key]).toEqual([R1, R2, R3]);
    // Never seen (a write that failed): it fades after PENDING_TTL_MS.
    expect(withPending({}, pending, T0 + PENDING_TTL_MS - 1)[key]).toEqual([R1, R2]);
    expect(withPending({}, pending, T0 + PENDING_TTL_MS + 1)).toEqual({});
  });

  it('an emptied meal is remembered too (a removal must not come back from a stale snapshot)', () => {
    const pending = recordPending({}, { [key]: [] }, [key], T0);
    expect(withPending({ [key]: [R1] }, pending, T0 + 10)[key]).toEqual([]);
  });
});

describe('UX C4 review: pending memory is per week, and forgotten when the snapshot shows it or the write fails', () => {
  const key = cellKey('sat', LUNCH);
  const W1 = '2026-W46';
  const W2 = '2026-W47';
  const T0 = 2_000_000;

  it('a pick in one week is never laid over another week\'s snapshot', () => {
    const pending = recordPending({}, { [key]: [R1] }, [key], T0, W1);
    expect(withPending({}, pending, T0 + 10, W1)).toEqual({ [key]: [R1] });
    // Next week, within the 5 seconds: its own (empty) snapshot, not week 1's list.
    expect(withPending({}, pending, T0 + 10, W2)).toEqual({});
    const both = recordPending(pending, { [key]: [R2] }, [key], T0 + 20, W2);
    expect(withPending({}, both, T0 + 30, W1)[key]).toEqual([R1]);
    expect(withPending({}, both, T0 + 30, W2)[key]).toEqual([R2]);
  });

  it('a snapshot that arrives (any snapshot) drops what it already shows, and a later different one wins', () => {
    let pending = recordPending({}, { [key]: [R1, R2] }, [key], T0, W1);
    pending = prunePending(pending, { [key]: [R1, R2] }, T0 + 50, W1); // the echo of our own write
    expect(pending).toEqual({});
    // Another device removes R2 two seconds later: that is what the page shows, not a resurrected [R1, R2].
    expect(withPending({ [key]: [R1] }, pending, T0 + 2000, W1)[key]).toEqual([R1]);
  });

  it('prune keeps another week\'s entries until they expire, and leaves a different snapshot\'s entry for this week', () => {
    let pending = recordPending({}, { [key]: [R1] }, [key], T0, W1);
    pending = recordPending(pending, { [key]: [R3] }, [key], T0, W2);
    const kept = prunePending(pending, { [key]: [R1] }, T0 + 10, W1);
    expect(withPending({}, kept, T0 + 10, W2)[key]).toEqual([R3]); // week 2's entry untouched
    expect(withPending({}, kept, T0 + 10, W1)).toEqual({}); // week 1's matched the snapshot and went
  });

  it('a refused write forgets its own entry, but not a newer one for the same meal', () => {
    let pending = recordPending({}, { [key]: [R1] }, [key], T0, W1);
    const refusedAt = T0;
    expect(forgetPending(pending, [key], refusedAt, W1)).toEqual({});
    pending = recordPending(pending, { [key]: [R1, R2] }, [key], T0 + 300, W1); // a second pick since
    expect(withPending({}, forgetPending(pending, [key], refusedAt, W1), T0 + 400, W1)[key]).toEqual([R1, R2]);
    expect(forgetPending({}, [key], refusedAt, W1)).toEqual({});
  });
});

// Fable final review L7: the page's memory of its own writes must not overwrite another device's change.
describe('L7: a snapshot that is neither the one the write was built on nor the write itself drops the memory', () => {
  const key = cellKey('sun', LUNCH);
  const W1 = '2026-W46';
  const T0 = 3_000_000;
  const R4 = 'r' + 'D'.repeat(19);

  it('another device changed the meal: the snapshot (which equals neither the base nor our pick) wins at once', () => {
    const base = { [key]: [R1] };
    let pending = recordPending({}, { [key]: [R1, R2] }, [key], T0, W1, base);
    // The other device added R3 first: [R1, R3] is not what we built on and not what we wrote.
    pending = prunePending(pending, { [key]: [R1, R3] }, T0 + 100, W1);
    expect(pending).toEqual({});
    expect(withPending({ [key]: [R1, R3] }, pending, T0 + 110, W1)[key]).toEqual([R1, R3]);
  });

  it('a snapshot still equal to the base (the write has not come back yet) keeps the memory', () => {
    const base = { [key]: [R1] };
    const pending = recordPending({}, { [key]: [R1, R2] }, [key], T0, W1, base);
    const kept = prunePending(pending, { [key]: [R1] }, T0 + 100, W1);
    expect(withPending({ [key]: [R1] }, kept, T0 + 110, W1)[key]).toEqual([R1, R2]);
  });

  it('our own echo still drops it, as before', () => {
    const pending = recordPending({}, { [key]: [R1, R2] }, [key], T0, W1, { [key]: [R1] });
    expect(prunePending(pending, { [key]: [R1, R2] }, T0 + 100, W1)).toEqual({});
  });

  it('a meal that was empty in the base: an empty or missing snapshot keeps it, a new recipe from elsewhere drops it', () => {
    const pending = recordPending({}, { [key]: [R1] }, [key], T0, W1, {});
    expect(Object.keys(prunePending(pending, {}, T0 + 10, W1))).toHaveLength(1);
    expect(Object.keys(prunePending(pending, { [key]: [] }, T0 + 10, W1))).toHaveLength(1);
    expect(prunePending(pending, { [key]: [R4] }, T0 + 10, W1)).toEqual({});
  });

  it('two quick picks: the first pick\'s own snapshot, arriving after the second was written, does not drop the second; another device\'s does', () => {
    const base = { [key]: [] as string[] };
    let pending = recordPending({}, { [key]: [R1] }, [key], T0, W1, base);
    pending = recordPending(pending, { [key]: [R1, R2] }, [key], T0 + 30, W1, base); // built on the pending list, same raw snapshot
    const late = prunePending(pending, { [key]: [R1] }, T0 + 60, W1); // the echo of pick 1 only
    expect(withPending({ [key]: [R1] }, late, T0 + 70, W1)[key]).toEqual([R1, R2]);
    expect(prunePending(pending, { [key]: [R4] }, T0 + 60, W1)).toEqual({});
  });

  it('entries recorded without a base (older callers) keep dropping only on equality', () => {
    const pending = recordPending({}, { [key]: [R1, R2] }, [key], T0, W1);
    expect(Object.keys(prunePending(pending, { [key]: [R3] }, T0 + 10, W1))).toHaveLength(1);
    expect(prunePending(pending, { [key]: [R1, R2] }, T0 + 10, W1)).toEqual({});
  });

  it('a different meal or week is untouched by this meal\'s snapshot', () => {
    const other = cellKey('mon', LUNCH);
    let pending = recordPending({}, { [key]: [R1] }, [key], T0, W1, {});
    pending = recordPending(pending, { [other]: [R2] }, [other], T0, W1, {});
    const after = prunePending(pending, { [key]: [R3], [other]: [] }, T0 + 10, W1);
    expect(Object.keys(after)).toEqual([`${W1}|${other}`]);
  });
});
