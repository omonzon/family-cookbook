import { describe, expect, it } from 'vitest';
import { parseDurations } from './parseDurations';
import { at } from './test-helpers';

/** Parse text that must hold exactly one duration; return it with the matched slice of the original. */
function one(text: string) {
  const found = parseDurations(text);
  expect(found, `expected exactly one duration in: ${text}`).toHaveLength(1);
  const d = at(found, 0);
  return { seconds: d.seconds, label: d.label, slice: text.slice(d.start, d.end) };
}

describe('parseDurations: Hebrew minutes', () => {
  it.each([
    ['אופים 40 דקות עד להזהבה', '40 דקות', 2400, '40 דק׳'],
    ['40 דק׳', '40 דק׳', 2400, '40 דק׳'],
    ["40 דק'", "40 דק'", 2400, '40 דק׳'],
    ['40 דק', '40 דק', 2400, '40 דק׳'],
    ['להשאיר 5 דקות.', '5 דקות', 300, '5 דק׳'],
    ['40דקות', '40דקות', 2400, '40 דק׳'],
    ['כ-40 דקות', 'כ-40 דקות', 2400, '40 דק׳'],
    ['כ־40 דקות', 'כ־40 דקות', 2400, '40 דק׳'],
    ['מבשלים כ 40 דקות', 'כ 40 דקות', 2400, '40 דק׳'],
    ['ל-10 דקות', '10 דקות', 600, '10 דק׳'],
    ['דקה', 'דקה', 60, 'דקה'],
    ['לערבב דקה אחת', 'דקה אחת', 60, 'דקה'],
    ['דקה וחצי', 'דקה וחצי', 90, 'דקה וחצי'],
    ['שתי דקות', 'שתי דקות', 120, '2 דק׳'],
    ['5 דקות וחצי', '5 דקות וחצי', 330, '5:30 דק׳'],
    ['חצי דקה', 'חצי דקה', 30, '30 שנ׳'],
    ['1.5 דקות', '1.5 דקות', 90, 'דקה וחצי'],
  ])('%s', (text, slice, seconds, label) => {
    expect(one(text)).toEqual({ seconds, label, slice });
  });
});

describe('parseDurations: ranges use the upper bound', () => {
  it.each([
    ['40-45 דקות', '40-45 דקות', 2700, '40–45 דק׳'],
    ['40–45 דקות', '40–45 דקות', 2700, '40–45 דק׳'],
    ['40 - 45 דקות', '40 - 45 דקות', 2700, '40–45 דק׳'],
    ['כ-40-45 דקות', 'כ-40-45 דקות', 2700, '40–45 דק׳'],
    ['40 עד 45 דקות', '40 עד 45 דקות', 2700, '40–45 דק׳'],
    ['2-3 שעות', '2-3 שעות', 10800, '2–3 שע׳'],
    ['10 to 15 minutes', '10 to 15 minutes', 900, '10–15 דק׳'],
    ['10-15 min', '10-15 min', 900, '10–15 דק׳'],
  ])('%s', (text, slice, seconds, label) => {
    expect(one(text)).toEqual({ seconds, label, slice });
  });
});

describe('parseDurations: Hebrew hours', () => {
  it.each([
    ['חצי שעה', 'חצי שעה', 1800, 'חצי שעה'],
    ['כחצי שעה', 'כחצי שעה', 1800, 'חצי שעה'],
    ['רבע שעה', 'רבע שעה', 900, 'רבע שעה'],
    ['שלושת רבעי שעה', 'שלושת רבעי שעה', 2700, '45 דק׳'],
    ['שעה', 'שעה', 3600, 'שעה'],
    ['שעה אחת', 'שעה אחת', 3600, 'שעה'],
    ['שעה וחצי', 'שעה וחצי', 5400, 'שעה וחצי'],
    ['שעה ורבע', 'שעה ורבע', 4500, 'שעה ורבע'],
    ['שעתיים', 'שעתיים', 7200, 'שעתיים'],
    ['שעתיים וחצי', 'שעתיים וחצי', 9000, 'שעתיים וחצי'],
    ['3 שעות', '3 שעות', 10800, '3 שע׳'],
    ['שלוש שעות', 'שלוש שעות', 10800, '3 שע׳'],
    ['3 שעות וחצי', '3 שעות וחצי', 12600, '3:30 שע׳'],
    ['שלוש שעות וחצי', 'שלוש שעות וחצי', 12600, '3:30 שע׳'],
    ['2 שע׳', '2 שע׳', 7200, 'שעתיים'],
    ['1.5 שעות', '1.5 שעות', 5400, 'שעה וחצי'],
    ['1,5 שעות', '1,5 שעות', 5400, 'שעה וחצי'],
    ['שעה ו-20 דקות', 'שעה ו-20 דקות', 4800, '1:20 שע׳'],
    ['שעה ועשרים דקות', 'שעה ועשרים דקות', 4800, '1:20 שע׳'],
    ['שעתיים ועשרים דקות', 'שעתיים ועשרים דקות', 8400, '2:20 שע׳'],
    ['שעה ו־45 דקות', 'שעה ו־45 דקות', 6300, '1:45 שע׳'],
    ['5 דקות ו-30 שניות', '5 דקות ו-30 שניות', 330, '5:30 דק׳'],
    ['שעה 20 דקות', 'שעה 20 דקות', 4800, '1:20 שע׳'],
    ['30 שניות', '30 שניות', 30, '30 שנ׳'],
  ])('%s', (text, slice, seconds, label) => {
    expect(one(text)).toEqual({ seconds, label, slice });
  });
});

