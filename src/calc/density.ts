// Weight of one Israeli cup (240 ml) of common ingredients, for cup <-> gram conversion.
//
// Keys are ingredient dictionary ids (the `id` field in src/model/ingredients.ts), so a recipe
// line is mapped with lookupIngredient() and never by comparing display strings.
//
// Sources: figures are rounded to the nearest gram and follow the household-measure charts of
// King Arthur Baking ("Ingredient Weight Chart", US cup = 236.6 ml) and USDA FoodData Central
// ("1 cup" portions), rescaled to a 240 ml cup, plus the reference values given in the project
// brief (flour, sugar, brown/powdered sugar, butter, oil, water, honey, rice, oats, cocoa,
// semolina, ground almonds). They were entered from memory of those charts and NOT re-checked
// against the live pages. Where sources disagree the common kitchen practice wins (flour is
// scooped, not sifted: 140 g rather than the 120 g of the spooned-and-levelled method).
// Real weight varies by 5-10% with brand, moisture and packing: a sensible default for
// conversion hints, never for precise pastry work. Verify against the family's own scales
// before presenting any of it as a fact.

import { lookupIngredient } from '../model/diet';
import { normalizeText } from '../model/normalize';
import { ISRAELI_CUP_ML, convertVolume } from './units';
import type { VolumeKey } from './units';

export const DENSITY_G_PER_CUP: Record<string, number> = {
  // ---- Flours, starches, leavening ----
  flour: 140, // white / all-purpose, scooped
  'whole-wheat-flour': 130,
  'almond-flour': 100, // ground almonds
  cornstarch: 130,
  'potato-starch': 160,
  'baking-powder': 230,
  'baking-soda': 280,
  cocoa: 100, // unsweetened cocoa powder
  breadcrumbs: 110, // dry

  // ---- Sugars and sweeteners ----
  sugar: 200, // granulated
  'brown-sugar': 220, // firmly packed
  'powdered-sugar': 120, // unsifted
  honey: 340,
  silan: 340, // date syrup
  'maple-syrup': 320,
  jam: 320,
  'condensed-milk': 310, // sweetened

  // ---- Fats and oils ----
  oil: 216, // vegetable oil, 0.9 g/ml
  'olive-oil': 216,
  'coconut-oil': 220, // melted
  butter: 227, // 1 US cup = 227 g, the standard butter figure
  margarine: 227,

  // ---- Liquids and dairy ----
  water: 240,
  milk: 245,
  cream: 240,
  'sour-cream': 235,
  yogurt: 245,
  cottage: 225,
  'cream-cheese': 230,
  parmesan: 100, // finely grated
  cheddar: 115, // shredded

  // ---- Spreads and pastes ----
  tahini: 240,
  'peanut-butter': 255,
  'tomato-paste': 260,

  // ---- Grains, legumes (dry, uncooked) ----
  rice: 190, // uncooked white rice
  bulgur: 150,
  couscous: 175,
  quinoa: 170,
  oats: 90, // rolled oats
  semolina: 170,
  polenta: 160,
  lentils: 190,
  'red-lentils': 190,
  chickpeas: 200, // dried

  // ---- Seasoning and dried fruit ----
  salt: 290, // fine table salt; coarse or flaked salt weighs far less
  raisins: 150,

  // ---- Nuts, seeds, chocolate, coconut ----
  almonds: 145, // whole; sliced or chopped weigh less
  walnuts: 120, // chopped
  pecans: 110, // chopped
  peanuts: 145,
  sesame: 145,
  'sunflower-seeds': 140, // hulled
  'dark-chocolate': 170, // chips or chopped
  coconut: 80, // shredded, unsweetened
};

// Forms that share a dictionary entry with the dry or common one but have a very different
// weight per cup. For these there is no honest answer, so densityForName returns null.
const EXCLUDED: readonly RegExp[] = [
  /מבושל/, // cooked rice, lentils, quinoa, chickpeas ...
  /\bcooked\b/,
  /מי קוקוס/, // coconut water
  /coconut water/,
  /מרציפ/, // marzipan
  /\bmarzipan\b/,
  /קרח/, // ice
  /\bice\b/,
  /ספריי/, // cooking spray
  /\bspray\b/,
];

export interface DensityMatch {
  id: string;
  gPerCup: number;
}

/** Density for an ingredient name such as "2 כוסות קמח לבן", or null when unknown or unreliable. */
export function densityForName(name: string): DensityMatch | null {
  const entry = lookupIngredient(name);
  if (!entry || !Object.hasOwn(DENSITY_G_PER_CUP, entry.id)) return null;
  const gPerCup = DENSITY_G_PER_CUP[entry.id];
  if (gPerCup === undefined) return null;
  const norm = normalizeText(name);
  if (EXCLUDED.some((re) => re.test(norm))) return null;
  return { id: entry.id, gPerCup };
}

function validDensity(gPerCup: number): boolean {
  return Number.isFinite(gPerCup) && gPerCup > 0;
}

/** Grams in `cups` cups. NaN when the density is missing or invalid. */
export function cupsToGrams(cups: number, gPerCup: number): number {
  return validDensity(gPerCup) ? cups * gPerCup : Number.NaN;
}

/** Cups in `g` grams. NaN when the density is missing or invalid. */
export function gramsToCups(g: number, gPerCup: number): number {
  return validDensity(gPerCup) ? g / gPerCup : Number.NaN;
}

/** Grams in `value` of any volume unit. NaN when the density is missing or invalid. */
export function volumeToGrams(value: number, key: VolumeKey, gPerCup: number): number {
  return validDensity(gPerCup) ? (convertVolume(value, key, 'ml') / ISRAELI_CUP_ML) * gPerCup : Number.NaN;
}

/** Volume (in `key`) of `g` grams. NaN when the density is missing or invalid. */
export function gramsToVolume(g: number, key: VolumeKey, gPerCup: number): number {
  return validDensity(gPerCup) ? convertVolume(g / gPerCup, 'cup', key) : Number.NaN;
}
