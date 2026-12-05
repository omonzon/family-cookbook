// "תכנון שבוע אוטומטי" (FEATURE_PLAN_RECIME row 5): proposes recipes for the empty meals of a week,
// locally, with no AI: nothing leaves the device and there is no quota. Pure and deterministic for a
// seed, so the tests and a "בנה מחדש" give reproducible weeks.
//
// Rules: only empty cells are filled; no trash; one recipe per version group; the filters (total
// time, tags by option id); no recipe (group) twice in the week; the previous two weeks' recipes
// only when nothing else is left; the main ingredients spread; never past the 84 meals of a week.

import { nutritionPerServing } from '../calc/nutrition';
import { lookupIngredientMatch } from '../model/diet';
import { normalizeText } from '../model/normalize';
import type { OptionItem } from '../model/options';
import { ID_RE, KASHRUT_LABELS, type Recipe } from '../model/recipe';
import { DAYS, PLAN_LIMITS, cellKey, parseCellKey, type Cells, type Day } from './week';

export const TAG_LISTS = ['course', 'diet', 'mainIngredient', 'occasion'] as const;
export type TagList = (typeof TAG_LISTS)[number];
const FIELD = { course: 'courseIds', diet: 'dietIds', mainIngredient: 'mainIngredientIds', occasion: 'occasionIds' } as const;

export interface AutoFilters {
  /** prep + cook, in minutes; null = any. */
  maxTotalMin: number | null;
  /** Leave out recipes with no time at all (else they pass the time filter). */
  knownTimeOnly: boolean;
  /** Option ids per list: any chosen course / main ingredient / occasion, and every chosen diet. */
  tags: Partial<Record<TagList, string[]>>;
  /** Protein per serving (g) wanted at lunch and dinner; null = no target. Optional for old callers. */
  proteinMinG?: number | null;
}
export const NO_FILTERS: AutoFilters = { maxTotalMin: null, knownTimeOnly: false, tags: {}, proteinMinG: null };
/** The dialog's starting protein target for lunch and dinner, per serving. */
export const DEFAULT_PROTEIN_G = 20;
export const PROTEIN_MAX_G = 200;

export interface AutoPlanInput {
  recipes: readonly Recipe[];
  /** The week as it is now. */
  cells: Cells;
  /** The cells to fill, in order (see targetCells); filled ones are skipped. */
  targets: readonly string[];
  filters: AutoFilters;
  /** Recipe ids planned in the previous weeks: used only when nothing else is left. */
  recent: readonly string[];
  seed: number;
  /** The family's diet options: with them a chosen diet is also checked against the ingredients. */
  diets?: readonly OptionItem[];
  /** The family's meals: their systemKey tells which cells are lunch and dinner (the protein target). */
  meals?: readonly OptionItem[];
  /** Recipe ids never to propose (the AI check found they don't fit). */
  banned?: readonly string[];
}

export interface Excluded {
  id: string;
  /** Hebrew, e.g. "טבעוני: מכיל חזה עוף". */
  reasons: string[];
}

/** cell key → recipe id */
export type Proposal = Record<string, string>;

export interface AutoPlanResult {
  proposal: Proposal;
  /** Empty target cells left empty for lack of suitable recipes. */
  shortage: number;
  /** Recipes (one per version group) that could be proposed this week. */
  suitable: number;
  /** Empty target cells left out because the week already has 84 meals in use. */
  noRoom: number;
  /** Recipes with the chosen diet tags whose ingredients or kashrut contradict a chosen diet (none of their group could be used). */
  excluded: Excluded[];
}

/** A small seeded PRNG (mulberry32): the same seed, the same week. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The cells to fill: chosen days × chosen meals (visible ones only), plus Shabbat lunch; day order, then meal order. */
export function targetCells(days: readonly Day[], mealIds: readonly string[], shabbatLunch: boolean, meals: readonly OptionItem[]): string[] {
  const visible = [...meals].filter((m) => !m.archived && !m.hidden).sort((a, b) => a.order - b.order);
  const chosen = new Set(mealIds);
  const lunch = visible.find((m) => m.systemKey === 'lunch')?.id;
  const out: string[] = [];
  for (const day of DAYS) {
    if (!days.includes(day)) continue;
    for (const m of visible) if (chosen.has(m.id) || (shabbatLunch && day === 'sat' && m.id === lunch)) out.push(cellKey(day, m.id));
  }
  return out;
}

