import { ISRAELI_CUP_ML, convertMass, convertVolume, isMassKey, isVolumeKey } from '../calc/units';
import { densityForName } from '../calc/density';
import { unitWeightG } from '../calc/nutrition';
import { lookupIngredient } from '../model/diet';
import { normalizeText } from '../model/normalize';
import type { OptionItem } from '../model/options';
import type { ShoppingItem } from './merge';
import { FRUIT_PIECE_G } from './produce';

// Shopping amounts as the supermarket sells them: "סוכר חום 1.2 כוס" becomes "1 שקית 1 ק״ג",
// "תמצית וניל 1 כפית" "1 בקבוק 50 מ״ל". Display only: the stored amount stays exact. The table is
// keyed by ingredient dictionary id (src/model/ingredients.ts), never by a display string. Sizes are
// common Israeli supermarket sizes; they are a convenience, not a promise that a shop carries them.

type Kind = 'mass' | 'volume' | 'count';
interface Pack {
  noun: string;
  /** Grams, millilitres or pieces, by the item's kind. */
  size: number;
}
interface Spec {
  kind: Kind;
  packs: Pack[];
  /** Weight of a 240 ml cup, used when the density table has no figure for the ingredient. */
  gPerCup?: number;
}

const p = (noun: string, size: number): Pack => ({ noun, size });
const PLURAL: Record<string, string> = {
  שקית: 'שקיות',
  חבילה: 'חבילות',
  בקבוק: 'בקבוקים',
  קרטון: 'קרטונים',
  גביע: 'גביעים',
  צנצנת: 'צנצנות',
  טבלה: 'טבלאות',
  תבנית: 'תבניות',
  קופסה: 'קופסאות',
};

const SPICE: Spec = { kind: 'mass', packs: [p('שקית', 100)], gPerCup: 120 };
const bag = (g: number, gPerCup?: number): Spec => ({ kind: 'mass', packs: [p('שקית', g)], gPerCup });
const tub = (...sizes: number[]): Spec => ({ kind: 'mass', packs: sizes.map((s) => p('גביע', s)), gPerCup: 240 });

const SPECS: ReadonlyMap<string, Spec> = new Map<string, Spec>([
  // ---- sugar, flour, baking ----
  ['sugar', bag(1000)],
  ['brown-sugar', bag(1000)],
  ['powdered-sugar', bag(500)],
  ['vanilla-sugar', bag(10, 200)],
  ['flour', bag(1000)],
  ['whole-wheat-flour', bag(1000)],
  ['almond-flour', bag(200)],
  ['cornstarch', { kind: 'mass', packs: [p('חבילה', 200)] }],
  ['baking-powder', { kind: 'mass', packs: [p('שקית', 10), p('חבילה', 100)] }],
  ['yeast', { kind: 'mass', packs: [p('שקית', 11), p('חבילה', 100)], gPerCup: 150 }],
  ['cocoa', { kind: 'mass', packs: [p('חבילה', 200)] }],
  ['dark-chocolate', { kind: 'mass', packs: [p('טבלה', 100)] }],
  ['milk-chocolate', { kind: 'mass', packs: [p('טבלה', 100)], gPerCup: 170 }],
  ['breadcrumbs', bag(500)],
  ['vanilla', { kind: 'volume', packs: [p('בקבוק', 50)] }],
  ['maple-syrup', { kind: 'volume', packs: [p('בקבוק', 250)] }],
  ['honey', { kind: 'mass', packs: [p('צנצנת', 500)] }],
  ['tahini', { kind: 'mass', packs: [p('צנצנת', 500)] }],
  ['peanut-butter', { kind: 'mass', packs: [p('צנצנת', 350)] }],
  // ---- oils and fats ----
  ['oil', { kind: 'volume', packs: [p('בקבוק', 1000)] }],
  ['olive-oil', { kind: 'volume', packs: [p('בקבוק', 750)] }],
  ['sesame-oil', { kind: 'volume', packs: [p('בקבוק', 250)] }],
  ['butter', { kind: 'mass', packs: [p('חבילה', 200)] }],
  ['margarine', { kind: 'mass', packs: [p('חבילה', 200)] }],
  // ---- dairy and eggs ----
  ['milk', { kind: 'volume', packs: [p('קרטון', 1000)] }],
  ['cream', { kind: 'volume', packs: [p('קרטון', 250)] }],
  ['coconut-milk', { kind: 'volume', packs: [p('קופסה', 400)] }],
  ['sour-cream', tub(200)],
  ['yogurt', tub(200, 500)],
  ['white-cheese', tub(250, 500)],
  ['cottage', tub(250)],
  ['cream-cheese', tub(200)],
  ['ricotta', tub(250)],
  ['mascarpone', tub(250)],
  ['yellow-cheese', { kind: 'mass', packs: [p('חבילה', 200)], gPerCup: 110 }],
  ['egg', { kind: 'count', packs: [p('תבנית', 12)] }],
  // ---- grains and legumes ----
  ['rice', bag(1000)],
  ['couscous', bag(500)],
  ['bulgur', bag(500)],
  ['quinoa', bag(500)],
  ['oats', bag(500)],
  ['semolina', bag(500)],
  ['pasta', { kind: 'mass', packs: [p('חבילה', 500)], gPerCup: 100 }],
  ['lentils', bag(500)],
  ['red-lentils', bag(500)],
  ['chickpeas', bag(500)],
  ['white-beans', bag(500, 190)],
  ['kidney-beans', bag(500, 190)],
  // ---- nuts, seeds, dried fruit ----
  ['almonds', bag(200)],
  ['walnuts', bag(200)],
  ['pecans', bag(200)],
  ['cashews', bag(200, 140)],
  ['peanuts', bag(200)],
  ['pistachios', bag(200, 130)],
  ['pine-nuts', bag(100, 140)],
  ['sesame', bag(200)],
  ['raisins', bag(200)],
  ['coconut', bag(200)],
  // ---- salt and spices ----
  ['salt', { kind: 'mass', packs: [p('חבילה', 1000)] }],
  ['black-pepper', SPICE],
  ['cumin', SPICE],
  ['paprika', SPICE],
  ['turmeric', SPICE],
  ['cinnamon', SPICE],
  ['sumac', SPICE],
  ['zaatar', SPICE],
  ['curry', SPICE],
  ['chili-flakes', SPICE],
  ['oregano', SPICE],
]);

