import { scaleQty } from '../calc/fractions';
import { densityForName, volumeToGrams } from '../calc/density';
import { bestVolume, convertMass, convertVolume, isMassKey, isVolumeKey, type MassKey, type VolumeKey } from '../calc/units';
import { lookupIngredient } from '../model/diet';
import { labelKey, normalizeText } from '../model/normalize';
import { findBySystemKey, type OptionItem } from '../model/options';
import { LIMITS, type Recipe } from '../model/recipe';
import { juiceToFruit } from './produce';

// Shopping list logic (PLAN.md §4 item 10, Phase 6). Pure: recipes → scaled lines → merged with
// each other and with what the list already has. The same ingredient (by the ingredient
// dictionary, else by its normalised name) merges when the units are compatible: the same unit,
// volume with volume, mass with mass, and volume with mass when the dictionary knows a density
// (Phase 4 conversion functions). Units and aisles are found by systemKey, never by label.

export const SHOPPING_LIMITS = { name: 60, itemName: LIMITS.ingredientName, fromRecipes: 20, items: 300, qty: LIMITS.qty } as const;

export interface ShoppingLine {
  name: string;
  qty: number | null;
  unitId: string | null;
  aisleId: string | null;
  fromRecipeIds: string[];
}

export interface ShoppingItem extends ShoppingLine {
  id: string;
  checked: boolean;
  addedBy: string;
  /** When it was added (ms); null while the server time is pending. Missing on items built in memory. */
  addedAtMs?: number | null;
}

export interface RecipePick {
  recipe: Recipe;
  /** Servings to shop for; null keeps the recipe's amounts. */
  servings: number | null;
}

// ---- which ingredient is it ----

/** Same key = same ingredient: the dictionary entry, else the normalised name. */
export function ingredientKey(name: string): string {
  const entry = lookupIngredient(name);
  return entry ? `dict:${entry.id}` : `name:${labelKey(name)}`;
}

// ---- aisles (systemKeys of the seeded aisle list, src/model/options.ts) ----

const AISLE_BY_CLASS: Record<string, string> = { meat: 'meat', fish: 'fish', dairy: 'dairy', egg: 'dairy', honey: 'canned' };
const AISLE_GROUPS: Record<string, string[]> = {
  produce: [
    'tomato', 'cucumber', 'onion', 'green-onion', 'garlic', 'potato', 'sweet-potato', 'carrot', 'zucchini', 'eggplant', 'bell-pepper', 'hot-pepper',
    'cabbage', 'cauliflower', 'broccoli', 'spinach', 'lettuce', 'celery', 'beet', 'pumpkin', 'corn', 'mushroom', 'leek', 'kohlrabi', 'radish', 'fennel',
    'artichoke', 'green-beans', 'peas', 'parsley', 'cilantro', 'dill', 'mint', 'basil', 'thyme', 'rosemary', 'sage', 'herbs', 'lemon', 'orange', 'lime',
    'grapefruit', 'apple', 'banana', 'strawberry', 'berries', 'cherries', 'pear', 'peach', 'plum', 'apricot', 'grapes', 'pomegranate', 'watermelon',
    'melon', 'mango', 'avocado', 'pineapple', 'tropical-fruit',
  ],
  dairy: ['tofu', 'seitan', 'vegan-cheese', 'vegan-yogurt', 'vegan-cream', 'soy-milk', 'almond-milk', 'oat-milk', 'rice-milk', 'margarine'],
  bakery: ['bread', 'pita', 'matzo'],
  baking: [
    'flour', 'whole-wheat-flour', 'almond-flour', 'cornstarch', 'potato-starch', 'baking-powder', 'baking-soda', 'yeast', 'agar', 'vanilla', 'vanilla-sugar', 'floral-water', 'cocoa',
    'dark-chocolate', 'milk-chocolate', 'sugar', 'brown-sugar', 'powdered-sugar', 'sweetener', 'breadcrumbs', 'nutritional-yeast', 'coconut',
    'cocoa-butter', 'poppy-seeds', 'chia', 'flaxseed', 'gelatin', 'milk-powder',
  ],
  dry: [
    'chickpeas', 'falafel', 'lentils', 'red-lentils', 'white-beans', 'kidney-beans', 'fava-beans', 'split-peas', 'soybeans', 'rice', 'bulgur', 'couscous',
    'ptitim', 'quinoa', 'oats', 'semolina', 'polenta', 'ancient-grains', 'pasta', 'rice-noodles', 'egg-noodles', 'almonds', 'walnuts', 'pecans',
    'hazelnuts', 'cashews', 'peanuts', 'pistachios', 'pine-nuts', 'sesame', 'sunflower-seeds', 'pumpkin-seeds', 'raisins', 'dates', 'figs', 'prunes',
    'cranberries',
  ],
  spices: [
    'salt', 'black-pepper', 'chili-flakes', 'cumin', 'paprika', 'turmeric', 'saffron', 'cinnamon', 'ginger', 'nutmeg', 'cloves', 'cardamom', 'sumac',
    'zaatar', 'curry', 'spice-mixes', 'nigella', 'coriander-seed', 'oregano', 'bay-leaf', 'vegetable-stock', 'meat-stock',
  ],
  oils: ['oil', 'olive-oil', 'sesame-oil', 'coconut-oil', 'vinegar', 'soy-sauce', 'hot-sauce', 'mustard', 'ketchup', 'mayonnaise', 'fish-sauce', 'miso'],
  canned: ['tomato-paste', 'pickles', 'olives', 'capers', 'jam', 'silan', 'maple-syrup', 'tahini', 'halva', 'peanut-butter', 'nut-butter', 'coconut-milk', 'coconut-cream', 'condensed-milk'],
  frozen: ['ice-cream'],
  drinks: ['water', 'coffee', 'tea'],
};
const AISLE_BY_ID = new Map<string, string>(Object.entries(AISLE_GROUPS).flatMap(([aisle, ids]) => ids.map((id) => [id, aisle] as [string, string])));

