import { describe, expect, it } from 'vitest';
import { labelKey } from '../model/normalize';
import type { OptionItem } from '../model/options';
import { LIMITS } from '../model/recipe';
import { parseIngredientLines } from './parseIngredientLines';

// The family's unit list, with generated ids (never literals like 'cup'), as the options hook returns it.
const unit = (id: string, label: string, systemKey: string | null, archived = false): OptionItem => ({ id, label, normLabel: labelKey(label), order: 1000, systemKey, archived });
const U = {
  cup: unit('uCup7Kq2Lm9XaB', 'כוס', 'cup'),
  tbsp: unit('uTbs3Wn8Rv5YcD', 'כף', 'tbsp'),
  tsp: unit('uTsp9Hj4Zx1QeF', 'כפית', 'tsp'),
  g: unit('uGrm2Bt6Np7LgH', 'גרם', 'g'),
  kg: unit('uKgx5Mc3Sd8VjK', 'ק״ג', 'kg'),
  ml: unit('uMlx8Fy1Tr4WnL', 'מ״ל', 'ml'),
  clove: unit('uClv6Pq9Ah2UmN', 'שן', 'clove'),
  pinch: unit('uPnc4Gk7Ev3ZoP', 'קורט', 'pinch'),
  toTaste: unit('uTst1Ds5Jb8XrQ', 'לפי הטעם', 'to-taste'),
  // A unit the family added itself: no systemKey.
  handful: unit('uHnd0Lw6Cf9TsR', 'חופן', null),
  // Archived units are not offered, so a line never picks one.
  gone: unit('uOld3Yh7Kn2BtS', 'מנה', null, true),
};
const UNITS = Object.values(U);

type Row = [line: string, qtyText: string, unitId: string | null, name: string, note: string];
const ROWS: Row[] = [
  ['2 כוסות קמח', '2', U.cup.id, 'קמח', ''],
  ['½ כפית מלח', '½', U.tsp.id, 'מלח', ''],
  ['כף שמן זית (לטיגון)', '', U.tbsp.id, 'שמן זית', 'לטיגון'],
  ['מלח ופלפל, לפי הטעם', '', null, 'מלח ופלפל', 'לפי הטעם'],
  ['* 6 ביצים', '6', null, 'ביצים', ''],
  ['1. 240 מ״ל חלב', '240', U.ml.id, 'חלב', ''],
  ['1–2 כפיות צ׳ילי', '1', U.tsp.id, 'צ׳ילי', '1–2'],
  ['200g butter', '200', U.g.id, 'butter', ''],
  ['1 1/2 כוסות סוכר', '1½', U.cup.id, 'סוכר', ''],
  ['1/4 כוס שמן קנולה', '¼', U.cup.id, 'שמן קנולה', ''],
  ['1.5 ק״ג תפוחי אדמה', '1½', U.kg.id, 'תפוחי אדמה', ''], // shown the way the form shows a loaded recipe (qtyToText)
  ['1,5 ליטר מים', '1½', null, 'ליטר מים', ''], // no litre unit in this family: the word stays in the name
  ['1,250 גרם שוקולד מריר', '1250', U.g.id, 'שוקולד מריר', ''],
  ['- 3 שיני שום', '3', U.clove.id, 'שום', ''],
  ['• קורט מלח', '', U.pinch.id, 'מלח', ''],
  ['– 2 חופן אגוזים', '2', U.handful.id, 'אגוזים', ''],
  ['3) בצל גדול', '', null, 'בצל גדול', ''],
  ['2 cups flour', '2', U.cup.id, 'flour', ''],
  ['3 Tbsp. olive oil', '3', U.tbsp.id, 'olive oil', ''],
  ['2 כוסות קמח (מנופה) (לבצק)', '2', U.cup.id, 'קמח', 'מנופה, לבצק'],
  ['2 כוסות (480 מ״ל) חלב', '2', U.cup.id, 'חלב', '480 מ״ל'],
  ['  *  2 כפות סוכר חום,   מנופה  ', '2', U.tbsp.id, 'סוכר חום', 'מנופה'],
  ['5 גרם Parmesan מגורד', '5', U.g.id, 'Parmesan מגורד', ''],
  ['2 כוסות', '2', null, 'כוסות', ''], // nothing but a unit after the quantity: it is the name
  ['Tahini - 2 tbsp', '', null, 'Tahini - 2 tbsp', ''], // no leading quantity: all name
  ['1000000 כוסות קמח', '', null, '1000000 כוסות קמח', ''], // not a quantity the model accepts: all name
  ['2 מנה אורז', '2', null, 'מנה אורז', ''], // an archived unit is not matched
  ['לפי הטעם מלח', '', U.toTaste.id, 'מלח', ''],
  ['כַּף דבש', '', U.tbsp.id, 'דבש', ''], // niqqud in the line still matches the unit
];

