/**
 * Pure Hebrew-calendar helpers (no React, no Firebase).
 *
 * Civil dates are read with `Intl.DateTimeFormat` using the `hebrew` calendar,
 * so no calendar arithmetic is hand-rolled. All dates are *local* calendar
 * days; time of day and sunset are ignored.
 */

export type HolidayKey =
  | 'rosh-hashana'
  | 'yom-kippur'
  | 'sukkot'
  | 'hanukkah'
  | 'tu-bishvat'
  | 'purim'
  | 'passover'
  | 'mimouna'
  | 'shavuot'
  | 'independence-day';

export type HebrewMonth =
  | 'tishrei'
  | 'cheshvan'
  | 'kislev'
  | 'tevet'
  | 'shevat'
  | 'adar'
  | 'adar1'
  | 'adar2'
  | 'nisan'
  | 'iyar'
  | 'sivan'
  | 'tammuz'
  | 'av'
  | 'elul';

export interface HebrewDate {
  year: number;
  month: HebrewMonth;
  day: number;
  /** The Hebrew year has 13 months. */
  leap: boolean;
}

export interface Occasion {
  key: HolidayKey;
  /** First day, local midnight. */
  start: Date;
  /** Last day (inclusive), local midnight. */
  end: Date;
  /** Whole days from the queried day to `start`; 0 when ongoing. */
  daysUntil: number;
  ongoing: boolean;
}

// English month names with Latin digits: stable across ICU versions.
let formatter: Intl.DateTimeFormat | undefined;
function getFormatter(): Intl.DateTimeFormat {
  formatter ??= new Intl.DateTimeFormat('en-u-ca-hebrew-nu-latn', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  return formatter;
}

const MONTH_BY_NAME: Record<string, HebrewMonth> = {
  tishri: 'tishrei',
  tishrei: 'tishrei',
  heshvan: 'cheshvan',
  cheshvan: 'cheshvan',
  kislev: 'kislev',
  tevet: 'tevet',
  shevat: 'shevat',
  adari: 'adar1',
  adar1: 'adar1',
  adarii: 'adar2',
  adar2: 'adar2',
  adar: 'adar',
  nisan: 'nisan',
  iyar: 'iyar',
  sivan: 'sivan',
  tamuz: 'tammuz',
  tammuz: 'tammuz',
  av: 'av',
  elul: 'elul',
};

function parseMonth(name: string, leap: boolean): HebrewMonth {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const month = MONTH_BY_NAME[key];
  if (!month) throw new Error(`Unrecognised Hebrew month name: ${name}`);
  // A plain "Adar" in a leap year can only be the (main) second Adar.
  if (month === 'adar' && leap) return 'adar2';
  return month;
}

function isLeapHebrewYear(year: number): boolean {
  return (7 * year + 1) % 19 < 7;
}

/** Local noon of the calendar day of `date` (avoids DST edge cases at midnight). */
function noonOf(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
}

function midnightOf(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, n: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}

/** Whole calendar days from `a` to `b` (both local), DST-safe. */
function dayDiff(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((ub - ua) / 86_400_000);
}

/** Civil local date -> Hebrew date (daytime; sunset is ignored). */
export function toHebrewDate(date: Date): HebrewDate {
  const parts = getFormatter().formatToParts(noonOf(date));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  const year = Number.parseInt(get('year'), 10);
  const day = Number.parseInt(get('day'), 10);
  if (!Number.isFinite(year) || !Number.isFinite(day)) {
    throw new Error('Could not read the Hebrew date from Intl');
  }
  const leap = isLeapHebrewYear(year);
  return { year, month: parseMonth(get('month'), leap), day, leap };
}

interface Rule {
  key: HolidayKey;
  /** Length in civil days. */
  length: number;
  /** Does the holiday's first day fall on this Hebrew date? */
  starts: (h: HebrewDate, day: Date) => boolean;
}

const RULES: Rule[] = [
  { key: 'rosh-hashana', length: 2, starts: (h) => h.month === 'tishrei' && h.day === 1 },
  { key: 'yom-kippur', length: 1, starts: (h) => h.month === 'tishrei' && h.day === 10 },
  { key: 'sukkot', length: 7, starts: (h) => h.month === 'tishrei' && h.day === 15 },
  // Kislev has 29 or 30 days, so the length is counted in civil days.
  { key: 'hanukkah', length: 8, starts: (h) => h.month === 'kislev' && h.day === 25 },
  { key: 'tu-bishvat', length: 1, starts: (h) => h.month === 'shevat' && h.day === 15 },
  {
    key: 'purim',
    length: 1,
    starts: (h) => h.day === 14 && h.month === (h.leap ? 'adar2' : 'adar'),
  },
  { key: 'passover', length: 7, starts: (h) => h.month === 'nisan' && h.day === 15 },
  { key: 'mimouna', length: 1, starts: (h) => h.month === 'nisan' && h.day === 22 },
  { key: 'shavuot', length: 1, starts: (h) => h.month === 'sivan' && h.day === 6 },
  {
    key: 'independence-day',
    length: 1,
    starts: (h, day) => {
      if (h.month !== 'iyar' || h.day < 3 || h.day > 6) return false;
      // Civil day of 5 Iyar, then the Israeli shift: Fri -> Thu, Sat -> Thu, Mon -> Tue.
      const weekday = addDays(day, 5 - h.day).getDay();
      const shift = weekday === 5 ? -1 : weekday === 6 ? -2 : weekday === 1 ? 1 : 0;
      return h.day === 5 + shift;
    },
  },
];

/** Occasions whose first day lies in `[from, to]` (local days), sorted by start. */
function scan(from: Date, to: Date): Omit<Occasion, 'daysUntil' | 'ongoing'>[] {
  const found: Omit<Occasion, 'daysUntil' | 'ongoing'>[] = [];
  const total = dayDiff(from, to);
  for (let i = 0; i <= total; i++) {
    const day = addDays(from, i);
    const h = toHebrewDate(day);
    for (const rule of RULES) {
      if (rule.starts(h, day)) {
        found.push({ key: rule.key, start: day, end: addDays(day, rule.length - 1) });
      }
    }
  }
  return found;
}

/**
 * All holidays whose first day falls in `civilYear`, sorted by start.
 * `daysUntil` / `ongoing` are relative to the current day (0 / false once past).
 */
export function occasionsInYear(civilYear: number): Occasion[] {
  const today = midnightOf(new Date());
  return scan(new Date(civilYear, 0, 1), new Date(civilYear, 11, 31)).map((o) => {
    const ongoing = o.start <= today && today <= o.end;
    return { ...o, daysUntil: ongoing ? 0 : Math.max(0, dayDiff(today, o.start)), ongoing };
  });
}

/** Longest holiday is 8 days; look back that far so a running one is found. */
const LOOKBACK_DAYS = 8;

/**
 * The holiday running on `date` (ongoing, daysUntil 0) or else the next one
 * starting within `horizonDays`; null if none.
 */
export function upcomingOccasion(date: Date, horizonDays = 60): Occasion | null {
  const day = midnightOf(date);
  const candidates = scan(addDays(day, -LOOKBACK_DAYS), addDays(day, horizonDays));
  for (const o of candidates) {
    if (o.end < day) continue;
    const ongoing = o.start <= day;
    return { ...o, daysUntil: ongoing ? 0 : dayDiff(day, o.start), ongoing };
  }
  return null;
}
