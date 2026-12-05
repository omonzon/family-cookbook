import { toHebrewDate, type HebrewDate } from '../model/hebrewCalendar';
import PARASHOT from './parashot.json';

/**
 * Friday's "שבת שלום, פרשת …" (ui-1113). Pure: no React, no clock of its own.
 * The portion names come from parashot.json, generated at build time by
 * scripts/gen-parashot.mjs (Israel schedule); no library ships in the bundle and nothing is
 * fetched. All dates are local calendar days; sunset is ignored, like hebrewCalendar.ts.
 */

const TABLE: Readonly<Record<string, string>> = PARASHOT;

export interface FridayGreeting {
  /** The coming Shabbat's weekly portion (Hebrew), or null when it has none. */
  parasha: string | null;
  /** The Shabbat's own name when it has no portion (Chol HaMoed), else null. */
  special: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The portion read on the Shabbat `date` (a Saturday), or null (festival, Chol HaMoed, past the table). */
export function parashaFor(date: Date): string | null {
  return TABLE[isoDay(date)] ?? null;
}

/** The last Shabbat the table knows, local midnight. */
export function parashotLastDate(): Date {
  const last = Object.keys(TABLE).sort().at(-1) ?? '1970-01-01';
  const [y, m, d] = last.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** A festival day on which work (and cooking for Shabbat) stops, Israel schedule. */
export function isYomTov(h: HebrewDate): boolean {
  switch (h.month) {
    case 'tishrei':
      return h.day === 1 || h.day === 2 || h.day === 10 || h.day === 15 || h.day === 22;
    case 'nisan':
      return h.day === 15 || h.day === 21;
    case 'sivan':
      return h.day === 6;
    default:
      return false;
  }
}

function specialName(h: HebrewDate): string | null {
  if (h.month === 'nisan' && h.day >= 16 && h.day <= 20) return 'שבת חול המועד פסח';
  if (h.month === 'tishrei' && h.day >= 16 && h.day <= 21) return 'שבת חול המועד סוכות';
  return null;
}

/**
 * On a Friday, what to greet the coming Shabbat with; null on other days, and on a Friday that
 * is a festival or the eve of one (Erev Yom Tov: the holiday widget has the day).
 */
export function fridayGreeting(date: Date): FridayGreeting | null {
  if (date.getDay() !== 5) return null;
  const shabbat = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  const hShabbat = toHebrewDate(shabbat);
  if (isYomTov(toHebrewDate(date)) || isYomTov(hShabbat)) return null;
  const parasha = parashaFor(shabbat);
  return { parasha, special: parasha ? null : specialName(hShabbat) };
}

export function greetingText(g: FridayGreeting): string {
  if (g.parasha) return `שבת שלום, פרשת ${g.parasha}`;
  if (g.special) return `שבת שלום, ${g.special}`;
  return 'שבת שלום';
}