describe('parseIngredientLines: one line per ingredient', () => {
  it.each(ROWS)('%j', (line, qtyText, unitId, name, note) => {
    const parsed = parseIngredientLines(line, UNITS);
    expect(parsed.dropped).toBe(0);
    expect(parsed.groups).toHaveLength(1);
    const [only, ...rest] = parsed.groups[0]?.items ?? [];
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ qtyText, unitId, name, note });
    expect(only?.id).toMatch(/^[A-Za-z0-9]{12}$/);
  });

  it('skips empty, blank, punctuation-only and quantity-only lines', () => {
    const text = ['', '   ', '!!! ... ---', '* ', '2', '½', '1.', 'קמח'].join('\n');
    const items = parseIngredientLines(text, UNITS).groups.flatMap((g) => g.items);
    expect(items.map((i) => i.name)).toEqual(['קמח']);
  });

  it('cuts a 300-character line to the name limit, and a long note to the note limit', () => {
    const long = 'בצל ירוק קצוץ דק '.repeat(20).trim(); // about 340 characters
    expect(long.length).toBeGreaterThan(300);
    const [a] = parseIngredientLines(`2 יחידות ${long}`, UNITS).groups[0]?.items ?? [];
    expect(a?.name.length).toBeLessThanOrEqual(LIMITS.ingredientName);
    const [b] = parseIngredientLines(`בצל, ${long}`, UNITS).groups[0]?.items ?? [];
    expect(b?.note.length).toBeLessThanOrEqual(LIMITS.ingredientNote);
    expect(b?.name).toBe('בצל');
  });

  it('keeps Windows line endings and a trailing newline harmless', () => {
    const items = parseIngredientLines('2 ביצים\r\n1 כוס חלב\r\n', UNITS).groups.flatMap((g) => g.items);
    expect(items.map((i) => i.name)).toEqual(['ביצים', 'חלב']);
  });

  it('gives every item its own generated id', () => {
    const items = parseIngredientLines(Array.from({ length: 40 }, (_, i) => `${i + 1} כוסות קמח`).join('\n'), UNITS).groups.flatMap((g) => g.items);
    expect(new Set(items.map((i) => i.id)).size).toBe(40);
  });

  it('works with no units at all', () => {
    const [a] = parseIngredientLines('2 כוסות קמח', []).groups[0]?.items ?? [];
    expect(a).toMatchObject({ qtyText: '2', unitId: null, name: 'כוסות קמח' });
  });
});

describe('parseIngredientLines: groups and limits', () => {
  it('a line ending with ":" starts a group; lines before it stay untitled', () => {
    const text = ['2 כוסות קמח', '1 ביצה', 'לרוטב:', '3 כפות סויה', 'לקישוט:', 'פטרוזיליה', 'כוסברה'].join('\n');
    const { groups } = parseIngredientLines(text, UNITS);
    expect(groups.map((g) => [g.title, g.items.map((i) => i.name)])).toEqual([
      [null, ['קמח', 'ביצה']],
      ['לרוטב', ['סויה']],
      ['לקישוט', ['פטרוזיליה', 'כוסברה']],
    ]);
  });

  it('a heading first leaves no untitled group, and a heading with no lines under it is dropped', () => {
    const { groups } = parseIngredientLines(['לבצק:', '2 כוסות קמח', 'לריקון:', 'למילוי:', '1 בצל'].join('\n'), UNITS);
    expect(groups.map((g) => g.title)).toEqual(['לבצק', 'למילוי']);
  });

  it('a heading is cut to the group title limit', () => {
    const { groups } = parseIngredientLines(`${'כותרת ארוכה מאוד '.repeat(10)}:\n1 בצל`, UNITS);
    expect(groups[0]?.title?.length).toBeLessThanOrEqual(LIMITS.groupTitle);
  });

  it('caps at the item limit and says how many were left out', () => {
    const text = Array.from({ length: 130 }, (_, i) => `${i + 1} גרם מצרך ${i + 1}`).join('\n');
    const full = parseIngredientLines(text, UNITS);
    expect(full.groups.flatMap((g) => g.items)).toHaveLength(LIMITS.ingredients);
    expect(full.dropped).toBe(30);
    const room = parseIngredientLines(text, UNITS, 3);
    expect(room.groups.flatMap((g) => g.items)).toHaveLength(3);
    expect(room.dropped).toBe(127);
    expect(parseIngredientLines(text, UNITS, 0).groups).toEqual([]);
  });
});

