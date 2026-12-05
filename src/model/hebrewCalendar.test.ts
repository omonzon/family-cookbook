import { describe, expect, it } from 'vitest';
import {
  occasionsInYear,
  toHebrewDate,
  upcomingOccasion,
  type HolidayKey,
  type Occasion,
} from './hebrewCalendar';

/** Local calendar day as `YYYY-MM-DD`, independent of the machine's timezone. */
function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** First/last day of a holiday as `YYYY-MM-DD`. */
function span(o: Occasion): [string, string] {
  return [ymd(o.start), ymd(o.end)];
}

function find(list: Occasion[], key: HolidayKey): Occasion {
  const found = list.find((o) => o.key === key);
  if (!found) throw new Error(`holiday ${key} not found`);
  return found;
}

describe('toHebrewDate', () => {
  it('1 Tishrei 5787 is 12 Sep 2026 (leap year)', () => {
    expect(toHebrewDate(new Date(2026, 8, 12))).toEqual({
      year: 5787,
      month: 'tishrei',
      day: 1,
      leap: true,
    });
  });

  it('15 Nisan 5786 is 2 Apr 2026 (regular year)', () => {
    expect(toHebrewDate(new Date(2026, 3, 2))).toEqual({
      year: 5786,
      month: 'nisan',
      day: 15,
      leap: false,
    });
  });

  it('distinguishes Adar I and Adar II in the leap year 5787', () => {
    expect(toHebrewDate(new Date(2027, 1, 21))).toEqual({
      year: 5787,
      month: 'adar1',
      day: 14,
      leap: true,
    });
    expect(toHebrewDate(new Date(2027, 2, 23))).toEqual({
      year: 5787,
      month: 'adar2',
      day: 14,
      leap: true,
    });
  });

  it('uses a single "adar" in the regular year 5788', () => {
    expect(toHebrewDate(new Date(2028, 2, 12))).toEqual({
      year: 5788,
      month: 'adar',
      day: 14,
      leap: false,
    });
  });

  it('returns Latin-digit numbers (no Hebrew numerals)', () => {
    const h = toHebrewDate(new Date(2027, 11, 25));
    expect(h).toEqual({ year: 5788, month: 'kislev', day: 25, leap: false });
    expect(Number.isInteger(h.year)).toBe(true);
    expect(Number.isInteger(h.day)).toBe(true);
  });

  it('ignores the time of day (23:59 is still the same Hebrew day)', () => {
    expect(toHebrewDate(new Date(2026, 8, 12, 23, 59, 59))).toEqual(
      toHebrewDate(new Date(2026, 8, 12, 0, 0, 0)),
    );
  });

  it('maps every month of a leap and a regular year', () => {
    const months = (from: Date, days: number) => {
      const seen: string[] = [];
      for (let i = 0; i < days; i++) {
        const m = toHebrewDate(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i)).month;
        if (seen[seen.length - 1] !== m) seen.push(m);
      }
      return seen;
    };
    // 5787 (leap, 385 days): 12 Sep 2026 .. 1 Oct 2027
    expect(months(new Date(2026, 8, 12), 385)).toEqual([
      'tishrei', 'cheshvan', 'kislev', 'tevet', 'shevat', 'adar1', 'adar2',
      'nisan', 'iyar', 'sivan', 'tammuz', 'av', 'elul',
    ]);
    // 5788 (regular, 354 days): 2 Oct 2027 .. 20 Sep 2028
    expect(months(new Date(2027, 9, 2), 354)).toEqual([
      'tishrei', 'cheshvan', 'kislev', 'tevet', 'shevat', 'adar',
      'nisan', 'iyar', 'sivan', 'tammuz', 'av', 'elul',
    ]);
  });
});