const totalMin = (r: Recipe): number | null => (r.prepMin === null && r.cookMin === null ? null : (r.prepMin ?? 0) + (r.cookMin ?? 0));

/** Live recipes that pass the time and tag filters (the tags only, not the ingredients). */
function taggedRecipes(recipes: readonly Recipe[], f: AutoFilters): Recipe[] {
  return recipes.filter((r) => {
    if (r.deletedAt) return false;
    const t = totalMin(r);
    if (t === null ? f.knownTimeOnly : f.maxTotalMin !== null && t > f.maxTotalMin) return false;
    for (const list of TAG_LISTS) {
      const want = f.tags[list] ?? [];
      if (!want.length) continue;
      const has = r[FIELD[list]];
      if (list === 'diet' ? !want.every((id) => has.includes(id)) : !want.some((id) => has.includes(id))) return false;
    }
    return true;
  });
}

// ---- the diet check against the ingredients (deterministic, no AI) ----
// A tag can be wrong (an AI import, a #vegan hashtag, a copied version): the ingredients decide.
// Only what the dictionary knows excludes; an unknown name never does (the AI check can look).

/** The diets the check understands, by systemKey (never by label). */
export const CHECKED_DIETS = ['vegan', 'vegetarian', 'gluten-free', 'lactose-free'] as const;
type CheckedDiet = (typeof CHECKED_DIETS)[number];
const DIET_LABEL: Record<CheckedDiet, string> = { vegan: 'טבעוני', vegetarian: 'צמחוני', 'gluten-free': 'ללא גלוטן', 'lactose-free': 'ללא לקטוז' };

const norm = (forms: readonly string[]) => new Set(forms.map(normalizeText));
/** Dictionary entries that are wheat (or barley, rye, spelt) in every form. */
const GLUTEN_IDS = new Set(['whole-wheat-flour', 'breadcrumbs', 'bread', 'pita', 'matzo', 'bulgur', 'couscous', 'semolina', 'pasta', 'egg-noodles']);
/** Mixed entries: only these forms hold gluten ("קמח" yes, "קמח אורז" no). */
const GLUTEN_FORMS: Record<string, ReadonlySet<string>> = {
  flour: norm(['קמח', 'קמח לבן', 'קמח חיטה', 'קמח רגיל', 'קמח לכל מטרה', 'קמח תופח', 'קמח עצמי', 'קמח כוסמין', 'קמח שיפון', 'flour', 'white flour', 'all purpose flour', 'plain flour', 'self raising flour', 'rye flour', 'spelt flour']),
  ptitim: norm(['פתיתים', 'ptitim', 'toasted pasta pearls']),
  'rice-noodles': norm(['אודון', 'אטריות אודון', 'רמן', 'udon', 'ramen']),
  cornstarch: norm(['עמילן חיטה', 'wheat starch']),
};
const FREE_OF = { gluten: norm(['ללא גלוטן', 'נטול גלוטן', 'gluten free']), lactose: norm(['ללא לקטוז', 'נטול לקטוז', 'lactose free']) };
const says = (name: string, phrases: ReadonlySet<string>) => {
  const n = normalizeText(name);
  for (const p of phrases) if (n.includes(p)) return true;
  return false;
};

function hasGluten(entryId: string, form: string): boolean {
  if (GLUTEN_IDS.has(entryId)) return true;
  return GLUTEN_FORMS[entryId]?.has(form) ?? false;
}

/** Does one ingredient contradict the diet? */
function contradicts(diet: CheckedDiet, name: string): boolean {
  const m = lookupIngredientMatch(name);
  if (!m) return false;
  const a = m.entry.animal;
  if (diet === 'vegan') return a !== 'none';
  if (diet === 'vegetarian') return a === 'meat' || a === 'fish';
  if (diet === 'lactose-free') return a === 'dairy' && !says(name, FREE_OF.lactose);
  return hasGluten(m.entry.id, m.form) && !says(name, FREE_OF.gluten);
}

