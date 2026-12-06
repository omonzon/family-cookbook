import { afterEach, describe, expect, it } from 'vitest';
import { INGREDIENTS } from '../model/ingredients';
import { seedItems, type OptionItem } from '../model/options';
import { AMOUNTS_KEY, PACKAGE_IDS, formatPackages, gramsPerPiece, itemAmount, readAmountsMode, toPackages, writeAmountsMode } from './packages';

// Shopping amounts rounded UP to the packages the supermarket sells. Display only: the stored amount
// stays exact. Units come from the seeded list with generated ids, found by systemKey, never by label.
const UNITS = seedItems('unit').map((s, i): OptionItem => ({ id: `u_${(i * 7919 + 4242).toString(36)}k${i}`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
const u = (key: string) => UNITS.find((x) => x.systemKey === key)?.id ?? 'u_missing';
const pack = (name: string, qty: number | null, unit: string | null) => {
  const r = toPackages({ name, qty, unitId: unit ? u(unit) : null }, UNITS);
  return r ? formatPackages(r) : null;
};

describe('the examples from the request', () => {
  it('"סוכר חום 1.2 כוס" is one 1 kg bag', () => {
    expect(pack('סוכר חום', 1.2, 'cup')).toBe('1 שקית 1 ק״ג');
  });
  it('"תמצית וניל 1 כפית" is one 50 ml bottle', () => {
    expect(pack('תמצית וניל', 1, 'tsp')).toBe('1 בקבוק 50 מ״ל');
  });
  it('the parts: count, noun and size label', () => {
    expect(toPackages({ name: 'סוכר חום', qty: 1.2, unitId: u('cup') }, UNITS)).toMatchObject({ count: 1, noun: 'שקית', sizeLabel: '1 ק״ג' });
  });
});

describe('rounding up, and several packs', () => {
  it('1.5 kg of sugar is two 1 kg bags; exactly 1 kg is one; a little over is two', () => {
    expect(pack('סוכר', 1.5, 'kg')).toBe('2 שקיות 1 ק״ג');
    expect(pack('סוכר', 1000, 'g')).toBe('1 שקית 1 ק״ג');
    expect(pack('קמח', 1.06, 'kg')).toBe('2 שקיות 1 ק״ג');
    expect(pack('קמח לבן', 4, 'cup')).toBe('1 שקית 1 ק״ג');
  });
  it('more than the biggest pack: as many of the biggest as needed', () => {
    expect(pack('קמח', 5, 'kg')).toBe('5 שקיות 1 ק״ג');
    expect(pack('חלב', 6, 'l')).toBe('6 קרטונים 1 ל׳');
  });
  it('with two pack sizes it takes the smallest total, then fewer packs: baking powder', () => {
    expect(pack('אבקת אפייה', 2, 'tsp')).toBe('1 שקית 10 גר׳'); // 2 tsp ≈ 9.6 g
    expect(pack('אבקת אפייה', 3, 'tsp')).toBe('2 שקיות 10 גר׳'); // ≈ 14 g
    expect(pack('אבקת אפייה', 30, 'g')).toBe('3 שקיות 10 גר׳');
    expect(pack('אבקת אפייה', 35, 'g')).toBe('1 חבילה 100 גר׳'); // four small bags are worse than one pack
    expect(pack('אבקת אפייה', 150, 'g')).toBe('2 חבילות 100 גר׳');
  });
  it('liquids in litres, cups and grams', () => {
    expect(pack('שמן', 2, 'cup')).toBe('1 בקבוק 1 ל׳');
    expect(pack('שמן', 1.5, 'l')).toBe('2 בקבוקים 1 ל׳');
    expect(pack('שמן זית', 0.5, 'cup')).toBe('1 בקבוק 750 מ״ל');
    expect(pack('חלב', 3, 'cup')).toBe('1 קרטון 1 ל׳');
    expect(pack('שמנת מתוקה', 1, 'cup')).toBe('1 קרטון 250 מ״ל');
    expect(pack('שמנת לבישול', 300, 'ml')).toBe('2 קרטונים 250 מ״ל');
  });
  it('butter, cocoa, chocolate, honey, spices', () => {
    expect(pack('חמאה', 200, 'g')).toBe('1 חבילה 200 גר׳');
    expect(pack('חמאה', 250, 'g')).toBe('2 חבילות 200 גר׳');
    expect(pack('קקאו', 3, 'tbsp')).toBe('1 חבילה 200 גר׳');
    expect(pack('שוקולד מריר', 150, 'g')).toBe('2 טבלאות 100 גר׳');
    expect(pack('דבש', 3, 'tbsp')).toBe('1 צנצנת 500 גר׳');
    expect(pack('כורכום', 1, 'tsp')).toBe('1 שקית 100 גר׳');
    expect(pack('סוכר וניל', 2, 'tsp')).toBe('1 שקית 10 גר׳');
  });
  it('eggs: a tray of 12, from a count with or without the piece unit', () => {
    expect(pack('ביצים', 7, 'piece')).toBe('1 תבנית 12 יח׳');
    expect(pack('ביצה', 13, 'piece')).toBe('2 תבניות 12 יח׳');
    expect(pack('ביצים', 6, null)).toBe('1 תבנית 12 יח׳');
    expect(pack('ביצים', 100, 'g')).toBeNull();
  });
});

describe('conversion through the dictionary density', () => {
  it('grams of a liquid go through its weight per cup, cups of a powder through grams', () => {
    expect(pack('שמן', 500, 'g')).toBe('1 בקבוק 1 ל׳'); // ≈ 555 ml
    expect(pack('חלב', 2, 'kg')).toBe('2 קרטונים 1 ל׳'); // ≈ 1.96 l
    expect(pack('סוכר חום', 4.5, 'cup')).toBe('1 שקית 1 ק״ג'); // 990 g
    expect(pack('סוכר חום', 4.6, 'cup')).toBe('2 שקיות 1 ק״ג'); // 1012 g
  });
  it('a spice with no density in the dictionary still packs (an approximate weight per cup)', () => {
    expect(pack('כמון', 2, 'tbsp')).toBe('1 שקית 100 גר׳');
  });
});

describe('what is not packed', () => {
  it('an ingredient that is not in the table', () => {
    expect(pack('תבלין סודי של דודה', 1, 'tsp')).toBeNull();
    expect(pack('עגבניות', 3, 'piece')).toBeNull();
    expect(pack('', 1, 'cup')).toBeNull();
  });
  it('no amount, "to taste", a pinch, a unit that cannot be converted', () => {
    expect(pack('סוכר', null, null)).toBeNull();
    expect(pack('מלח', null, 'to-taste')).toBeNull();
    expect(pack('מלח', 1, 'pinch')).toBeNull();
    expect(pack('סוכר', 2, 'clove')).toBeNull();
    expect(pack('קמח', 2, 'piece')).toBeNull();
    expect(pack('סוכר', 2, null)).toBeNull();
  });
  it('a unit id the list no longer has, zero, negative and non-finite amounts', () => {
    expect(toPackages({ name: 'סוכר', qty: 2, unitId: 'u_gone99' }, UNITS)).toBeNull();
    expect(pack('סוכר', 0, 'cup')).toBeNull();
    expect(pack('סוכר', -1, 'cup')).toBeNull();
    expect(pack('סוכר', Number.POSITIVE_INFINITY, 'cup')).toBeNull();
    expect(pack('סוכר', Number.NaN, 'cup')).toBeNull();
  });
  it('cooked, canned and spray forms of a packed ingredient', () => {
    expect(pack('אורז מבושל', 2, 'cup')).toBeNull();
    expect(pack('ספריי שמן', 1, 'tsp')).toBeNull();
    expect(pack('חומוס שימורים', 400, 'g')).toBeNull();
    expect(pack('מי קוקוס', 1, 'cup')).toBeNull();
  });
  it('a very long name that still names the ingredient', () => {
    expect(pack(`קמח ${'א'.repeat(300)}`, 2, 'cup')).toBe('1 שקית 1 ק״ג');
  });
});

describe('the table', () => {
  it('has about 60 or more items, all with a dictionary id', () => {
    expect(PACKAGE_IDS.length).toBeGreaterThanOrEqual(60);
    const ids = new Set(INGREDIENTS.map((e) => e.id));
    for (const id of PACKAGE_IDS) expect(ids.has(id), id).toBe(true);
    expect(new Set(PACKAGE_IDS).size).toBe(PACKAGE_IDS.length);
  });
  it('flower waters are not vanilla, and vanilla sugar is not the extract', () => {
    expect(pack('מי ורדים', 1, 'tbsp')).toBeNull();
    expect(pack('סוכר וניל', 1, 'tsp')).toBe('1 שקית 10 גר׳');
    expect(pack('תמצית וניל', 2, 'tsp')).toBe('1 בקבוק 50 מ״ל');
  });
  it('formats count 1 and more the same way', () => {
    expect(formatPackages({ count: 3, noun: 'שקיות', sizeLabel: '10 גר׳' })).toBe('3 שקיות 10 גר׳');
  });
});

describe('the choice is remembered on the device', () => {
  afterEach(() => window.localStorage.clear());
  it('defaults to packages, keeps a valid choice, ignores junk', () => {
    expect(readAmountsMode()).toBe('packages');
    writeAmountsMode('exact');
    expect(readAmountsMode()).toBe('exact');
    expect(window.localStorage.getItem(AMOUNTS_KEY)).toBe('exact');
    window.localStorage.setItem(AMOUNTS_KEY, 'javascript:alert(1)');
    expect(readAmountsMode()).toBe('packages');
  });
});

// The one conversion shared with the price comparison (src/prices/cost.ts): the item's own amount in
// grams, millilitres or pieces. Units are found by systemKey, so "קילוגרם" is never read as "גרם".
describe('itemAmount: the one conversion from a shopping item to g, ml or pieces', () => {
  const amount = (name: string, qty: number | null, unit: string | null, kind: 'mass' | 'volume' | 'count', hint = {}) => itemAmount({ name, qty, unitId: unit ? u(unit) : null }, UNITS, kind, hint);
  it('mass: g and kg are told apart by their key, not by a label that contains the other', () => {
    expect(UNITS.find((x) => x.systemKey === 'kg')?.label).toContain('ג');
    expect(amount('קמח', 1.5, 'kg', 'mass')).toBe(1500);
    expect(amount('קמח', 250, 'g', 'mass')).toBe(250);
  });
  it('mass from a cup goes through the dictionary density, then the hint, else nothing', () => {
    expect(amount('סוכר', 1, 'cup', 'mass')).toBe(200);
    expect(amount('תבלין סודי', 1, 'cup', 'mass')).toBeNull();
    expect(amount('תבלין סודי', 1, 'cup', 'mass', { gPerCup: 120 })).toBe(120);
  });
  it('volume from ml, litres, cups and spoons; from grams through the density', () => {
    expect(amount('חלב', 2, 'l', 'volume')).toBe(2000);
    expect(amount('שמן', 1, 'cup', 'volume')).toBe(240);
    expect(amount('שמן', 2, 'tbsp', 'volume')).toBe(30);
    expect(amount('שמן', 216, 'g', 'volume')).toBeCloseTo(240, 5);
  });
  it('count: pieces, or a bare count; nothing from a weight', () => {
    expect(amount('ביצים', 7, 'piece', 'count')).toBe(7);
    expect(amount('ביצים', 6, null, 'count')).toBe(6);
    expect(amount('ביצים', 100, 'g', 'count')).toBeNull();
  });
  it('pieces to mass only when a weight per piece is given (produce sold by weight)', () => {
    expect(amount('בצלים', 4, 'piece', 'mass')).toBeNull();
    expect(amount('בצלים', 4, 'piece', 'mass', { gPerPiece: 120 })).toBe(480);
    expect(amount('בצלים', 4, null, 'mass', { gPerPiece: 120 })).toBe(480);
    expect(amount('בצלים', 2, 'kg', 'mass', { gPerPiece: 120 })).toBe(2000);
    expect(amount('בצלים', 2, 'cup', 'mass', { gPerPiece: 120 })).toBeNull();
  });
  it('no amount, zero, negative, non-finite, a unit id the list no longer has', () => {
    for (const q of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(amount('קמח', q, 'g', 'mass')).toBeNull();
    expect(itemAmount({ name: 'קמח', qty: 2, unitId: 'u_gone99' }, UNITS, 'mass')).toBeNull();
    expect(amount('קמח', 2, 'pinch', 'mass')).toBeNull();
  });
});

describe('gramsPerPiece', () => {
  it('knows common produce by dictionary id, and the juice fruits, but not flour', () => {
    expect(gramsPerPiece('onion')).toBe(120);
    expect(gramsPerPiece('tomato')).toBe(120);
    expect(gramsPerPiece('lemon')).toBe(100);
    expect(gramsPerPiece('orange')).toBeGreaterThan(100);
    expect(gramsPerPiece('flour')).toBeNull();
    expect(gramsPerPiece('no-such-id')).toBeNull();
    expect(gramsPerPiece('__proto__')).toBeNull();
  });
});