describe('parseDurations: Hebrew number words', () => {
  it.each([
    ['שתי דקות', 120],
    ['שלוש דקות', 180],
    ['שלושה דקות', 180],
    ['ארבע דקות', 240],
    ['חמש דקות', 300],
    ['שש דקות', 360],
    ['שבע דקות', 420],
    ['שמונה דקות', 480],
    ['תשע דקות', 540],
    ['עשר דקות', 600],
    ['אחת עשרה דקות', 660],
    ['שתים עשרה דקות', 720],
    ['חמש עשרה דקות', 900],
    ['עשרים דקות', 1200],
    ['עשרים וחמש דקות', 1500],
    ['עשרים ושתיים דקות', 1320],
    ['עשרים ו-חמש דקות', 1500],
    ['שלושים דקות', 1800],
    ['שלושים וחמש דקות', 2100],
    ['ארבעים דקות', 2400],
    ['ארבעים וחמש דקות', 2700],
    ['חמישים דקות', 3000],
    ['שישים דקות', 3600],
    ['חמש שעות', 18000],
    ['שתים עשרה שעות', 43200],
    ['עשרים שניות', 20],
    ['ארבעים וחמש שניות', 45],
    ['עשר עד חמש עשרה דקות', 900],
  ])('%s', (text, seconds) => {
    const r = one(text);
    expect(r.seconds).toBe(seconds);
    expect(r.slice).toBe(text);
  });
});

describe('parseDurations: English', () => {
  it.each([
    ['Bake for 40 minutes until golden', '40 minutes', 2400, '40 דק׳'],
    ['40 min', '40 min', 2400, '40 דק׳'],
    ['40 mins.', '40 mins', 2400, '40 דק׳'],
    ['1 minute', '1 minute', 60, 'דקה'],
    ['a minute', 'a minute', 60, 'דקה'],
    ['1 hour', '1 hour', 3600, 'שעה'],
    ['2 hours', '2 hours', 7200, 'שעתיים'],
    ['1.5 hours', '1.5 hours', 5400, 'שעה וחצי'],
    ['1 1/2 hours', '1 1/2 hours', 5400, 'שעה וחצי'],
    ['1½ hours', '1½ hours', 5400, 'שעה וחצי'],
    ['an hour', 'an hour', 3600, 'שעה'],
    ['an hour and a half', 'an hour and a half', 5400, 'שעה וחצי'],
    ['half an hour', 'half an hour', 1800, 'חצי שעה'],
    ['half hour', 'half hour', 1800, 'חצי שעה'],
    ['a quarter of an hour', 'a quarter of an hour', 900, 'רבע שעה'],
    ['90 seconds', '90 seconds', 90, '90 שנ׳'],
    ['30 sec', '30 sec', 30, '30 שנ׳'],
    ['1 hour 20 minutes', '1 hour 20 minutes', 4800, '1:20 שע׳'],
    ['1 hour and 20 minutes', '1 hour and 20 minutes', 4800, '1:20 שע׳'],
    ['1 hr 30 min', '1 hr 30 min', 5400, 'שעה וחצי'],
    ['10 to 15 minutes', '10 to 15 minutes', 900, '10–15 דק׳'],
    ['a 40-minute bake', '40-minute', 2400, '40 דק׳'],
    ['BAKE 40 MINUTES', '40 MINUTES', 2400, '40 דק׳'],
    ['five minutes', 'five minutes', 300, '5 דק׳'],
  ])('%s', (text, slice, seconds, label) => {
    expect(one(text)).toEqual({ seconds, label, slice });
  });
});