describe('occasionsInYear', () => {
  it('2026: all holidays, sorted, with correct dates', () => {
    const list = occasionsInYear(2026);
    expect(list.map((o) => o.key)).toEqual([
      'tu-bishvat', 'purim', 'passover', 'mimouna', 'independence-day',
      'shavuot', 'rosh-hashana', 'yom-kippur', 'sukkot', 'hanukkah',
    ]);
    expect(span(find(list, 'tu-bishvat'))).toEqual(['2026-02-02', '2026-02-02']);
    expect(span(find(list, 'purim'))).toEqual(['2026-03-03', '2026-03-03']); // 14 Adar 5786 (regular)
    expect(span(find(list, 'passover'))).toEqual(['2026-04-02', '2026-04-08']);
    expect(span(find(list, 'mimouna'))).toEqual(['2026-04-09', '2026-04-09']);
    expect(span(find(list, 'independence-day'))).toEqual(['2026-04-22', '2026-04-22']); // Wednesday, no shift
    expect(span(find(list, 'shavuot'))).toEqual(['2026-05-22', '2026-05-22']);
    expect(span(find(list, 'rosh-hashana'))).toEqual(['2026-09-12', '2026-09-13']);
    expect(span(find(list, 'yom-kippur'))).toEqual(['2026-09-21', '2026-09-21']);
    expect(span(find(list, 'sukkot'))).toEqual(['2026-09-26', '2026-10-02']);
    expect(span(find(list, 'hanukkah'))).toEqual(['2026-12-05', '2026-12-12']);
  });

  it('2027: Purim is 14 Adar II (23 Mar), not 14 Adar I (21 Feb)', () => {
    const list = occasionsInYear(2027);
    const purims = list.filter((o) => o.key === 'purim');
    expect(purims).toHaveLength(1);
    expect(span(find(purims, 'purim'))).toEqual(['2027-03-23', '2027-03-23']);
    expect(purims.map((o) => ymd(o.start))).not.toContain('2027-02-21');
  });

  it('2027: Passover, Mimouna, Shavuot, High Holidays', () => {
    const list = occasionsInYear(2027);
    expect(span(find(list, 'tu-bishvat'))).toEqual(['2027-01-23', '2027-01-23']);
    expect(span(find(list, 'passover'))).toEqual(['2027-04-22', '2027-04-28']);
    expect(span(find(list, 'mimouna'))).toEqual(['2027-04-29', '2027-04-29']);
    expect(span(find(list, 'independence-day'))).toEqual(['2027-05-12', '2027-05-12']); // Wednesday, no shift
    expect(span(find(list, 'shavuot'))).toEqual(['2027-06-11', '2027-06-11']);
    expect(span(find(list, 'rosh-hashana'))).toEqual(['2027-10-02', '2027-10-03']);
    expect(span(find(list, 'yom-kippur'))).toEqual(['2027-10-11', '2027-10-11']);
    expect(span(find(list, 'sukkot'))).toEqual(['2027-10-16', '2027-10-22']);
  });

  it('Hanukkah 5788 starts 25 Dec 2027 and ends 1 Jan 2028 (crosses civil new year)', () => {
    const h27 = find(occasionsInYear(2027), 'hanukkah');
    expect(span(h27)).toEqual(['2027-12-25', '2028-01-01']);
    // A holiday belongs to the civil year in which its first day falls.
    expect(occasionsInYear(2028).some((o) => o.key === 'hanukkah' && ymd(o.start) === '2027-12-25')).toBe(false);
  });

  it('2028: regular-year Purim is 14 Adar (12 Mar)', () => {
    const list = occasionsInYear(2028);
    expect(span(find(list, 'purim'))).toEqual(['2028-03-12', '2028-03-12']);
    expect(span(find(list, 'tu-bishvat'))).toEqual(['2028-02-12', '2028-02-12']);
    expect(span(find(list, 'passover'))).toEqual(['2028-04-11', '2028-04-17']);
    expect(span(find(list, 'mimouna'))).toEqual(['2028-04-18', '2028-04-18']);
    expect(span(find(list, 'shavuot'))).toEqual(['2028-05-31', '2028-05-31']);
    expect(span(find(list, 'rosh-hashana'))).toEqual(['2028-09-21', '2028-09-22']);
    expect(span(find(list, 'yom-kippur'))).toEqual(['2028-09-30', '2028-09-30']);
    expect(span(find(list, 'sukkot'))).toEqual(['2028-10-05', '2028-10-11']);
    expect(span(find(list, 'hanukkah'))).toEqual(['2028-12-13', '2028-12-20']);
  });

  it('Independence Day: 5 Iyar 5788 is Monday 1 May 2028 and moves to Tuesday 6 Iyar (2 May)', () => {
    expect(new Date(2028, 4, 1).getDay()).toBe(1); // Monday
    expect(toHebrewDate(new Date(2028, 4, 1))).toMatchObject({ month: 'iyar', day: 5 });
    const id = find(occasionsInYear(2028), 'independence-day');
    expect(span(id)).toEqual(['2028-05-02', '2028-05-02']);
    expect(toHebrewDate(id.start)).toMatchObject({ month: 'iyar', day: 6 });
  });

  it('Independence Day: Friday -> Thursday 4 Iyar (2022), Saturday -> Thursday 3 Iyar (2025), Monday -> Tuesday (2024)', () => {
    // 2022: 5 Iyar 5782 = Friday 6 May
    expect(new Date(2022, 4, 6).getDay()).toBe(5);
    const fri = find(occasionsInYear(2022), 'independence-day');
    expect(span(fri)).toEqual(['2022-05-05', '2022-05-05']);
    expect(toHebrewDate(fri.start)).toMatchObject({ month: 'iyar', day: 4 });

    // 2025: 5 Iyar 5785 = Saturday 3 May
    expect(new Date(2025, 4, 3).getDay()).toBe(6);
    const sat = find(occasionsInYear(2025), 'independence-day');
    expect(span(sat)).toEqual(['2025-05-01', '2025-05-01']);
    expect(toHebrewDate(sat.start)).toMatchObject({ month: 'iyar', day: 3 });

    // 2024: 5 Iyar 5784 = Monday 13 May
    expect(new Date(2024, 4, 13).getDay()).toBe(1);
    const mon = find(occasionsInYear(2024), 'independence-day');
    expect(span(mon)).toEqual(['2024-05-14', '2024-05-14']);
  });

  it('yields exactly one occurrence of each of the ten holidays per year', () => {
    for (const year of [2026, 2027, 2028]) {
      const keys = occasionsInYear(year).map((o) => o.key);
      expect(new Set(keys).size).toBe(10);
      expect(keys).toHaveLength(10);
    }
  });

  it('is sorted and start/end are local midnight Dates', () => {
    const list = occasionsInYear(2027);
    const starts = list.map((o) => o.start.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(new Set(starts).size).toBe(starts.length);
    for (const o of list) {
      expect(o.start.getHours()).toBe(0);
      expect(o.start.getMinutes()).toBe(0);
      expect(o.end.getHours()).toBe(0);
      expect(o.end.getTime()).toBeGreaterThanOrEqual(o.start.getTime());
    }
  });
});

describe('upcomingOccasion', () => {
  it('on the exact start day: ongoing with daysUntil 0', () => {
    const o = upcomingOccasion(new Date(2026, 3, 2));
    expect(o).not.toBeNull();
    expect(o?.key).toBe('passover');
    expect(o?.ongoing).toBe(true);
    expect(o?.daysUntil).toBe(0);
    expect(o && span(o)).toEqual(['2026-04-02', '2026-04-08']);
  });

  it('mid-holiday and on the last day: still ongoing', () => {
    expect(upcomingOccasion(new Date(2026, 3, 5))).toMatchObject({ key: 'passover', ongoing: true, daysUntil: 0 });
    expect(upcomingOccasion(new Date(2026, 3, 8))).toMatchObject({ key: 'passover', ongoing: true, daysUntil: 0 });
  });

  it('the day after Passover ends is Mimouna (single day, ongoing)', () => {
    expect(upcomingOccasion(new Date(2026, 3, 9))).toMatchObject({ key: 'mimouna', ongoing: true, daysUntil: 0 });
  });

  it('the day after the end of a holiday returns the next one, not ongoing', () => {
    const o = upcomingOccasion(new Date(2026, 3, 10)); // day after Mimouna
    expect(o).toMatchObject({ key: 'independence-day', ongoing: false, daysUntil: 12 });
    expect(o && ymd(o.start)).toBe('2026-04-22');
  });

  it('a date before a holiday gives whole days until the start', () => {
    expect(upcomingOccasion(new Date(2026, 8, 5))).toMatchObject({ key: 'rosh-hashana', ongoing: false, daysUntil: 7 });
  });

  it('23:59 local counts as the same calendar day', () => {
    expect(upcomingOccasion(new Date(2026, 3, 8, 23, 59))).toMatchObject({ key: 'passover', ongoing: true });
    expect(upcomingOccasion(new Date(2026, 3, 1, 23, 59))).toMatchObject({ key: 'passover', ongoing: false, daysUntil: 1 });
    expect(upcomingOccasion(new Date(2026, 3, 2, 0, 0, 0))).toMatchObject({ key: 'passover', ongoing: true, daysUntil: 0 });
    expect(upcomingOccasion(new Date(2026, 3, 9, 23, 59))).toMatchObject({ key: 'mimouna', ongoing: true });
    expect(upcomingOccasion(new Date(2026, 3, 10, 0, 0))).toMatchObject({ key: 'independence-day', ongoing: false });
  });

  it('horizon cutoff: exactly horizonDays away is included, one more is not', () => {
    const date = new Date(2026, 2, 20); // Passover starts 13 days later
    expect(upcomingOccasion(date, 13)).toMatchObject({ key: 'passover', daysUntil: 13, ongoing: false });
    expect(upcomingOccasion(date, 12)).toBeNull();
  });

  it('default horizon is 60 days', () => {
    expect(upcomingOccasion(new Date(2026, 6, 14))).toMatchObject({ key: 'rosh-hashana', daysUntil: 60 });
    expect(upcomingOccasion(new Date(2026, 6, 13))).toBeNull();
    expect(upcomingOccasion(new Date(2026, 5, 1))).toBeNull();
  });

  it('Hanukkah 5788 crosses the civil new year: 1 Jan 2028 is its last day', () => {
    const o = upcomingOccasion(new Date(2028, 0, 1));
    expect(o).toMatchObject({ key: 'hanukkah', ongoing: true, daysUntil: 0 });
    expect(o && span(o)).toEqual(['2027-12-25', '2028-01-01']);
    expect(upcomingOccasion(new Date(2027, 11, 31, 23, 59))).toMatchObject({ key: 'hanukkah', ongoing: true });
    expect(upcomingOccasion(new Date(2027, 11, 24))).toMatchObject({ key: 'hanukkah', ongoing: false, daysUntil: 1 });
  });

  it('day after Hanukkah ends (2 Jan 2028) points to the next holiday', () => {
    const o = upcomingOccasion(new Date(2028, 0, 2));
    expect(o).toMatchObject({ key: 'tu-bishvat', ongoing: false, daysUntil: 41 });
    expect(o && ymd(o.start)).toBe('2028-02-12');
  });

  it('horizon looks across the civil year boundary (Dec 2026 -> Tu BiShvat Jan 2027)', () => {
    expect(upcomingOccasion(new Date(2026, 11, 13))).toMatchObject({ key: 'tu-bishvat', daysUntil: 41 });
  });

  it('leap-year Purim 2027: 21 Feb (Adar I) is not Purim; Purim is 30 days later', () => {
    const o = upcomingOccasion(new Date(2027, 1, 21));
    expect(o).toMatchObject({ key: 'purim', ongoing: false, daysUntil: 30 });
    expect(o && ymd(o.start)).toBe('2027-03-23');
    expect(upcomingOccasion(new Date(2027, 2, 23))).toMatchObject({ key: 'purim', ongoing: true });
  });

  it('regular-year Purim 2028 on 12 Mar', () => {
    expect(upcomingOccasion(new Date(2028, 2, 12))).toMatchObject({ key: 'purim', ongoing: true });
  });

  it('Independence Day 2028 is Tuesday 2 May (not Monday 1 May)', () => {
    expect(upcomingOccasion(new Date(2028, 4, 1))).toMatchObject({ key: 'independence-day', ongoing: false, daysUntil: 1 });
    expect(upcomingOccasion(new Date(2028, 4, 2))).toMatchObject({ key: 'independence-day', ongoing: true });
  });

  it('is fast (well under 50 ms per call)', () => {
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) upcomingOccasion(new Date(2027, i * 2, 10));
    const perCall = (performance.now() - t0) / 5;
    expect(perCall).toBeLessThan(50);
  });
});