/** The dictionary ids that have a package size (for tests and documentation). */
export const PACKAGE_IDS: readonly string[] = [...SPECS.keys()];

// Forms of a packed ingredient that are not sold in that package (cooked rice, canned chickpeas,
// oil spray, coconut water ...). Matched on the normalised name.
const NOT_PACKED = ['מבושל', 'שימורים', 'ספריי', 'מי קוקוס', 'קפוא', 'cooked', 'canned', 'spray'].map((w) => normalizeText(w));

/** True for a cooked, canned, frozen or spray form: not the dry or fresh product the dictionary id stands for. */
export function isOtherForm(name: string): boolean {
  const norm = normalizeText(name);
  return NOT_PACKED.some((w) => norm.includes(w));
}

/** Largest number of same-size packs that is still a sensible shopping answer ("3 × 10 g"). */
const MAX_SAME_PACKS = 3;

export interface PackageResult {
  count: number;
  /** Singular for one pack, plural for more. */
  noun: string;
  /** "1 ק״ג", "50 מ״ל", "10 גר׳", "12 יח׳". */
  sizeLabel: string;
}

function sizeLabel(kind: Kind, size: number): string {
  if (kind === 'count') return `${size} יח׳`;
  const big = size >= 1000;
  const n = (v: number) => String(Number(v.toFixed(2)));
  if (kind === 'mass') return big ? `${n(size / 1000)} ק״ג` : `${size} גר׳`;
  return big ? `${n(size / 1000)} ל׳` : `${size} מ״ל`;
}

/** What an amount is measured in: grams, millilitres or pieces. */
export type AmountKind = Kind;

/** The item's amount in the pack's own measure (g, ml or pieces), or null when it cannot be converted. */
function amountIn(kind: Kind, qty: number, unitKey: string | null, gPerCup: number | null, gPerPiece: number | null): number | null {
  if (kind === 'count') return unitKey === null || unitKey === 'piece' ? qty : null;
  // Produce sold by weight is written as a count ("4 בצלים"): a weight per piece turns it into grams.
  if (kind === 'mass' && gPerPiece && (unitKey === null || unitKey === 'piece')) return qty * gPerPiece;
  if (unitKey === null) return null;
  if (kind === 'mass') {
    if (isMassKey(unitKey)) return convertMass(qty, unitKey, 'g');
    if (isVolumeKey(unitKey) && gPerCup) return (convertVolume(qty, unitKey, 'ml') / ISRAELI_CUP_ML) * gPerCup;
    return null;
  }
  if (isVolumeKey(unitKey)) return convertVolume(qty, unitKey, 'ml');
  if (isMassKey(unitKey) && gPerCup) return (convertMass(qty, unitKey, 'g') / gPerCup) * ISRAELI_CUP_ML;
  return null;
}