/**
 * Why the recipe does not fit the chosen diets (by systemKey), one Hebrew reason per diet: the
 * first ingredient that contradicts it, else its kashrut. Optional ingredients don't count (they
 * can be left out). Empty when nothing known contradicts.
 */
export function dietConflicts(r: Pick<Recipe, 'ingredientGroups' | 'kashrut'>, systemKeys: ReadonlySet<string>): string[] {
  const names = r.ingredientGroups.flatMap((g) => g.items.filter((i) => !i.optional && normalizeText(i.name) !== '').map((i) => i.name.trim()));
  const out: string[] = [];
  for (const diet of CHECKED_DIETS) {
    if (!systemKeys.has(diet)) continue;
    const bad = names.find((n) => contradicts(diet, n));
    const kashrutBad = (diet === 'vegan' && (r.kashrut === 'meat' || r.kashrut === 'dairy')) || (diet === 'vegetarian' && r.kashrut === 'meat');
    if (bad) out.push(`${DIET_LABEL[diet]}: מכיל ${bad.slice(0, 60)}`);
    else if (kashrutBad && r.kashrut) out.push(`${DIET_LABEL[diet]}: מסומן ${KASHRUT_LABELS[r.kashrut]}`);
  }
  return out;
}

/** systemKeys of the chosen diet ids (an id the family list lacks, or a diet with no key, checks nothing). */
function chosenDietKeys(f: AutoFilters, diets: readonly OptionItem[] | undefined): Set<string> {
  const want = new Set(f.tags.diet ?? []);
  return new Set((diets ?? []).filter((d) => want.has(d.id) && d.systemKey).map((d) => d.systemKey as string));
}

/** Live recipes that pass the filters; with the diet options, also the ingredient check. */
export function suitableRecipes(recipes: readonly Recipe[], f: AutoFilters, diets?: readonly OptionItem[]): Recipe[] {
  const keys = chosenDietKeys(f, diets);
  const tagged = taggedRecipes(recipes, f);
  return keys.size ? tagged.filter((r) => dietConflicts(r, keys).length === 0) : tagged;
}

/** Protein per serving (g, whole numbers), or null when the nutrition or the servings are unknown. */
export function proteinPerServingG(r: Pick<Recipe, 'nutrition' | 'servings'>): number | null {
  const p = nutritionPerServing(r.nutrition, r.servings);
  return p ? Math.round(p.proteinG) : null;
}

const groupOf = (r: Pick<Recipe, 'id' | 'parentRecipeId'>) => r.parentRecipeId ?? r.id;

interface Ctx {
  /** One recipe per group, not in the week yet, in the seed's order. */
  pool: Recipe[];
  recent: Set<string>;
  /** Main-ingredient counts of the week as it is. */
  baseUsage: Map<string, number>;
  byId: Map<string, Recipe>;
  excluded: Excluded[];
  /** The protein target per serving for a cell: lunch and dinner only, null for the rest. */
  targetOf: (cell: string) => number | null;
}

const PROTEIN_MEALS = new Set(['lunch', 'dinner']);