/** The aisle systemKey for an ingredient name, or null when the dictionary doesn't know it. */
export function aisleKeyFor(name: string): string | null {
  const entry = lookupIngredient(name);
  if (!entry) return null;
  return AISLE_BY_ID.get(entry.id) ?? AISLE_BY_CLASS[entry.animal] ?? null;
}

export function aisleIdFor(name: string, aisles: readonly OptionItem[]): string | null {
  const key = aisleKeyFor(name);
  const item = key ? findBySystemKey(aisles, key) : undefined;
  return item && !item.archived ? item.id : null;
}

// ---- amounts ----

type Dim = { kind: 'volume'; key: VolumeKey } | { kind: 'mass'; key: MassKey } | { kind: 'other'; unitId: string | null };

function dimOf(unitId: string | null, units: readonly OptionItem[]): Dim {
  const key = unitId ? units.find((u) => u.id === unitId)?.systemKey : null;
  if (key && isVolumeKey(key)) return { kind: 'volume', key };
  if (key && isMassKey(key)) return { kind: 'mass', key };
  return { kind: 'other', unitId };
}

const unitIdOf = (key: string, units: readonly OptionItem[]) => findBySystemKey(units, key)?.id ?? null;
const clampQty = (q: number) => Math.min(SHOPPING_LIMITS.qty, Math.round(q * 1000) / 1000);
const mergeIds = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])].slice(-SHOPPING_LIMITS.fromRecipes);

/**
 * Two amounts of the same ingredient as one, or null when the units don't mix (pieces and grams,
 * cups and grams of something with no known density). A missing amount ("to taste") adds nothing.
 */
