import { lookupIngredient } from '../model/diet';
import { normalizeText } from '../model/normalize';
import type { OptionItem } from '../model/options';
import type { IngredientGroup, RecipeNutrition } from '../model/recipe';
import { densityForName } from './density';
import { ISRAELI_CUP_ML, convertMass, convertVolume, isMassKey, isVolumeKey } from './units';

/**
 * Per-100g nutritional values (calories in kcal, macros in grams) for common kitchen ingredients,
 * keyed by dictionary id (`src/model/ingredients.ts`) or normalized Hebrew terms.
 * Used for:
 *   1. Instant linear delta updates when a single ingredient's quantity is changed in the editor.
 *   2. Instant baseline estimation when offline or before AI recalculation completes.
 */
interface Per100g {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  /** Default weight in grams of 1 count unit (e.g. 1 egg = 55g, 1 onion = 120g). */
  unitWeightG?: number;
}

const NUTRITION_PER_100G: Record<string, Per100g> = {
  // Flours, grains, pasta, bread
  flour: { calories: 364, proteinG: 10, carbsG: 76, fatG: 1, fiberG: 2.7 },
  'whole-wheat-flour': { calories: 340, proteinG: 13.2, carbsG: 72, fatG: 2.5, fiberG: 10.7 },
  'almond-flour': { calories: 579, proteinG: 21.2, carbsG: 21.6, fatG: 49.9, fiberG: 12.5 },
  cornstarch: { calories: 381, proteinG: 0.3, carbsG: 91.3, fatG: 0.1, fiberG: 0.9 },
  'potato-starch': { calories: 357, proteinG: 0.1, carbsG: 83.1, fatG: 0.1, fiberG: 0 },
  breadcrumbs: { calories: 395, proteinG: 13.4, carbsG: 72, fatG: 5.3, fiberG: 4.5 },
  rice: { calories: 365, proteinG: 7.1, carbsG: 80, fatG: 0.7, fiberG: 1.3 },
  bulgur: { calories: 342, proteinG: 12.3, carbsG: 75.9, fatG: 1.3, fiberG: 12.5 },
  couscous: { calories: 376, proteinG: 12.8, carbsG: 77.4, fatG: 0.6, fiberG: 5 },
  quinoa: { calories: 368, proteinG: 14.1, carbsG: 64.2, fatG: 6.1, fiberG: 7 },
  oats: { calories: 389, proteinG: 16.9, carbsG: 66.3, fatG: 6.9, fiberG: 10.6 },
  semolina: { calories: 360, proteinG: 12.7, carbsG: 72.8, fatG: 1.1, fiberG: 3.9 },
  pasta: { calories: 371, proteinG: 13, carbsG: 74.7, fatG: 1.5, fiberG: 3.2 },
  bread: { calories: 265, proteinG: 9, carbsG: 49, fatG: 3.2, fiberG: 2.7, unitWeightG: 35 },

  // Sugars & sweeteners
  sugar: { calories: 387, proteinG: 0, carbsG: 100, fatG: 0, fiberG: 0 },
  'brown-sugar': { calories: 380, proteinG: 0.1, carbsG: 98.1, fatG: 0, fiberG: 0 },
  'powdered-sugar': { calories: 389, proteinG: 0, carbsG: 99.8, fatG: 0, fiberG: 0 },
  honey: { calories: 304, proteinG: 0.3, carbsG: 82.4, fatG: 0, fiberG: 0.2 },
  silan: { calories: 295, proteinG: 1.2, carbsG: 73, fatG: 0.2, fiberG: 1.5 },
  'maple-syrup': { calories: 260, proteinG: 0, carbsG: 67, fatG: 0.1, fiberG: 0 },
  jam: { calories: 278, proteinG: 0.4, carbsG: 69, fatG: 0.1, fiberG: 1.1 },

  // Fats & oils
  oil: { calories: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 },
  'olive-oil': { calories: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 },
  'coconut-oil': { calories: 862, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 },
  butter: { calories: 717, proteinG: 0.9, carbsG: 0.1, fatG: 81.1, fiberG: 0 },
  margarine: { calories: 717, proteinG: 0.2, carbsG: 0.7, fatG: 80.5, fiberG: 0 },

  // Dairy & eggs
  egg: { calories: 143, proteinG: 12.6, carbsG: 0.7, fatG: 9.5, fiberG: 0, unitWeightG: 55 },
  milk: { calories: 61, proteinG: 3.2, carbsG: 4.8, fatG: 3.3, fiberG: 0 },
  cream: { calories: 340, proteinG: 2.1, carbsG: 2.8, fatG: 36, fiberG: 0 },
  'sour-cream': { calories: 193, proteinG: 2.9, carbsG: 4.3, fatG: 18, fiberG: 0 },
  yogurt: { calories: 61, proteinG: 3.5, carbsG: 4.7, fatG: 3.3, fiberG: 0 },
  cottage: { calories: 98, proteinG: 11.1, carbsG: 3.4, fatG: 4.3, fiberG: 0 },
  'cream-cheese': { calories: 255, proteinG: 6.2, carbsG: 4.1, fatG: 24, fiberG: 0 },
  parmesan: { calories: 431, proteinG: 38.5, carbsG: 4.1, fatG: 28.6, fiberG: 0 },
  cheddar: { calories: 403, proteinG: 24.9, carbsG: 1.3, fatG: 33.1, fiberG: 0 },

  // Meat, poultry, fish, plant protein
  chicken: { calories: 165, proteinG: 31, carbsG: 0, fatG: 3.6, fiberG: 0, unitWeightG: 180 },
  beef: { calories: 250, proteinG: 26, carbsG: 0, fatG: 15, fiberG: 0, unitWeightG: 200 },
  fish: { calories: 208, proteinG: 20.4, carbsG: 0, fatG: 13.4, fiberG: 0, unitWeightG: 170 },
  tofu: { calories: 144, proteinG: 15.7, carbsG: 2.8, fatG: 8.7, fiberG: 2.3, unitWeightG: 300 },

  // Legumes, nuts, seeds, spreads
  lentils: { calories: 352, proteinG: 24.6, carbsG: 63.4, fatG: 1.1, fiberG: 10.7 },
  'red-lentils': { calories: 358, proteinG: 23.9, carbsG: 63.1, fatG: 1.1, fiberG: 10.8 },
  chickpeas: { calories: 364, proteinG: 19.3, carbsG: 60.7, fatG: 6, fiberG: 17.4 },
  tahini: { calories: 595, proteinG: 17, carbsG: 21.2, fatG: 53.8, fiberG: 9.3 },
  'peanut-butter': { calories: 588, proteinG: 25, carbsG: 20, fatG: 50, fiberG: 6 },
  almonds: { calories: 579, proteinG: 21.2, carbsG: 21.6, fatG: 49.9, fiberG: 12.5 },
  walnuts: { calories: 654, proteinG: 15.2, carbsG: 13.7, fatG: 65.2, fiberG: 6.7 },
  pecans: { calories: 691, proteinG: 9.2, carbsG: 13.9, fatG: 72, fiberG: 9.6 },
  peanuts: { calories: 567, proteinG: 25.8, carbsG: 16.1, fatG: 49.2, fiberG: 8.5 },
  sesame: { calories: 573, proteinG: 17.7, carbsG: 23.5, fatG: 49.7, fiberG: 11.8 },
  'dark-chocolate': { calories: 546, proteinG: 4.9, carbsG: 61, fatG: 31, fiberG: 7 },
  cocoa: { calories: 228, proteinG: 19.6, carbsG: 57.9, fatG: 13.7, fiberG: 33.2 },
  coconut: { calories: 660, proteinG: 6.9, carbsG: 23.7, fatG: 64.5, fiberG: 16.3 },
  raisins: { calories: 299, proteinG: 3.1, carbsG: 79.2, fatG: 0.5, fiberG: 3.7 },

  // Vegetables & common produce
  potato: { calories: 77, proteinG: 2, carbsG: 17.5, fatG: 0.1, fiberG: 2.2, unitWeightG: 150 },
  onion: { calories: 40, proteinG: 1.1, carbsG: 9.3, fatG: 0.1, fiberG: 1.7, unitWeightG: 120 },
  garlic: { calories: 149, proteinG: 6.4, carbsG: 33.1, fatG: 0.5, fiberG: 2.1, unitWeightG: 5 },
  tomato: { calories: 18, proteinG: 0.9, carbsG: 3.9, fatG: 0.2, fiberG: 1.2, unitWeightG: 120 },
  'tomato-paste': { calories: 82, proteinG: 4.3, carbsG: 18.9, fatG: 0.5, fiberG: 4.1 },
  carrot: { calories: 41, proteinG: 0.9, carbsG: 9.6, fatG: 0.2, fiberG: 2.8, unitWeightG: 80 },
  cucumber: { calories: 15, proteinG: 0.7, carbsG: 3.6, fatG: 0.1, fiberG: 0.5, unitWeightG: 100 },
  pepper: { calories: 31, proteinG: 1, carbsG: 6, fatG: 0.3, fiberG: 2.1, unitWeightG: 140 },
  avocado: { calories: 160, proteinG: 2, carbsG: 8.5, fatG: 14.7, fiberG: 6.7, unitWeightG: 170 },
  apple: { calories: 52, proteinG: 0.3, carbsG: 13.8, fatG: 0.2, fiberG: 2.4, unitWeightG: 150 },
  banana: { calories: 89, proteinG: 1.1, carbsG: 22.8, fatG: 0.3, fiberG: 2.6, unitWeightG: 120 },
  water: { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  salt: { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  'baking-powder': { calories: 53, proteinG: 0, carbsG: 27.7, fatG: 0, fiberG: 0 },
  'baking-soda': { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
};

const HEBREW_LETTER = 'א-ת';
/** One-letter Hebrew prefixes (and, the, in, to, from, that, as); up to two in a row ("והבצל"). */
const HEBREW_PREFIXES = 'ובהלמשכ';
/** Plural and construct endings that may follow a stem ("עגבני" + "ות", "גזר" + "ים"), written in normalised letters. */
const HEBREW_SUFFIXES = 'ימ|ות|יות|ית';

/**
 * A pattern that matches one of `forms` as a whole Hebrew word. JS `\b` does not work for Hebrew letters, so the word
 * edges are explicit: the form must start at the beginning of the text or after a non-letter (optionally after one or
 * two prefix letters) and must end at the end of the text or before a non-letter (optionally after a plural ending).
 * So "שום" and "ושום" are garlic, but "שומשום" is not; "דג" and "דגים" are fish, but "דגנים" is not.
 * The forms are normalised like the text they are matched against (no niqqud or quotes, no final letters).
 * No lookbehind: older iPhones' Safari does not support it.
 */
function hebrewWordPattern(...forms: string[]): RegExp {
  const body = forms.map((f) => normalizeText(f)).join('|');
  return new RegExp(`(?:^|[^${HEBREW_LETTER}])[${HEBREW_PREFIXES}]{0,2}(?:${body})(?:${HEBREW_SUFFIXES})?(?![${HEBREW_LETTER}])`);
}

const HEBREW_FALLBACK_PATTERNS: [RegExp, string][] = [
  [hebrewWordPattern('ביצה', 'ביצים'), 'egg'],
  [hebrewWordPattern('חזה עוף', 'פרגית', 'פרגיות', 'עוף'), 'chicken'],
  [hebrewWordPattern('בקר', 'בשר טחון', 'אנטריקוט', 'סינטה'), 'beef'],
  [hebrewWordPattern('סלמון', 'דג', 'דגים', 'טונה', 'אמנון', 'דניס', 'לברק'), 'fish'],
  [hebrewWordPattern('טופו'), 'tofu'],
  [hebrewWordPattern('תפוח אדמה', 'תפוחי אדמה', 'תפו"א'), 'potato'],
  [hebrewWordPattern('בצל'), 'onion'],
  [hebrewWordPattern('שום'), 'garlic'],
  [hebrewWordPattern('עגבני', 'עגבנית', 'עגבניה', 'עגבנייה'), 'tomato'],
  [hebrewWordPattern('גזר'), 'carrot'],
  [hebrewWordPattern('מלפפון'), 'cucumber'],
  [hebrewWordPattern('פלפל', 'גמבה'), 'pepper'],
  [hebrewWordPattern('אבוקדו'), 'avocado'],
  [hebrewWordPattern('תפוח', 'תפוחי עץ', 'תפוחי'), 'apple'],
  [hebrewWordPattern('בננה', 'בננות'), 'banana'],
  [hebrewWordPattern('פסטה', 'ספגטי', 'פתיתים', 'אטריות'), 'pasta'],
  [hebrewWordPattern('לחם', 'חלה', 'חלות', 'פיתה', 'פיתות', 'לחמני', 'לחמנית', 'לחמניה', 'לחמנייה'), 'bread'],
  [hebrewWordPattern('גבינה צהובה', 'מוצרלה', 'גאודה'), 'cheddar'],
  [hebrewWordPattern('קוטג', 'גבינה לבנה', 'ריקוטה'), 'cottage'],
];

/** Default weight in grams of one piece of the ingredient with this dictionary id, or null when none is known. */
export function unitWeightG(id: string): number | null {
  return Object.hasOwn(NUTRITION_PER_100G, id) ? (NUTRITION_PER_100G[id]?.unitWeightG ?? null) : null;
}

function lookupPer100g(name: string): Per100g | null {
  const entry = lookupIngredient(name);
  if (entry && NUTRITION_PER_100G[entry.id]) {
    return NUTRITION_PER_100G[entry.id] ?? null;
  }
  const norm = normalizeText(name);
  for (const [re, key] of HEBREW_FALLBACK_PATTERNS) {
    if (re.test(norm)) return NUTRITION_PER_100G[key] ?? null;
  }
  return null;
}

/** Estimates the weight in grams of an ingredient item given its quantity, unit, and name. */
export function estimateItemGrams(
  name: string,
  qty: number | null,
  unitId: string | null,
  units: readonly OptionItem[],
  info?: Per100g | null,
): number | null {
  const amount = qty ?? 1;
  if (amount <= 0) return 0;
  const unit = unitId ? units.find((u) => u.id === unitId) : undefined;
  const sys = unit?.systemKey ?? null;

  if (sys && isMassKey(sys)) {
    return convertMass(amount, sys, 'g');
  }
  if (sys && isVolumeKey(sys)) {
    const ml = convertVolume(amount, sys, 'ml');
    const gPerCup = densityForName(name)?.gPerCup ?? 240;
    return (ml / ISRAELI_CUP_ML) * gPerCup;
  }
  // Pinch / to taste
  if (sys === 'pinch' || sys === 'to-taste') return 1;
  // Package / can / bunch heuristics
  if (sys === 'pkg') return amount * 200;
  if (sys === 'can') return amount * 400;
  if (sys === 'bunch') return amount * 60;
  if (sys === 'clove') return amount * 5;
  if (sys === 'slice') return amount * 35;

  // Count / unitless
  const perUnit = info?.unitWeightG ?? 100;
  return amount * perUnit;
}

/** Estimates nutrition for a single ingredient row, or null if unknown. */
export function estimateItemNutrition(
  name: string,
  qty: number | null,
  unitId: string | null,
  units: readonly OptionItem[],
): { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number } | null {
  const info = lookupPer100g(name);
  if (!info) return null;
  const grams = estimateItemGrams(name, qty, unitId, units, info);
  if (grams === null || grams <= 0) return { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
  const ratio = grams / 100;
  return {
    calories: info.calories * ratio,
    proteinG: info.proteinG * ratio,
    carbsG: info.carbsG * ratio,
    fatG: info.fatG * ratio,
    fiberG: info.fiberG * ratio,
  };
}

/**
 * Computes a canonical fingerprint of a recipe's ingredient names and units (ignoring quantities)
 * and a full fingerprint including quantities.
 */
export function buildIngredientsFingerprint(groups: readonly IngredientGroup[]): string {
  const rows: string[] = [];
  for (const g of groups) {
    for (const it of g.items) {
      const name = normalizeText(it.name);
      if (!name) continue;
      rows.push(`${name}:${it.unitId ?? ''}:${it.qty ?? ''}`);
    }
  }
  return rows.join('|').slice(0, 500);
}

/**
 * Classifies how the ingredients changed between `prevGroups` and `nextGroups`:
 * - `'none'`: identical ingredients, units, and quantities.
 * - `'linear'`: exact same ingredient names and units in the same order, only quantities (`qty`) changed.
 * - `'substantive'`: an ingredient was added, removed, renamed, or had its unit changed.
 */
export function classifyIngredientChange(
  prevGroups: readonly IngredientGroup[],
  nextGroups: readonly IngredientGroup[],
): 'none' | 'linear' | 'substantive' {
  const flat = (gs: readonly IngredientGroup[]) =>
    gs.flatMap((g) =>
      g.items
        .map((i) => ({ name: normalizeText(i.name), unitId: i.unitId ?? null, qty: i.qty }))
        .filter((i) => i.name !== ''),
    );
  const prev = flat(prevGroups);
  const next = flat(nextGroups);
  if (prev.length !== next.length) return 'substantive';
  let anyQtyChanged = false;
  for (let i = 0; i < prev.length; i++) {
    const p = prev[i];
    const n = next[i];
    if (!p || !n) return 'substantive';
    if (p.name !== n.name || p.unitId !== n.unitId) return 'substantive';
    if ((p.qty ?? null) !== (n.qty ?? null)) {
      if (p.qty === null || n.qty === null || p.qty <= 0 || n.qty <= 0) return 'substantive';
      anyQtyChanged = true;
    }
  }
  return anyQtyChanged ? 'linear' : 'none';
}

const round1 = (n: number) => Math.round(Math.max(0, n) * 10) / 10;

/**
 * Scales a whole-dish `RecipeNutrition` linearly by `factor` (e.g. when changing servings from 4 to 6 -> factor = 1.5).
 */
export function scaleNutrition(nutrition: RecipeNutrition, factor: number): RecipeNutrition {
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const scaled = (key: 'fiberG' | 'sugarG' | 'satFatG' | 'sodiumMg' | 'weightG', round: (n: number) => number) => {
    const v = nutrition[key];
    return v !== undefined && v !== null ? { [key]: round(v * f) } : {};
  };
  const whole = (n: number) => Math.round(Math.max(0, n));
  return {
    ...nutrition,
    calories: Math.round(Math.max(0, nutrition.calories * f)),
    proteinG: round1(nutrition.proteinG * f),
    carbsG: round1(nutrition.carbsG * f),
    fatG: round1(nutrition.fatG * f),
    ...scaled('fiberG', round1),
    ...scaled('sugarG', round1),
    ...scaled('satFatG', round1),
    ...scaled('sodiumMg', whole),
    ...scaled('weightG', whole),
  };
}

/** The nutrition extras (sugar, saturated fat, sodium, cooked weight): only the AI estimates them. */
export const NUTRITION_EXTRA_KEYS = ['sugarG', 'satFatG', 'sodiumMg', 'weightG'] as const;

/** The nutrition without the extras: the eight keys every app version writes. */
export function withoutNutritionExtras(n: RecipeNutrition): RecipeNutrition {
  const { sugarG: _sugar, satFatG: _satFat, sodiumMg: _sodium, weightG: _weight, ...rest } = n;
  void [_sugar, _satFat, _sodium, _weight];
  return rest;
}

// ---- front-of-pack traffic lights ----

export type Light = 'green' | 'amber' | 'red';
export const LIGHT_KEYS = ['fat', 'satFat', 'sugar', 'salt'] as const;
export type LightKey = (typeof LIGHT_KEYS)[number];

/**
 * UK FSA front-of-pack thresholds for FOODS, grams per 100 g: at or under `low` is green, over `high` is
 * red, amber in between (the "Guide to creating a front of pack nutrition label", 2016). The extra
 * per-portion red rule for portions over 100 g is not applied: these are home recipes, not packs.
 */
export const FSA_PER_100G: Record<LightKey, { low: number; high: number }> = {
  fat: { low: 3, high: 17.5 },
  satFat: { low: 1.5, high: 5 },
  sugar: { low: 5, high: 22.5 },
  salt: { low: 0.3, high: 1.5 },
};

export interface TrafficLights {
  /** Per 100 g of the cooked dish; null when that nutrient or the cooked weight (`weightG`) is unknown. */
  lights: Record<LightKey, Light | null>;
  /** Grams per 100 g (fat, sat fat and sugars to 0.1 g, salt to 0.01 g); null as for `lights`. */
  per100g: Record<LightKey, number | null>;
  /** Grams per serving; null when that nutrient or the number of servings is unknown (weight not needed). */
  perServing: Record<LightKey, number | null>;
}

/** Salt (g) from sodium (mg): salt = sodium × 2.5. */
export const saltGFromSodiumMg = (sodiumMg: number): number => (sodiumMg * 2.5) / 1000;

/**
 * Front-of-pack traffic lights for a whole dish's nutrition (see FSA_PER_100G), plus per-100 g and
 * per-serving amounts. Each light stands alone: a missing nutrient makes only its own light null. Pure.
 */
export function trafficLights(nutrition: RecipeNutrition | null | undefined, servings?: number | null): TrafficLights {
  const totals: Record<LightKey, number | null> = { fat: null, satFat: null, sugar: null, salt: null };
  if (nutrition) {
    const ok = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    totals.fat = ok(nutrition.fatG);
    totals.satFat = ok(nutrition.satFatG);
    totals.sugar = ok(nutrition.sugarG);
    const sodium = ok(nutrition.sodiumMg);
    totals.salt = sodium === null ? null : saltGFromSodiumMg(sodium);
  }
  const weight = nutrition && typeof nutrition.weightG === 'number' && Number.isFinite(nutrition.weightG) && nutrition.weightG > 0 ? nutrition.weightG : null;
  const portions = typeof servings === 'number' && Number.isFinite(servings) && servings > 0 ? servings : null;
  const round = (key: LightKey, n: number) => (key === 'salt' ? Math.round(n * 100) / 100 : Math.round(n * 10) / 10);
  const out: TrafficLights = {
    lights: { fat: null, satFat: null, sugar: null, salt: null },
    per100g: { fat: null, satFat: null, sugar: null, salt: null },
    perServing: { fat: null, satFat: null, sugar: null, salt: null },
  };
  for (const key of LIGHT_KEYS) {
    const total = totals[key];
    if (total === null) continue;
    if (weight !== null) {
      // × 100 first, then ÷ weight: keeps exact thresholds exact (17.5 g in 100 g is 17.5, not 17.500000000000004).
      const per100 = (total * 100) / weight;
      const { low, high } = FSA_PER_100G[key];
      out.lights[key] = per100 <= low ? 'green' : per100 > high ? 'red' : 'amber';
      out.per100g[key] = round(key, per100);
    }
    if (portions !== null) out.perServing[key] = round(key, total / portions);
  }
  return out;
}

/** Shown next to every nutrition figure (card, planner day summary, WhatsApp plan, advisor). */
export const NUTRITION_DISCLAIMER = 'הערכה בלבד, אינה ייעוץ תזונתי';

/**
 * Returns the per-serving nutritional breakdown given the whole-dish `nutrition` and `servings`.
 * Null when the number of servings is unknown: the whole dish is not "one serving".
 */
export function nutritionPerServing(
  nutrition: RecipeNutrition | null | undefined,
  servings: number | null | undefined,
): RecipeNutrition | null {
  if (!nutrition) return null;
  if (servings == null || !Number.isFinite(servings) || servings <= 0) return null;
  return scaleNutrition(nutrition, 1 / servings);
}

/**
 * Linearly updates `prevNutrition` when only ingredient quantities (`qty`) changed in the editor:
 * 1. If all quantities scaled by the same ratio `k`, scales `prevNutrition` by `k`.
 * 2. If specific known ingredients changed quantity, adds their exact linear delta (`(nextQty - prevQty)`)
 *    to `prevNutrition`.
 * 3. Returns `null` if a changed ingredient is unknown (signaling that full AI recalculation is needed).
 */
export function updateNutritionLinearly(
  prevGroups: readonly IngredientGroup[],
  nextGroups: readonly IngredientGroup[],
  prevNutrition: RecipeNutrition,
  units: readonly OptionItem[],
): RecipeNutrition | null {
  if (classifyIngredientChange(prevGroups, nextGroups) !== 'linear') return null;
  const prev = prevGroups.flatMap((g) => g.items.filter((i) => normalizeText(i.name) !== ''));
  const next = nextGroups.flatMap((g) => g.items.filter((i) => normalizeText(i.name) !== ''));

  // Check if all items scaled by a uniform ratio k
  const ratios: number[] = [];
  for (let i = 0; i < prev.length; i++) {
    const pq = prev[i]?.qty ?? null;
    const nq = next[i]?.qty ?? null;
    if (pq !== null && nq !== null && pq > 0 && nq > 0) {
      ratios.push(nq / pq);
    }
  }
  const firstRatio = ratios[0];
  if (firstRatio !== undefined && ratios.length === prev.length && ratios.every((r) => Math.abs(r - firstRatio) < 1e-4)) {
    return {
      ...scaleNutrition(prevNutrition, firstRatio),
      ingredientsFingerprint: buildIngredientsFingerprint(nextGroups),
    };
  }

  // Otherwise, apply per-ingredient linear delta for each modified row
  let dCal = 0;
  let dProt = 0;
  let dCarb = 0;
  let dFat = 0;
  let dFib = 0;

  for (let i = 0; i < prev.length; i++) {
    const p = prev[i];
    const n = next[i];
    if (!p || !n || p.qty === n.qty) continue;
    const pEst = estimateItemNutrition(p.name, p.qty, p.unitId, units);
    const nEst = estimateItemNutrition(n.name, n.qty, n.unitId, units);
    if (!pEst || !nEst) return null;
    dCal += nEst.calories - pEst.calories;
    dProt += nEst.proteinG - pEst.proteinG;
    dCarb += nEst.carbsG - pEst.carbsG;
    dFat += nEst.fatG - pEst.fatG;
    dFib += nEst.fiberG - pEst.fiberG;
  }

  // The local table has no sugar, saturated fat, sodium or cooked weight: rather than keep numbers that no
  // longer fit the ingredients, the extras are dropped until the next AI estimate.
  return {
    ...withoutNutritionExtras(prevNutrition),
    calories: Math.round(Math.max(0, prevNutrition.calories + dCal)),
    proteinG: round1(prevNutrition.proteinG + dProt),
    carbsG: round1(prevNutrition.carbsG + dCarb),
    fatG: round1(prevNutrition.fatG + dFat),
    ...(prevNutrition.fiberG !== undefined && prevNutrition.fiberG !== null
      ? { fiberG: round1(prevNutrition.fiberG + dFib) }
      : {}),
    ingredientsFingerprint: buildIngredientsFingerprint(nextGroups),
  };
}

/** A local estimate plus how many of the recipe's ingredients the table recognised (`matched` of `total`). */
export interface LocalNutritionEstimate {
  nutrition: RecipeNutrition;
  matched: number;
  total: number;
}

/**
 * Estimates whole-dish nutrition locally from the recipe's ingredients (used as an instant offline
 * fallback or when AI is unavailable). Returns null if no ingredients could be matched.
 */
export function estimateLocalNutrition(
  groups: readonly IngredientGroup[],
  units: readonly OptionItem[],
): RecipeNutrition | null {
  return estimateLocalNutritionWithCoverage(groups, units)?.nutrition ?? null;
}

/**
 * Same as `estimateLocalNutrition`, but also says how many ingredients were recognised out of how many
 * there are (optional and unnamed rows are not counted), so callers can tell a full estimate from a partial one.
 */
export function estimateLocalNutritionWithCoverage(
  groups: readonly IngredientGroup[],
  units: readonly OptionItem[],
): LocalNutritionEstimate | null {
  let total = 0;
  let matched = 0;
  let calories = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;
  let fiberG = 0;

  for (const g of groups) {
    for (const it of g.items) {
      if (it.optional || !it.name.trim()) continue;
      total += 1;
      const est = estimateItemNutrition(it.name, it.qty, it.unitId, units);
      if (!est) continue;
      matched += 1;
      calories += est.calories;
      proteinG += est.proteinG;
      carbsG += est.carbsG;
      fatG += est.fatG;
      fiberG += est.fiberG;
    }
  }

  if (matched === 0) return null;
  return {
    nutrition: {
      calories: Math.round(calories),
      proteinG: round1(proteinG),
      carbsG: round1(carbsG),
      fatG: round1(fatG),
      fiberG: round1(fiberG),
      ingredientsFingerprint: buildIngredientsFingerprint(groups),
      source: 'local',
    },
    matched,
    total,
  };
}
