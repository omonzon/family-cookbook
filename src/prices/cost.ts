import { lookupIngredient } from '../model/diet';
import { normalizeText } from '../model/normalize';
import type { OptionItem } from '../model/options';
import type { ShoppingItem } from '../shopping/merge';
import { gramsPerPiece, isOtherForm, itemAmount, packGPerCup, type AmountKind } from '../shopping/packages';
import type { PriceItem } from './contract';

// The pure core of the price comparison: the open shopping list against ONE store's items. Every
// amount goes through itemAmount (src/shopping/packages.ts), the one conversion the shopping page
// already uses, so units are found by the family's unit ids and systemKeys, never by label. Money is
// whole agorot (integers): each line is rounded, and the total is exactly the sum of the lines.
//
//   packaged, pack size known  -> ceil(needed / size) whole packs x the pack price
//   weighted                   -> needed kilos (or litres, or pieces) x the unit price
//   no pack size               -> needed amount x the unit price
//
// An item with no dictionary id, no price in this store, no amount, or an amount that cannot become the
// price's measure is listed as unpriced and never counted.

export type MissReason = 'unknown' | 'other-form' | 'not-sold' | 'no-amount' | 'no-conversion';

export interface PricedLine {
  status: 'priced';
  itemId: string;
  name: string;
  /** The shelf product the price is for (display text from the file). */
  product: string;
  agorot: number;
  /** Whole packs, when the price is per pack. */
  packs: number | null;
  basis: 'packs' | 'weight' | 'unit';
  /** True when a typical weight per piece was used (a count of produce sold by the kilo). */
  estimated: boolean;
}

export interface UnpricedLine {
  status: 'none';
  itemId: string;
  name: string;
  reason: MissReason;
}

export type CostLine = PricedLine | UnpricedLine;

export interface StoreCost {
  lines: CostLine[];
  /** The unpriced lines, in list order. */
  missing: UnpricedLine[];
  totalAgorot: number;
  found: number;
  wanted: number;
}

/** Words that make an item a different product than the dictionary id's usual one (squeezed, pickled, crushed ...). */
const OTHER_FORM_WORDS: ReadonlySet<string> = new Set(['כבוש', 'כבושים', 'כבושה', 'מלוח', 'מלוחים', 'מיץ', 'גרידה', 'גרידת', 'קליפת', 'קליפה', 'ציפת', 'מיובש', 'מיובשים', 'מיובשות', 'מרוסק', 'מרוסקים', 'מרוסקות', 'מעושן', 'קלוי'].map((w) => normalizeText(w)));

function otherForm(name: string): boolean {
  return isOtherForm(name) || normalizeText(name).split(' ').some((w) => OTHER_FORM_WORDS.has(w));
}

const KIND_OF_SIZE_UNIT = { g: 'mass', ml: 'volume', each: 'count' } as const satisfies Record<string, AmountKind>;
const KIND_OF_UNIT = { kg: 'mass', l: 'volume', each: 'count' } as const satisfies Record<string, AmountKind>;
/** Per kilo and per litre prices are per 1000 g or ml; per piece is per 1. */
const PER = { mass: 1000, volume: 1000, count: 1 } as const;

const none = (item: ShoppingItem, reason: MissReason): UnpricedLine => ({ status: 'none', itemId: item.id, name: item.name, reason });

function priceItem(item: ShoppingItem, units: readonly OptionItem[], store: Readonly<Record<string, PriceItem>>): CostLine {
  const entry = lookupIngredient(item.name);
  if (!entry) return none(item, 'unknown');
  if (otherForm(item.name)) return none(item, 'other-form');
  const p = Object.hasOwn(store, entry.id) ? store[entry.id] : undefined;
  if (!p) return none(item, 'not-sold');
  if (item.qty === null || !Number.isFinite(item.qty) || item.qty <= 0) return none(item, 'no-amount');

  const sized = !p.weighted && p.size !== null && p.sizeUnit !== null;
  const kind: AmountKind = sized && p.sizeUnit ? KIND_OF_SIZE_UNIT[p.sizeUnit] : KIND_OF_UNIT[p.unit];
  const gPerPiece = kind === 'mass' ? gramsPerPiece(entry.id) : null;
  const need = itemAmount(item, units, kind, { gPerCup: packGPerCup(entry.id), gPerPiece });
  if (need === null) return none(item, 'no-conversion');
  const unitKey = units.find((u) => u.id === item.unitId)?.systemKey ?? null;
  const estimated = kind === 'mass' && gPerPiece !== null && (unitKey === null || unitKey === 'piece');

  const base = { status: 'priced', itemId: item.id, name: item.name, product: p.name, estimated } as const;
  if (sized && p.size !== null) {
    const packs = Math.max(1, Math.ceil(need / p.size - 1e-9));
    return { ...base, agorot: Math.round(packs * p.price * 100), packs, basis: 'packs' };
  }
  const agorot = Math.round((need / PER[kind]) * p.unitPrice * 100);
  return { ...base, agorot, packs: null, basis: p.weighted ? 'weight' : 'unit' };
}

/** The list priced in one store (`store` is a parsed price file's `items`). */
export function costList(items: readonly ShoppingItem[], units: readonly OptionItem[], store: Readonly<Record<string, PriceItem>>): StoreCost {
  const lines = items.map((it) => priceItem(it, units, store));
  const missing = lines.filter((l): l is UnpricedLine => l.status === 'none');
  const priced = lines.filter((l): l is PricedLine => l.status === 'priced');
  return { lines, missing, totalAgorot: priced.reduce((sum, l) => sum + l.agorot, 0), found: priced.length, wanted: items.length };
}

export interface ChainRow {
  chain: string;
  cost: StoreCost | null;
  /** Priced as many items as the best chain, so the totals can be compared. */
  comparable: boolean;
  cheapest: boolean;
}

/**
 * Which chain is cheapest. A chain that priced fewer items has a lower total only because items are
 * missing, so only chains that priced the most items compete, and "cheapest" needs at least two of them
 * and something priced. Ties are all marked.
 */
export function chainRows(rows: readonly { chain: string; cost: StoreCost | null }[]): ChainRow[] {
  const top = Math.max(0, ...rows.map((r) => r.cost?.found ?? 0));
  const comparable = rows.filter((r) => r.cost !== null && top > 0 && r.cost.found === top);
  const best = comparable.length >= 2 ? Math.min(...comparable.map((r) => r.cost?.totalAgorot ?? Infinity)) : null;
  return rows.map((r) => {
    const ok = comparable.includes(r);
    return { ...r, comparable: ok, cheapest: ok && best !== null && r.cost?.totalAgorot === best };
  });
}

/** "11.80 ₪" (agorot in). Wrap it in <bdi> where it sits inside Hebrew text. */
export function formatIls(agorot: number): string {
  return `${(agorot / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;
}