/** The grams-per-cup this table assumes for a packed ingredient the density table does not know (spices, yeast ...). */
export function packGPerCup(id: string): number | null {
  return SPECS.get(id)?.gPerCup ?? null;
}

/** Typical weight of one piece of produce, by dictionary id: the nutrition table's, then the juice fruits'. */
export function gramsPerPiece(id: string): number | null {
  return unitWeightG(id) ?? (Object.hasOwn(FRUIT_PIECE_G, id) ? (FRUIT_PIECE_G[id as keyof typeof FRUIT_PIECE_G] ?? null) : null);
}

/**
 * The shopping item's own amount in grams, millilitres or pieces: the ONE conversion that packages
 * and the price comparison share (units come from the family's list by id, then by systemKey, so
 * "ק״ג" is never read as "ג׳"). A cup goes through the dictionary density, else `hint.gPerCup`; a count
 * becomes grams only with `hint.gPerPiece`. Null when the amount is missing, zero or not convertible.
 */
export function itemAmount(
  item: Pick<ShoppingItem, 'name' | 'qty' | 'unitId'>,
  units: readonly OptionItem[],
  kind: AmountKind,
  hint: { gPerCup?: number | null; gPerPiece?: number | null } = {},
): number | null {
  const { qty } = item;
  if (qty === null || !Number.isFinite(qty) || qty <= 0) return null;
  const unit = item.unitId ? units.find((u) => u.id === item.unitId) : undefined;
  if (item.unitId && !unit) return null;
  const gPerCup = densityForName(item.name)?.gPerCup ?? hint.gPerCup ?? null;
  const out = amountIn(kind, qty, unit?.systemKey ?? null, gPerCup, hint.gPerPiece ?? null);
  return out !== null && Number.isFinite(out) && out > 0 ? out : null;
}

/**
 * The shopping item as whole packages, rounded UP, or null when the ingredient has no package size,
 * the amount is missing or zero, or the unit cannot be converted (a pinch, "to taste", cloves).
 * With several pack sizes: the smallest total that covers it, then fewer packs, then the bigger
 * pack; a pile of tiny packs (more than 3) loses to one bigger pack.
 */
export function toPackages(item: Pick<ShoppingItem, 'name' | 'qty' | 'unitId'>, units: readonly OptionItem[]): PackageResult | null {
  const entry = lookupIngredient(item.name);
  const spec = entry ? SPECS.get(entry.id) : undefined;
  if (!spec) return null;
  if (isOtherForm(item.name)) return null;
  const need = itemAmount(item, units, spec.kind, { gPerCup: spec.gPerCup });
  if (need === null) return null;

  const options = spec.packs.map((pk) => ({ pk, n: Math.max(1, Math.ceil(need / pk.size - 1e-9)) })).map((o) => ({ ...o, total: o.n * o.pk.size }));
  const sensible = options.filter((o) => o.n <= MAX_SAME_PACKS);
  const pool = sensible.length ? sensible : [options.reduce((best, o) => (o.pk.size > best.pk.size ? o : best))];
  const best = pool.reduce((a, b) => (b.total < a.total || (b.total === a.total && (b.n < a.n || (b.n === a.n && b.pk.size > a.pk.size))) ? b : a));
  return { count: best.n, noun: best.n === 1 ? best.pk.noun : (PLURAL[best.pk.noun] ?? best.pk.noun), sizeLabel: sizeLabel(spec.kind, best.pk.size) };
}

/** "1 שקית 1 ק״ג". */
export const formatPackages = (r: PackageResult): string => `${r.count} ${r.noun} ${r.sizeLabel}`;

// ---- the toggle "באריזות / כמויות מדויקות", remembered on the device ----

export type AmountsMode = 'packages' | 'exact';
export const AMOUNTS_KEY = 'cookbook.shoppingAmounts';
export const AMOUNTS_MODES: readonly { id: AmountsMode; label: string }[] = [
  { id: 'packages', label: 'באריזות' },
  { id: 'exact', label: 'כמויות מדויקות' },
];

export function readAmountsMode(): AmountsMode {
  try {
    const v = window.localStorage.getItem(AMOUNTS_KEY);
    return v === 'exact' ? 'exact' : 'packages';
  } catch {
    return 'packages';
  }
}

export function writeAmountsMode(mode: AmountsMode): void {
  try {
    window.localStorage.setItem(AMOUNTS_KEY, mode);
  } catch {
    // Blocked storage: the choice just isn't remembered.
  }
}
