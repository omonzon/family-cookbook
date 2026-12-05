import type { HolidayKey, Occasion } from '../model/hebrewCalendar';
import { findBySystemKey, type OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { fitsPassover } from './filter';

// Which recipes belong to an occasion, by the occasion list's systemKeys (never labels).

export const HOLIDAY_NAMES: Record<HolidayKey, string> = {
  'rosh-hashana': 'ראש השנה',
  'yom-kippur': 'יום כיפור',
  sukkot: 'סוכות',
  hanukkah: 'חנוכה',
  'tu-bishvat': 'ט״ו בשבט',
  purim: 'פורים',
  passover: 'פסח',
  mimouna: 'מימונה',
  shavuot: 'שבועות',
  'independence-day': 'יום העצמאות',
};

/** Occasion-list systemKeys that tag recipes for a holiday. */
export const HOLIDAY_SYSTEM_KEYS: Record<HolidayKey, string[]> = {
  'rosh-hashana': ['rosh-hashana'],
  'yom-kippur': ['yom-kippur-pre', 'yom-kippur-break'],
  sukkot: ['sukkot'],
  hanukkah: ['hanukkah'],
  'tu-bishvat': ['tu-bishvat'],
  purim: ['purim'],
  passover: ['passover'],
  mimouna: ['mimouna'],
  shavuot: ['shavuot'],
  'independence-day': ['independence-day'],
};

export const SHABBAT_KEYS = ['shabbat-eve', 'shabbat-lunch', 'shabbat-third-meal'] as const;

/** "חנוכה בעוד 5 ימים", "חנוכה מחר", "חנוכה היום". */
export function occasionHeadline(o: Pick<Occasion, 'key' | 'daysUntil' | 'ongoing'>): string {
  const name = HOLIDAY_NAMES[o.key];
  if (o.ongoing || o.daysUntil === 0) return `${name} היום`;
  if (o.daysUntil === 1) return `${name} מחר`;
  if (o.daysUntil === 2) return `${name} בעוד יומיים`;
  return `${name} בעוד ${o.daysUntil} ימים`;
}

export function recipesForHoliday(recipes: readonly Recipe[], key: HolidayKey, occasions: readonly OptionItem[], kitniyotOk: boolean): Recipe[] {
  const ids = HOLIDAY_SYSTEM_KEYS[key].map((k) => findBySystemKey(occasions, k)?.id).filter((x): x is string => Boolean(x));
  return recipes.filter((r) => {
    if (r.deletedAt) return false;
    if (key === 'passover') return fitsPassover(r, ids[0], kitniyotOk);
    return r.occasionIds.some((id) => ids.includes(id));
  });
}

export type ShabbatSlot = (typeof SHABBAT_KEYS)[number] | 'keep-warm';

/** Shabbat recipes grouped by meal; "keep warm" collects plata-friendly dishes. */
export function shabbatMenu(recipes: readonly Recipe[], occasions: readonly OptionItem[]): Record<ShabbatSlot, Recipe[]> {
  const live = recipes.filter((r) => !r.deletedAt);
  const bySlot = (k: (typeof SHABBAT_KEYS)[number]) => {
    const id = findBySystemKey(occasions, k)?.id;
    return id ? live.filter((r) => r.occasionIds.includes(id)) : [];
  };
  return {
    'shabbat-eve': bySlot('shabbat-eve'),
    'shabbat-lunch': bySlot('shabbat-lunch'),
    'shabbat-third-meal': bySlot('shabbat-third-meal'),
    'keep-warm': live.filter((r) => r.shabbatKeepWarm),
  };
}