describe('parseDurations: niqqud', () => {
  it('matches vowelled unit words and keeps spans in the original text', () => {
    const text = 'אוֹפִים 40 דַּקּוֹת בַּתַּנּוּר';
    const r = one(text);
    expect(r.seconds).toBe(2400);
    expect(r.slice).toBe('40 דַּקּוֹת');
  });

  it('matches vowelled number words and half-hours', () => {
    expect(one('שְׁתֵּי דַּקּוֹת')).toMatchObject({ seconds: 120, slice: 'שְׁתֵּי דַּקּוֹת' });
    expect(one('חֲצִי שָׁעָה')).toMatchObject({ seconds: 1800, slice: 'חֲצִי שָׁעָה' });
    expect(one('שָׁעָה וָחֵצִי')).toMatchObject({ seconds: 5400, slice: 'שָׁעָה וָחֵצִי' });
  });

  it('includes trailing niqqud of the last letter', () => {
    const text = 'שעה ו-20 דקותֿ ואז'; // U+05BF rafe on the last letter
    expect(one(text).slice).toBe('שעה ו-20 דקותֿ');
  });

  it('handles presentation-form letters (precomposed dagesh)', () => {
    // U+FB33 is a precomposed dalet with dagesh
    const text = '40 דּקות';
    expect(one(text)).toMatchObject({ seconds: 2400 });
  });

  it('ignores bidi marks between number and unit', () => {
    const text = '40‏ דקות';
    expect(one(text)).toMatchObject({ seconds: 2400, slice: text });
  });
});

describe('parseDurations: things that are not timers', () => {
  it.each([
    'להשרות ללילה',
    'מחזירים למקרר לילה שלם',
    'מחממים תנור ל-180 מעלות',
    '180 מעלות',
    '2 כוסות קמח',
    '1/2 כפית מלח',
    'המתכון נכתב בשנת 2024',
    'השעה 18:00',
    'בשעה טובה',
    'שעות הפתיחה',
    'הדקה האחרונה',
    'דקות ספורות',
    'דקל וזיתים',
    'מבשלים עד שמגיעים לרוטב סמיך',
    '0 דקות',
    '',
    '   ',
    '\n\n',
    'שנייה',
    'הפעם השנייה',
  ])('skips %j', (text) => {
    expect(parseDurations(text)).toEqual([]);
  });

  it('does not take the "half" of a quantity noun', () => {
    const text = 'מבשלים 20 דקות וחצי כוס מים';
    expect(one(text)).toMatchObject({ seconds: 1200, slice: '20 דקות' });
  });

  it('skips absurd amounts', () => {
    expect(parseDurations('1000 שעות')).toEqual([]);
  });

  it('keeps the timer when a temperature sits next to it', () => {
    const text = 'מחממים ל-180 מעלות ואופים 40 דקות';
    expect(one(text)).toMatchObject({ seconds: 2400, slice: '40 דקות' });
  });
});

describe('parseDurations: several in one text', () => {
  it('returns spans in order with correct indexes', () => {
    const text = 'אופים 40 דקות, מקררים 10 דקות ואז שעה במקרר.';
    const found = parseDurations(text);
    expect(found.map((d) => text.slice(d.start, d.end))).toEqual(['40 דקות', '10 דקות', 'שעה']);
    expect(found.map((d) => d.seconds)).toEqual([2400, 600, 3600]);
    expect(found.map((d) => d.start)).toEqual([...found.map((d) => d.start)].sort((a, b) => a - b));
  });

  it('does not merge durations separated by punctuation or a new line', () => {
    expect(parseDurations('מבשלים שעה. 20 דקות לקרר').map((d) => d.seconds)).toEqual([3600, 1200]);
    expect(parseDurations('שעה\n20 דקות').map((d) => d.seconds)).toEqual([3600, 1200]);
    expect(parseDurations('שעה, 20 דקות').map((d) => d.seconds)).toEqual([3600, 1200]);
  });

  it('does not merge equal or larger units', () => {
    expect(parseDurations('10 דקות 20 דקות').map((d) => d.seconds)).toEqual([600, 1200]);
    expect(parseDurations('20 דקות ושעה').map((d) => d.seconds)).toEqual([1200, 3600]);
  });

  it('a standalone leading "ו" is not part of the span', () => {
    const text = 'ואז ו-20 דקות';
    expect(one(text).slice).toBe('20 דקות');
  });
});

describe('parseDurations: robustness', () => {
  it('handles very long input without blowing up', () => {
    const filler = 'ערבבו היטב את הבצק והניחו בצד. '.repeat(5000);
    const text = filler + 'אופים 40 דקות ' + filler;
    const t0 = Date.now();
    const r = parseDurations(text);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r).toHaveLength(1);
    expect(text.slice(at(r, 0).start, at(r, 0).end)).toBe('40 דקות');
  });

  it('survives pathological digit and space runs', () => {
    const t0 = Date.now();
    expect(parseDurations('9'.repeat(100000))).toEqual([]);
    expect(parseDurations('1 '.repeat(50000))).toEqual([]);
    expect(parseDurations('שעה '.repeat(3000)).length).toBe(3000);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('is not stateful between calls', () => {
    expect(parseDurations('40 דקות')).toEqual(parseDurations('40 דקות'));
  });

  it('never returns overlapping spans', () => {
    const text = 'שעה וחצי חצי שעה רבע שעה שעתיים ועשרים דקות 3 שעות 5 דקות ו-30 שניות';
    const found = parseDurations(text);
    for (let i = 1; i < found.length; i++) {
      expect(at(found, i).start).toBeGreaterThanOrEqual(at(found, i - 1).end);
    }
  });
});