function context(inp: AutoPlanInput): Ctx {
  const byId = new Map(inp.recipes.map((r) => [r.id, r]));
  const group = (id: string) => {
    const r = byId.get(id);
    return r ? groupOf(r) : id;
  };
  const inWeek = new Set(Object.values(inp.cells).flatMap((l) => l.map(group)));
  const baseUsage = new Map<string, number>();
  for (const id of Object.values(inp.cells).flat()) for (const ing of byId.get(id)?.mainIngredientIds ?? []) baseUsage.set(ing, (baseUsage.get(ing) ?? 0) + 1);
  const banned = new Set(inp.banned ?? []);
  const notBanned = inp.recipes.filter((r) => !banned.has(r.id));
  const suitable = suitableRecipes(notBanned, inp.filters, inp.diets);
  // One per version group: the original when it passes, else the oldest version that does.
  const seen = new Set<string>();
  const ordered = [...suitable].sort(
    (a, b) => Number(a.parentRecipeId !== null) - Number(b.parentRecipeId !== null) || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || a.id.localeCompare(b.id),
  );
  const pool: Recipe[] = [];
  for (const r of ordered) {
    const g = groupOf(r);
    if (seen.has(g) || inWeek.has(g)) continue;
    seen.add(g);
    pool.push(r);
  }
  // Fisher–Yates with the seed, over a stable order (by id), so the order of `recipes` does not matter.
  pool.sort((a, b) => a.id.localeCompare(b.id));
  const rnd = mulberry32(inp.seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j] as Recipe, pool[i] as Recipe];
  }
  // "לא נכללו": tagged for the diet but the ingredients say otherwise, and no version of the group fits.
  const keys = chosenDietKeys(inp.filters, inp.diets);
  const fitting = new Set(suitable.map(groupOf));
  const excluded: Excluded[] = [];
  if (keys.size) {
    for (const r of taggedRecipes(notBanned, inp.filters)) {
      if (fitting.has(groupOf(r))) continue;
      const reasons = dietConflicts(r, keys);
      if (reasons.length) excluded.push({ id: r.id, reasons });
    }
  }
  const target = inp.filters.proteinMinG ?? null;
  const proteinMeals = new Set((inp.meals ?? []).filter((m) => m.systemKey !== null && PROTEIN_MEALS.has(m.systemKey)).map((m) => m.id));
  const targetOf = (cell: string) => {
    const p = parseCellKey(cell);
    return target !== null && p && proteinMeals.has(p.mealId) ? target : null;
  };
  return { pool, recent: new Set(inp.recent.map(group)), baseUsage, byId, excluded, targetOf };
}

/** 0: reaches the target (or no target), 1: unknown protein, 2: known and below it. */
function proteinTier(r: Recipe, target: number | null): number {
  if (target === null) return 0;
  const p = proteinPerServingG(r);
  return p === null ? 1 : p >= target ? 0 : 2;
}

/**
 * The best recipe of the pool not excluded: not recent first, then (lunch and dinner with a target)
 * enough protein, then unknown, then low; then the least-used main ingredients, then the seed's order.
 */
function best(ctx: Ctx, exclude: ReadonlySet<string>, usage: ReadonlyMap<string, number>, target: number | null = null): Recipe | null {
  let pick: Recipe | null = null;
  let score = Number.POSITIVE_INFINITY;
  for (const r of ctx.pool) {
    if (exclude.has(groupOf(r))) continue;
    const s = (ctx.recent.has(groupOf(r)) ? 1_000_000 : 0) + proteinTier(r, target) * 10_000 + r.mainIngredientIds.reduce((n, id) => n + (usage.get(id) ?? 0), 0);
    if (s < score) {
      pick = r;
      score = s;
    }
  }
  return pick;
}

function countIngredients(usage: Map<string, number>, r: Recipe | undefined) {
  for (const id of r?.mainIngredientIds ?? []) usage.set(id, (usage.get(id) ?? 0) + 1);
}

/** Fills `cells` around the `kept` proposal (lunch and dinner with a target first, so they get the protein); the result in `order`. */
function fillCells(ctx: Ctx, kept: Proposal, cells: readonly string[], order: readonly string[]): Proposal {
  const usage = new Map(ctx.baseUsage);
  const taken = new Set<string>();
  for (const id of Object.values(kept)) {
    const r = ctx.byId.get(id);
    taken.add(r ? groupOf(r) : id);
    countIngredients(usage, r);
  }
  const filled: Proposal = { ...kept };
  const first = [...cells].sort((a, b) => Number(ctx.targetOf(a) === null) - Number(ctx.targetOf(b) === null));
  for (const k of first) {
    const r = best(ctx, taken, usage, ctx.targetOf(k));
    if (!r) break;
    filled[k] = r.id;
    taken.add(groupOf(r));
    countIngredients(usage, r);
  }
  const out: Proposal = {};
  for (const k of order) {
    const id = filled[k];
    if (id) out[k] = id;
  }
  return out;
}

export function autoPlan(inp: AutoPlanInput): AutoPlanResult {
  const ctx = context(inp);
  const empty = [...new Set(inp.targets)].filter((k) => parseCellKey(k) && (inp.cells[k] ?? []).length === 0);
  const room = Math.max(0, PLAN_LIMITS.cells - Object.values(inp.cells).filter((l) => l.length > 0).length);
  const fill = empty.slice(0, room);
  const proposal = fillCells(ctx, {}, fill, fill);
  return { proposal, shortage: fill.length - Object.keys(proposal).length, suitable: ctx.pool.length, noRoom: empty.length - fill.length, excluded: ctx.excluded };
}