export function combine(a: Pick<ShoppingLine, 'qty' | 'unitId' | 'name'>, b: Pick<ShoppingLine, 'qty' | 'unitId'>, units: readonly OptionItem[]): { qty: number | null; unitId: string | null } | null {
  if (a.unitId === b.unitId) return { qty: a.qty === null && b.qty === null ? null : clampQty((a.qty ?? 0) + (b.qty ?? 0)), unitId: a.unitId };
  const da = dimOf(a.unitId, units);
  const db = dimOf(b.unitId, units);
  if (a.qty === null || b.qty === null) {
    // "salt to taste" next to "1 tsp salt": keep the measured one.
    if (da.kind === 'other' && a.qty === null) return { qty: b.qty, unitId: b.unitId };
    if (db.kind === 'other' && b.qty === null) return { qty: a.qty, unitId: a.unitId };
  }
  const qa = a.qty ?? 0;
  const qb = b.qty ?? 0;
  if (da.kind === 'volume' && db.kind === 'volume') {
    const ml = convertVolume(qa, da.key, 'ml') + convertVolume(qb, db.key, 'ml');
    const best = bestVolume(ml);
    const bestId = unitIdOf(best.key, units);
    if (bestId) return { qty: clampQty(best.value), unitId: bestId };
    const mlId = unitIdOf('ml', units);
    return mlId ? { qty: clampQty(ml), unitId: mlId } : null;
  }
  if (da.kind === 'mass' && db.kind === 'mass') return massOf(convertMass(qa, da.key, 'g') + convertMass(qb, db.key, 'g'), units);
  // Cups of flour plus grams of flour: through the dictionary's density, in grams.
  const density = densityForName(a.name);
  if (density) {
    if (da.kind === 'volume' && db.kind === 'mass') return massOf(volumeToGrams(qa, da.key, density.gPerCup) + convertMass(qb, db.key, 'g'), units);
    if (da.kind === 'mass' && db.kind === 'volume') return massOf(convertMass(qa, da.key, 'g') + volumeToGrams(qb, db.key, density.gPerCup), units);
  }
  return null;
}

function massOf(grams: number, units: readonly OptionItem[]): { qty: number; unitId: string } | null {
  if (!Number.isFinite(grams)) return null;
  const kg = unitIdOf('kg', units);
  if (grams >= 1000 && kg) return { qty: clampQty(grams / 1000), unitId: kg };
  const g = unitIdOf('g', units);
  return g ? { qty: clampQty(Math.round(grams)), unitId: g } : null;
}

// ---- recipes → lines ----

// Words that, alone, make a name "water": "מים רותחים", "מי ברז", "מים (פושרים)". Every word must be one
// of these, so "מי ורדים", "מי סודה", "מי קוקוס", "קוביות קרח" and "תירס במים" are products, not water.
const WATER_WORDS = new Set(
  ['מים', 'מי', 'ברז', 'מהברז', 'מברז', 'רותחים', 'רותחות', 'קרים', 'חמים', 'פושרים', 'צוננים', 'חמימים', 'לפי', 'הצורך', 'צורך', 'מעט', 'קצת', 'כמות', 'מספיקה', 'מסוננים'].map((w) => normalizeText(w)),
);

/** Plain water: it is not bought, so it never goes on the shopping list. */
export function isPlainWater(name: string): boolean {
  const norm = normalizeText(name);
  if (!norm || lookupIngredient(name)?.id !== 'water') return false;
  const words = norm.split(' ');
  return words.length <= 6 && words.every((w) => WATER_WORDS.has(w));
}

export interface CollectedLines {
  lines: ShoppingLine[];
  /** How many water ingredients were left out (so the screen can say so). */
  waterSkipped: number;
}

/**
 * Every ingredient of the picked recipes, scaled to the servings asked, merged where possible.
 * Water is skipped (and counted); juice and zest of a lemon, lime or orange become whole fruit.
 */
