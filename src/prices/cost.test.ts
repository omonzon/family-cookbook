import { describe, expect, it } from 'vitest';
import { seedItems, type OptionItem } from '../model/options';
import type { ShoppingItem } from '../shopping/merge';
import { chainRows, costList, formatIls, type StoreCost } from './cost';
import { parsePriceFile, type PriceFile } from './contract';
import { fixturePriceFile } from './fixtures';

// The pure core of the price comparison: a shopping list against one store's items. Units come from the
// family's list by generated id and systemKey (never by label); prices are whole agorot, summed after rounding.

const UNITS = seedItems('unit').map((s, i): OptionItem => ({ id: `u_${(i * 7919 + 4242).toString(36)}k${i}`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
const unit = (key: string | null) => (key ? (UNITS.find((x) => x.systemKey === key)?.id ?? 'u_missing') : null);
let n = 0;
const item = (name: string, qty: number | null, key: string | null): ShoppingItem => ({
  id: `it${++n}e2eZq${'x'.repeat(5)}`,
  name,
  qty,
  unitId: unit(key),
  aisleId: null,
  fromRecipeIds: [],
  checked: false,
  addedBy: 'uPriceTest00000001',
});

const file = (chain: string, store: string): PriceFile => {
  const f = parsePriceFile(fixturePriceFile(chain, store), { chain, store });
  if (!f) throw new Error('fixture must parse');
  return f;
};
const SHUFERSAL = file('shufersal', '001').items;
const VICTORY = file('victory', '17').items;

const one = (it: ShoppingItem, items = SHUFERSAL) => costList([it], UNITS, items).lines[0];

describe('a packaged item: whole packs, rounded up, times the pack price', () => {
  it('1.5 kg of flour is two 1 kg bags', () => {
    expect(one(item('קמח', 1.5, 'kg'))).toMatchObject({ status: 'priced', agorot: 1180, packs: 2, basis: 'packs', product: 'קמח לבן אלומה 1 ק"ג' });
  });
  it('1.2 cups of sugar (about 240 g) is one 1 kg bag', () => {
    expect(one(item('סוכר', 1.2, 'cup'))).toMatchObject({ agorot: 690, packs: 1 });
  });
  it('exactly one pack is one pack; a hair over is two', () => {
    expect(one(item('קמח', 1000, 'g'))).toMatchObject({ agorot: 590, packs: 1 });
    expect(one(item('קמח', 1001, 'g'))).toMatchObject({ agorot: 1180, packs: 2 });
  });
  it('kilogram is not read as gram: 1 ק"ג of rice is one 1 kg pack, not a thousandth of one', () => {
    expect(one(item('אורז', 1, 'kg'))).toMatchObject({ agorot: 1290, packs: 1 });
    expect(one(item('אורז', 1, 'g'))).toMatchObject({ agorot: 1290, packs: 1 });
    expect(one(item('אורז', 3, 'kg'))).toMatchObject({ agorot: 3870, packs: 3 });
  });
  it('eggs by count: 7 and 13 are one and two trays of 12', () => {
    expect(one(item('ביצים', 7, 'piece'))).toMatchObject({ agorot: 1790, packs: 1 });
    expect(one(item('ביצים', 13, 'piece'))).toMatchObject({ agorot: 3580, packs: 2 });
    expect(one(item('ביצים', 6, null))).toMatchObject({ agorot: 1790 });
  });
  it('milk from cups and from litres', () => {
    expect(one(item('חלב', 3, 'cup'))).toMatchObject({ agorot: 690, packs: 1 });
    expect(one(item('חלב', 2.5, 'l'))).toMatchObject({ agorot: 2070, packs: 3 });
  });
  it('butter in 200 g packs: 250 g is two', () => {
    expect(one(item('חמאה', 250, 'g'))).toMatchObject({ agorot: 1900, packs: 2 });
  });
});

describe('a weighted item: the needed kilos times the price per kilo', () => {
  it('by weight', () => {
    expect(one(item('עגבניות', 0.5, 'kg'))).toMatchObject({ status: 'priced', agorot: 395, basis: 'weight', packs: null, estimated: false });
    expect(one(item('עגבניות', 1.2, 'kg'))).toMatchObject({ agorot: 948 });
  });
  it('by count it uses a typical weight per piece and says it is an estimate', () => {
    expect(one(item('בצלים', 4, 'piece'))).toMatchObject({ agorot: 235, estimated: true }); // 480 g x 4.90
    expect(one(item('לימון', 3, 'piece'))).toMatchObject({ agorot: 387, estimated: true }); // 300 g x 12.90
    expect(one(item('לימון', 2, null))).toMatchObject({ agorot: 258, estimated: true });
  });
  it('a count of produce the app knows no weight for has no price', () => {
    const leek = { leek: { name: 'כרישה', price: 9.9, unit: 'kg' as const, unitPrice: 9.9, size: null, sizeUnit: null, weighted: true } };
    expect(one(item('כרישה', 2, 'piece'), leek)).toMatchObject({ status: 'none', reason: 'no-conversion' });
    expect(one(item('כרישה', 0.5, 'kg'), leek)).toMatchObject({ status: 'priced', agorot: 495 });
  });
});

describe('items with no price are listed and not counted', () => {
  it('a name the dictionary does not know', () => {
    expect(one(item('נייר אפייה', 1, 'piece'))).toMatchObject({ status: 'none', reason: 'unknown' });
    expect(one(item('', 1, 'piece'))).toMatchObject({ status: 'none', reason: 'unknown' });
  });
  it('an ingredient the store does not carry', () => {
    expect(one(item('טחינה', 1, 'cup'), VICTORY)).toMatchObject({ status: 'none', reason: 'not-sold' });
    expect(one(item('שמן זית', 1, 'cup'))).toMatchObject({ status: 'none', reason: 'not-sold' });
  });
  it('no amount, or an amount that cannot become the pack measure', () => {
    expect(one(item('קמח', null, null))).toMatchObject({ status: 'none', reason: 'no-amount' });
    expect(one(item('קמח', 0, 'g'))).toMatchObject({ status: 'none', reason: 'no-amount' });
    expect(one(item('קמח', 2, 'piece'))).toMatchObject({ status: 'none', reason: 'no-conversion' });
    expect(one(item('סוכר', 2, 'clove'))).toMatchObject({ status: 'none', reason: 'no-conversion' });
    expect(one(item('ביצים', 100, 'g'))).toMatchObject({ status: 'none', reason: 'no-conversion' });
  });
  it('a cooked, canned or squeezed form is not the product the price is for', () => {
    for (const name of ['אורז מבושל', 'חומוס שימורים', 'מיץ לימון מבקבוק', 'לימון כבוש', 'עגבניות מרוסקות']) {
      expect(one(item(name, 1, 'cup')), name).toMatchObject({ status: 'none', reason: 'other-form' });
    }
  });
  it('a unit id the family no longer has', () => {
    expect(costList([{ ...item('קמח', 1, 'kg'), unitId: 'u_gone99' }], UNITS, SHUFERSAL).lines[0]).toMatchObject({ status: 'none' });
  });
});

describe('without a pack size: the amount times the unit price', () => {
  const noSize = { oil: { name: 'שמן קנולה', price: 12.9, unit: 'l' as const, unitPrice: 12.9, size: null, sizeUnit: null, weighted: false } };
  it('per litre, per kilo and per piece', () => {
    expect(one(item('שמן', 500, 'ml'), noSize)).toMatchObject({ agorot: 645, basis: 'unit', packs: null });
    expect(one(item('שמן', 2, 'cup'), noSize)).toMatchObject({ agorot: 619 }); // 480 ml x 12.90
    const each = { egg: { name: 'ביצה', price: 1.5, unit: 'each' as const, unitPrice: 1.5, size: null, sizeUnit: null, weighted: false } };
    expect(one(item('ביצים', 7, 'piece'), each)).toMatchObject({ agorot: 1050 });
    const kg = { flour: { name: 'קמח בתפזורת', price: 4.5, unit: 'kg' as const, unitPrice: 4.5, size: null, sizeUnit: null, weighted: false } };
    expect(one(item('קמח', 300, 'g'), kg)).toMatchObject({ agorot: 135 });
  });
});

describe('the total and "found X of Y"', () => {
  const list = [item('קמח', 1.5, 'kg'), item('ביצים', 7, 'piece'), item('חמאה', 250, 'g'), item('טחינה', 1, 'cup'), item('נייר אפייה', 1, 'piece'), item('לימון', 3, 'piece')];
  it('sums whole agorot of the priced items only', () => {
    const c = costList(list, UNITS, SHUFERSAL);
    expect(c.found).toBe(5);
    expect(c.wanted).toBe(6);
    expect(c.totalAgorot).toBe(1180 + 1790 + 1900 + 2200 + 387);
    expect(c.missing.map((m) => m.name)).toEqual(['נייר אפייה']);
  });
  it('a chain that does not carry two items finds fewer', () => {
    const c = costList(list, UNITS, VICTORY);
    expect(c.found).toBe(4);
    expect(c.missing.map((m) => m.name)).toEqual(['טחינה', 'נייר אפייה']);
  });
  it('an empty list is zero of zero; a list nothing of which is priced is zero of Y', () => {
    expect(costList([], UNITS, SHUFERSAL)).toMatchObject({ found: 0, wanted: 0, totalAgorot: 0 });
    expect(costList([item('נייר אפייה', 1, null)], UNITS, SHUFERSAL)).toMatchObject({ found: 0, wanted: 1, totalAgorot: 0 });
  });
  it('rounding is per item, so the total is exactly the sum of what is shown', () => {
    const three = Array.from({ length: 3 }, () => item('בצלים', 1, 'piece')); // 0.12 kg x 4.90 = 0.588 -> 0.59 each
    const c = costList(three, UNITS, SHUFERSAL);
    expect(c.lines.map((l) => (l.status === 'priced' ? l.agorot : 0))).toEqual([59, 59, 59]);
    expect(c.totalAgorot).toBe(177);
  });
  it('long Hebrew and RTL item names still map, a prototype-like name does not break', () => {
    expect(one(item(`קמח ${'א'.repeat(300)}`, 1, 'kg'))).toMatchObject({ status: 'priced' });
    expect(one(item('__proto__', 1, 'kg'))).toMatchObject({ status: 'none' });
    expect(one(item('constructor', 1, 'kg'))).toMatchObject({ status: 'none' });
  });
});

describe('which chain is cheapest', () => {
  const cost = (total: number, found: number, wanted = 15): StoreCost => ({ lines: [], missing: [], totalAgorot: total, found, wanted });
  it('the lowest total among chains that priced the same number of items', () => {
    const rows = chainRows([
      { chain: 'a', cost: cost(21000, 15) },
      { chain: 'b', cost: cost(19000, 15) },
      { chain: 'c', cost: cost(20000, 15) },
    ]);
    expect(rows.filter((r) => r.cheapest).map((r) => r.chain)).toEqual(['b']);
    expect(rows.every((r) => r.comparable)).toBe(true);
  });
  it('a chain that found fewer items is not "cheaper" because items are missing', () => {
    const rows = chainRows([
      { chain: 'a', cost: cost(21000, 15) },
      { chain: 'b', cost: cost(23000, 15) },
      { chain: 'c', cost: cost(9000, 8) },
    ]);
    expect(rows.filter((r) => r.cheapest).map((r) => r.chain)).toEqual(['a']);
    expect(rows.find((r) => r.chain === 'c')).toMatchObject({ comparable: false, cheapest: false });
  });
  it('one comparable chain is not called cheapest, and a chain with no data is left out', () => {
    expect(chainRows([{ chain: 'a', cost: cost(100, 5) }, { chain: 'b', cost: cost(50, 3) }, { chain: 'c', cost: null }]).some((r) => r.cheapest)).toBe(false);
    expect(chainRows([{ chain: 'a', cost: null }]).some((r) => r.cheapest)).toBe(false);
    expect(chainRows([{ chain: 'a', cost: cost(0, 0) }, { chain: 'b', cost: cost(0, 0) }]).some((r) => r.cheapest)).toBe(false);
  });
  it('a tie is not broken in favour of one chain by order alone: both are marked', () => {
    const rows = chainRows([
      { chain: 'a', cost: cost(5000, 4) },
      { chain: 'b', cost: cost(5000, 4) },
      { chain: 'c', cost: cost(7000, 4) },
    ]);
    expect(rows.filter((r) => r.cheapest).map((r) => r.chain)).toEqual(['a', 'b']);
  });
});

describe('formatIls', () => {
  it('shows shekels and agorot with two digits', () => {
    expect(formatIls(1180)).toBe('11.80 ₪');
    expect(formatIls(5)).toBe('0.05 ₪');
    expect(formatIls(0)).toBe('0.00 ₪');
    expect(formatIls(123456)).toBe('1,234.56 ₪');
  });
});