/**
 * After the AI check: the given cells get new recipes from what is left (`inp.banned` holds the
 * rejected ones); the other cells stay. A cell with nothing left is dropped (it stays empty).
 */
export function replaceCells(inp: AutoPlanInput, proposal: Proposal, cells: readonly string[]): Proposal {
  const ctx = context(inp);
  const drop = new Set(cells);
  const kept = Object.fromEntries(Object.entries(proposal).filter(([k]) => !drop.has(k)));
  return fillCells(ctx, kept, cells.filter((k) => proposal[k] !== undefined), Object.keys(proposal));
}

/**
 * "החלף" on one proposed cell: the next candidate that is not in another cell and not tried in this
 * one yet; when all are tried it starts over (`restart`: the caller forgets what was tried), never
 * giving the current one again. null when there is no other recipe at all.
 */
export function swapCell(inp: AutoPlanInput, proposal: Proposal, cell: string, tried: readonly string[]): { id: string; restart: boolean } | null {
  const ctx = context(inp);
  const g = (id: string) => {
    const r = ctx.byId.get(id);
    return r ? groupOf(r) : id;
  };
  const others = Object.entries(proposal).filter(([k]) => k !== cell);
  const usage = new Map(ctx.baseUsage);
  for (const [, id] of others) countIngredients(usage, ctx.byId.get(id));
  const base = new Set([...others.map(([, id]) => g(id)), ...(proposal[cell] ? [g(proposal[cell])] : [])]);
  const target = ctx.targetOf(cell);
  const next = best(ctx, new Set([...base, ...tried.map(g)]), usage, target);
  if (next) return { id: next.id, restart: false };
  const again = best(ctx, base, usage, target);
  return again ? { id: again.id, restart: true } : null;
}

// ---- the dialog's choices, kept on the device (localStorage, per family: option ids are per family) ----

export interface AutoPrefs {
  days: Day[];
  mealIds: string[];
  shabbatLunch: boolean;
  filters: AutoFilters;
}

export const autoPrefsKey = (familyId: string) => `cookbook.autoPlan.${familyId}`;

const idList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)).slice(0, 100) : []);

/** The saved protein target: null when switched off, the default when missing or not a sane number. */
function readProtein(v: unknown): number | null {
  if (v === null) return null;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= PROTEIN_MAX_G ? Math.round(v) : DEFAULT_PROTEIN_G;
}

/** Saved prefs, leniently; null when there are none or they can't be read. */
export function readAutoPrefs(raw: string | null): AutoPrefs | null {
  if (!raw) return null;
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof d !== 'object' || d === null) return null;
  const o = d as Record<string, unknown>;
  const tagsIn = typeof o.tags === 'object' && o.tags !== null ? (o.tags as Record<string, unknown>) : {};
  const tags: AutoFilters['tags'] = {};
  for (const list of TAG_LISTS) {
    const ids = idList(tagsIn[list]);
    if (ids.length) tags[list] = ids;
  }
  const max = o.maxTotalMin;
  return {
    days: Array.isArray(o.days) ? DAYS.filter((day) => (o.days as unknown[]).includes(day)) : [...DAYS],
    mealIds: idList(o.mealIds),
    shabbatLunch: o.shabbatLunch !== false,
    filters: {
      maxTotalMin: typeof max === 'number' && Number.isFinite(max) && max > 0 ? Math.round(max) : null,
      knownTimeOnly: o.knownTimeOnly === true,
      tags,
      proteinMinG: readProtein(o.proteinMinG),
    },
  };
}

export function loadAutoPrefs(familyId: string): AutoPrefs | null {
  try {
    return readAutoPrefs(localStorage.getItem(autoPrefsKey(familyId)));
  } catch {
    return null; // no storage (private mode, blocked): the defaults
  }
}

export function saveAutoPrefs(familyId: string, p: AutoPrefs): void {
  try {
    localStorage.setItem(autoPrefsKey(familyId), JSON.stringify({ days: p.days, mealIds: p.mealIds, shabbatLunch: p.shabbatLunch, ...p.filters }));
  } catch {
    /* no storage: the choices are not remembered */
  }
}