// Built from code points (the Write tool turns escaped invisible characters into the real ones).
const mark = (...cps: number[]) => cps.map((c) => String.fromCodePoint(c)).join('');
const RLM = mark(0x200f);
const LRM = mark(0x200e);
const BOM = mark(0xfeff);

describe('parseIngredientLines: text pasted from a phone or a web page', () => {
  it('direction marks and a byte-order mark around or inside a line do not change what it says', () => {
    const lines = [
      `${RLM}2 כוסות קמח`,
      `${LRM}${RLM}½ כפית מלח`,
      `${BOM}1. 240 מ״ל חלב`,
      `${mark(0x202e)}200g${mark(0x202c)} butter`,
      `${mark(0x2067)}כף שמן זית (לטיגון)${mark(0x2069)}`,
      `${RLM}לרוטב:`,
      `3 ${RLM}ביצים`,
    ];
    const { groups } = parseIngredientLines(lines.join('\n'), UNITS);
    expect(groups.map((g) => [g.title, g.items.map((i) => [i.qtyText, i.unitId, i.name, i.note])])).toEqual([
      [null, [['2', U.cup.id, 'קמח', ''], ['½', U.tsp.id, 'מלח', ''], ['240', U.ml.id, 'חלב', ''], ['200', U.g.id, 'butter', ''], ['', U.tbsp.id, 'שמן זית', 'לטיגון']]],
      ['לרוטב', [['3', null, 'ביצים', '']]],
    ]);
    expect(JSON.stringify(groups)).not.toMatch(new RegExp(`[${LRM}${RLM}${BOM}]`));
  });

  it('a very long line is read in a moment (no regex that backtracks over it)', () => {
    for (const long of ['א'.repeat(20_000), `${'ב '.repeat(10_000)}`, `${'('.repeat(10_000)}`, `1${' '.repeat(19_000)}x`, `${'שמן, '.repeat(4000)}`]) {
      const t0 = performance.now();
      const { groups } = parseIngredientLines(long, UNITS);
      expect(performance.now() - t0, `${long.slice(0, 8)}…`).toBeLessThan(250);
      for (const item of groups.flatMap((g) => g.items)) {
        expect(item.name.length).toBeLessThanOrEqual(LIMITS.ingredientName);
        expect(item.note.length).toBeLessThanOrEqual(LIMITS.ingredientNote);
      }
    }
  });

  it('reads at most 20 000 characters of a text, and 400 of a line', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `${i + 1} גרם מצרך מספר ${i + 1} עם תיאור ארוך יותר`);
    const big = lines.join('\n');
    expect(big.length).toBeGreaterThan(150_000);
    const parsed = parseIngredientLines(big, UNITS, 5000);
    // Only what fits in the first 20 000 characters was looked at (about 20 000 / 45 lines).
    const count = parsed.groups.flatMap((g) => g.items).length;
    expect(count).toBeLessThan(500);
    expect(count).toBeGreaterThan(300);
    const tail = `קמח (${'א'.repeat(300)}) ${'ב'.repeat(300)}`;
    const [row] = parseIngredientLines(`2 ${tail}`, UNITS).groups.flatMap((g) => g.items);
    expect(row?.name.length).toBeLessThanOrEqual(LIMITS.ingredientName);
  });

  it('a heading is a line with a letter that ends with ":" (or the full-width one) and has no other colon', () => {
    const { groups } = parseIngredientLines(['לבצק：', '2 כוסות קמח', 'יחס: 1:2:', '1 ביצה', '12:', 'סוס:'].join('\n'), UNITS);
    // "יחס: 1:2:" has another colon, so it is an ordinary line; "12:" has no letter and is skipped; "סוס:" is a heading with nothing under it.
    expect(groups.map((g) => [g.title, g.items.map((i) => i.name)])).toEqual([['לבצק', ['קמח', 'יחס: 1:2:', 'ביצה']]]);
  });
});