export function collectLines(picks: readonly RecipePick[], units: readonly OptionItem[], aisles: readonly OptionItem[]): CollectedLines {
  const out: (ShoppingLine & { key: string })[] = [];
  let waterSkipped = 0;
  const pieceId = unitIdOf('piece', units);
  for (const { recipe, servings } of picks) {
    const scaled = !!(recipe.servings && servings && servings !== recipe.servings);
    const factor = scaled && recipe.servings && servings ? servings / recipe.servings : 1;
    for (const g of recipe.ingredientGroups) {
      for (const i of g.items) {
        const written = i.name.trim().slice(0, SHOPPING_LIMITS.itemName);
        if (!written) continue;
        if (isPlainWater(written)) {
          waterSkipped++;
          continue;
        }
        const qty = scaled && recipe.servings && servings ? scaleQty(i.qty, recipe.servings, servings) : i.qty;
        const unitKey = i.unitId ? (units.find((u) => u.id === i.unitId)?.systemKey ?? null) : null;
        const fruit = juiceToFruit(written, qty, unitKey, factor);
        const name = fruit ? fruit.name : written;
        const line = fruit
          ? { name, qty: clampQty(fruit.qty), unitId: pieceId, aisleId: aisleIdFor(name, aisles), fromRecipeIds: [recipe.id], key: ingredientKey(name) }
          : { name, qty: qty === null ? null : clampQty(qty), unitId: i.unitId, aisleId: aisleIdFor(name, aisles), fromRecipeIds: [recipe.id], key: ingredientKey(name) };
        const same = out.find((o) => o.key === line.key && combine(o, line, units) !== null);
        if (same) {
          const c = combine(same, line, units);
          if (c) Object.assign(same, c, { fromRecipeIds: mergeIds(same.fromRecipeIds, line.fromRecipeIds) });
        } else {
          out.push(line);
        }
      }
    }
  }
  return { lines: out.map((l) => ({ name: l.name, qty: l.qty, unitId: l.unitId, aisleId: l.aisleId, fromRecipeIds: l.fromRecipeIds })), waterSkipped };
}

/** The lines only (see collectLines). */
export function linesFromRecipes(picks: readonly RecipePick[], units: readonly OptionItem[], aisles: readonly OptionItem[]): ShoppingLine[] {
  return collectLines(picks, units, aisles).lines;
}

export interface MergePlan {
  updates: { id: string; qty: number | null; unitId: string | null; fromRecipeIds: string[] }[];
  creates: ShoppingLine[];
}

/**
 * New lines against what the list already has: an unchecked item of the same ingredient with a
 * compatible unit grows; anything else becomes a new item. Checked items ("already have it")
 * are left alone, so a new need shows up as a line to buy.
 */
export function mergeIntoList(existing: readonly ShoppingItem[], lines: readonly ShoppingLine[], units: readonly OptionItem[]): MergePlan {
  const pending = new Map<string, MergePlan['updates'][number] & { name: string }>();
  const creates: ShoppingLine[] = [];
  for (const line of lines) {
    const key = ingredientKey(line.name);
    let merged = false;
    for (const item of existing) {
      if (item.checked || ingredientKey(item.name) !== key) continue;
      const current = pending.get(item.id) ?? { id: item.id, qty: item.qty, unitId: item.unitId, fromRecipeIds: item.fromRecipeIds, name: item.name };
      const c = combine(current, line, units);
      if (!c) continue;
      pending.set(item.id, { ...current, ...c, fromRecipeIds: mergeIds(current.fromRecipeIds, line.fromRecipeIds) });
      merged = true;
      break;
    }
    if (!merged) creates.push(line);
  }
  return { updates: [...pending.values()].map((u) => ({ id: u.id, qty: u.qty, unitId: u.unitId, fromRecipeIds: u.fromRecipeIds })), creates };
}

// ---- display order ----

export interface AisleGroup<T> {
  aisleId: string | null;
  items: T[];
}

/** Unchecked items grouped by the family's aisle order (unknown aisles last), names A–Z inside. */
export function groupByAisle<T extends Pick<ShoppingItem, 'aisleId' | 'name'>>(items: readonly T[], aisles: readonly OptionItem[]): AisleGroup<T>[] {
  const order = new Map(aisles.map((a, i) => [a.id, i]));
  const rank = (id: string | null) => (id !== null && order.has(id) ? (order.get(id) as number) : Number.MAX_SAFE_INTEGER);
  const groups = new Map<string | null, T[]>();
  for (const it of items) {
    const id = it.aisleId !== null && order.has(it.aisleId) ? it.aisleId : null;
    groups.set(id, [...(groups.get(id) ?? []), it]);
  }
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([aisleId, list]) => ({ aisleId, items: [...list].sort((x, y) => x.name.localeCompare(y.name, 'he')) }));
}
