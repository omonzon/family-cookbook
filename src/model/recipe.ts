import { readLayout, type RecipeLayout } from './layout';
import { normalizeText } from './normalize';
import { readProfile, type RecipeProfile } from './profile';

// Recipe model shared by the UI, the rules tests and (later) AI import. PLAN.md §6, §13א, §13ב.
// Types, limits and a lenient reader live here (main bundle, no Zod). The Zod schema that
// validates before saving is in ./recipeSchema (editor chunk). Firestore Rules mirror the
// top-level limits (firestore.rules → validRecipe); per-item limits are only in the schema,
// because rules cannot loop over lists.

export const RECIPE_SCHEMA_VERSION = 2;
export const LIMITS = {
  title: 200,
  story: 5000,
  fromPerson: 80,
  groups: 10,
  groupTitle: 60,
  ingredients: 100, // across all groups
  ingredientName: 120,
  ingredientNote: 200,
  steps: 60,
  stepText: 2000,
  tagIds: 20,
  servings: 1000,
  minutes: 10_080, // a week (long ferments)
  timerSec: 86_400,
  qty: 100_000,
  searchText: 30_000,
  trashDays: 30,
  versionLabel: 60,
} as const;

export const KASHRUT = ['meat', 'dairy', 'parve'] as const;
export type Kashrut = (typeof KASHRUT)[number];
export const KASHRUT_LABELS: Record<Kashrut, string> = { meat: 'בשרי', dairy: 'חלבי', parve: 'פרווה' };

export const PASSOVER = ['kosherForPassover', 'containsKitniyot', 'no'] as const;
export type Passover = (typeof PASSOVER)[number];
export const PASSOVER_LABELS: Record<Passover, string> = {
  kosherForPassover: 'כשר לפסח',
  containsKitniyot: 'כשר לפסח, עם קטניות',
  no: 'לא לפסח',
};

/** 1113b item 4: 'ai-generated' = written by the advisor from the cook's description, then approved. */
export const SOURCE_KINDS = ['reel', 'video', 'website', 'scan', 'manual', 'ai-generated'] as const;
export const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Short random IDs for groups, items and steps (unique within a recipe). */
export function newId(len = 12): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}

export interface Ingredient {
  id: string;
  qty: number | null;
  unitId: string | null;
  name: string;
  note: string;
  optional?: boolean;
}
export interface IngredientGroup {
  id: string;
  title: string;
  items: Ingredient[];
}
export interface Step {
  id: string;
  text: string;
  timerSec: number | null;
  /** Cloudinary public_id of an optional step photo (Phase 3). */
  imageId: string | null;
}

export interface RecipeNutrition {
  /** Total calories (kcal) for the entire dish (all servings). */
  calories: number;
  /** Total protein (g) for the entire dish. */
  proteinG: number;
  /** Total carbohydrates (g) for the entire dish. */
  carbsG: number;
  /** Total fat (g) for the entire dish. */
  fatG: number;
  /** Total dietary fiber (g) for the entire dish (optional). */
  fiberG?: number | null | undefined;
  /** Total sugars (g) for the entire dish (optional; older values have none). */
  sugarG?: number | null | undefined;
  /** Total saturated fat (g) for the entire dish (optional). */
  satFatG?: number | null | undefined;
  /** Total sodium (mg) for the entire dish (optional). Salt g = sodiumMg × 2.5 / 1000. */
  sodiumMg?: number | null | undefined;
  /** Total weight (g) of the finished, cooked dish (optional): what per-100 g values divide by. */
  weightG?: number | null | undefined;
  /** Fingerprint of ingredient names + quantities used to detect linear vs substantive edits. */
  ingredientsFingerprint?: string | undefined;
  /** Whether estimated by AI, local calculation, or manual edit. */
  source?: 'ai' | 'local' | 'manual' | undefined;
  /**
   * True when the ingredients changed after these values were worked out and they could not be safely recomputed
   * (shown as "דורש חישוב מחדש"). Optional and omitted when false, so old documents stay valid.
   */
  stale?: boolean | undefined;
}
export interface Source {
  kind: (typeof SOURCE_KINDS)[number];
  platform: string | null;
  url: string | null;
  urlHash: string | null;
  author: string | null;
  authorUrl: string | null;
  importedAt: unknown;
  importedBy: string | null;
  extractedFrom: string[];
  /** Phase 5: the caption/page/pasted text the recipe was imported from (plain text, ≤20000). */
  originalText?: string;
}
export const MANUAL_SOURCE: Source = {
  kind: 'manual',
  platform: null,
  url: null,
  urlHash: null,
  author: null,
  authorUrl: null,
  importedAt: null,
  importedBy: null,
  extractedFrom: [],
};

/** The fields a person edits. */
export interface RecipeContent {
  title: string;
  story: string;
  fromPerson: string;
  servings: number | null;
  prepMin: number | null;
  cookMin: number | null;
  kashrut: Kashrut | null;
  ingredientGroups: IngredientGroup[];
  steps: Step[];
  dietIds: string[];
  occasionIds: string[];
  courseIds: string[];
  mainIngredientIds: string[];
  cuisineIds: string[];
  shabbatKeepWarm: boolean;
  makeAhead: boolean;
  servedCold: boolean;
  passover: Passover | null;
  /** Cloudinary public_id (families/{f}/…), never a URL (PLAN.md §5 decision 1). */
  coverImageId: string | null;
  /** Photos of the original handwritten/printed recipe (scans; used by AI import in Phase 5). */
  originalScanIds: string[];
  /** Optional nutritional breakdown for the entire dish (all servings). */
  nutrition?: RecipeNutrition | null | undefined;
  /** Optional ratings (difficulty, spice, waiting, allergens, equipment, clarity): src/model/profile.ts. */
  profile?: RecipeProfile | null | undefined;
}

export const EMPTY_CONTENT: RecipeContent = {
  title: '',
  story: '',
  fromPerson: '',
  servings: null,
  prepMin: null,
  cookMin: null,
  kashrut: null,
  ingredientGroups: [],
  steps: [],
  dietIds: [],
  occasionIds: [],
  courseIds: [],
  mainIngredientIds: [],
  cuisineIds: [],
  shabbatKeepWarm: false,
  makeAhead: false,
  servedCold: false,
  passover: null,
  coverImageId: null,
  originalScanIds: [],
};

export function ingredientCount(r: Pick<RecipeContent, 'ingredientGroups'>): number {
  return r.ingredientGroups.reduce((n, g) => n + g.items.length, 0);
}

/** Normalised text for local search (Phase 4): title, person, story, ingredient names, steps. */
export function buildSearchText(r: RecipeContent): string {
  const parts = [
    r.title,
    r.fromPerson,
    ...r.ingredientGroups.flatMap((g) => [g.title, ...g.items.map((i) => i.name)]),
    r.story,
    ...r.steps.map((s) => s.text),
  ];
  return normalizeText(parts.join(' ')).slice(0, LIMITS.searchText);
}

/** A saved recipe as read from Firestore. */
export interface Recipe extends RecipeContent {
  id: string;
  source: Source;
  createdBy: string;
  updatedBy: string;
  version: number;
  schemaVersion: number;
  createdAt: Date | null;
  updatedAt: Date | null;
  deletedAt: Date | null;
  deletedBy: string | null;
  /** Page layout (Phase 4b), leniently read; null = the default template. */
  layout: RecipeLayout | null;
  /** Phase 6: the recipe this one is a version of ("save as a new version"); null for originals. */
  parentRecipeId: string | null;
  /** Phase 7: a short name for this version ("הגרסה של אמא"); '' when none. */
  versionLabel: string;
  /** The stored createdAt value, written back unchanged on edit (rules compare it exactly). */
  createdAtRaw: unknown;
}

// ---- lenient reader: Phase 1 stubs and older docs get defaults; malformed parts are dropped ----
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v: unknown) => v === true;
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list.includes(v as T) ? (v as T) : null);

function toDate(v: unknown): Date | null {
  if (isObj(v) && typeof v.toDate === 'function') return (v.toDate as () => Date)();
  return null;
}

function readGroups(v: unknown): IngredientGroup[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObj).map((g) => ({
    id: str(g.id),
    title: str(g.title),
    items: (Array.isArray(g.items) ? g.items : []).filter(isObj).map((i) => ({
      id: str(i.id),
      qty: num(i.qty),
      unitId: strOrNull(i.unitId),
      name: str(i.name),
      note: str(i.note),
      ...(i.optional === true ? { optional: true } : {}),
    })),
  }));
}

function readSteps(v: unknown): Step[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObj).map((s) => ({ id: str(s.id), text: str(s.text), timerSec: num(s.timerSec), imageId: strOrNull(s.imageId) }));
}

export function readNutrition(v: unknown): RecipeNutrition | null {
  if (!isObj(v)) return null;
  const calories = num(v.calories);
  const proteinG = num(v.proteinG);
  const carbsG = num(v.carbsG);
  const fatG = num(v.fatG);
  if (calories === null || proteinG === null || carbsG === null || fatG === null) return null;
  if (calories < 0 || proteinG < 0 || carbsG < 0 || fatG < 0) return null;
  const fiberG = num(v.fiberG);
  const source = oneOf(['ai', 'local', 'manual'] as const, v.source);
  const fp = typeof v.ingredientsFingerprint === 'string' ? v.ingredientsFingerprint.slice(0, 500) : undefined;
  // The extras (sugar, saturated fat, sodium, cooked weight) are newer: a map without them reads as before.
  const extra = (key: 'sugarG' | 'satFatG' | 'sodiumMg' | 'weightG', decimals: 0 | 1) => {
    const n = num(v[key]);
    if (n === null || n < 0) return {};
    return { [key]: decimals === 0 ? Math.round(n) : Math.round(n * 10) / 10 };
  };
  return {
    calories: Math.round(calories),
    proteinG: Math.round(proteinG * 10) / 10,
    carbsG: Math.round(carbsG * 10) / 10,
    fatG: Math.round(fatG * 10) / 10,
    ...(fiberG !== null && fiberG >= 0 ? { fiberG: Math.round(fiberG * 10) / 10 } : {}),
    ...extra('sugarG', 1),
    ...extra('satFatG', 1),
    ...extra('sodiumMg', 0),
    ...extra('weightG', 0),
    ...(fp ? { ingredientsFingerprint: fp } : {}),
    ...(source ? { source } : {}),
    ...(v.stale === true ? { stale: true } : {}),
  };
}

function readSource(v: unknown): Source {
  if (!isObj(v)) return MANUAL_SOURCE;
  return {
    kind: oneOf(SOURCE_KINDS, v.kind) ?? 'manual',
    platform: strOrNull(v.platform),
    url: strOrNull(v.url),
    urlHash: strOrNull(v.urlHash),
    author: strOrNull(v.author),
    authorUrl: strOrNull(v.authorUrl),
    importedAt: v.importedAt ?? null,
    importedBy: strOrNull(v.importedBy),
    extractedFrom: ids(v.extractedFrom),
    // Only when stored: the rules compare the source exactly on every later save.
    ...(typeof v.originalText === 'string' ? { originalText: v.originalText } : {}),
  };
}

export function parseRecipe(id: string, d: Obj): Recipe {
  return {
    id,
    title: str(d.title),
    story: str(d.story),
    fromPerson: str(d.fromPerson),
    servings: num(d.servings),
    prepMin: num(d.prepMin),
    cookMin: num(d.cookMin),
    kashrut: oneOf(KASHRUT, d.kashrut),
    ingredientGroups: readGroups(d.ingredientGroups),
    steps: readSteps(d.steps),
    dietIds: ids(d.dietIds),
    occasionIds: ids(d.occasionIds),
    courseIds: ids(d.courseIds),
    mainIngredientIds: ids(d.mainIngredientIds),
    cuisineIds: ids(d.cuisineIds),
    shabbatKeepWarm: bool(d.shabbatKeepWarm),
    makeAhead: bool(d.makeAhead),
    servedCold: bool(d.servedCold),
    passover: oneOf(PASSOVER, d.passover),
    coverImageId: strOrNull(d.coverImageId),
    originalScanIds: ids(d.originalScanIds),
    ...(readNutrition(d.nutrition) ? { nutrition: readNutrition(d.nutrition) } : {}),
    ...(readProfile(d.profile) ? { profile: readProfile(d.profile) } : {}),
    source: readSource(d.source),
    createdBy: str(d.createdBy),
    updatedBy: str(d.updatedBy),
    version: typeof d.version === 'number' && Number.isInteger(d.version) ? d.version : 0,
    schemaVersion: typeof d.schemaVersion === 'number' ? d.schemaVersion : 1,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
    deletedAt: toDate(d.deletedAt),
    deletedBy: strOrNull(d.deletedBy),
    layout: readLayout(d.layout),
    parentRecipeId: typeof d.parentRecipeId === 'string' && ID_RE.test(d.parentRecipeId) ? d.parentRecipeId : null,
    versionLabel: str(d.versionLabel).slice(0, LIMITS.versionLabel),
    createdAtRaw: d.createdAt ?? null,
  };
}

export function contentOf(r: Recipe): RecipeContent {
  return {
    title: r.title,
    story: r.story,
    fromPerson: r.fromPerson,
    servings: r.servings,
    prepMin: r.prepMin,
    cookMin: r.cookMin,
    kashrut: r.kashrut,
    ingredientGroups: r.ingredientGroups,
    steps: r.steps,
    dietIds: r.dietIds,
    occasionIds: r.occasionIds,
    courseIds: r.courseIds,
    mainIngredientIds: r.mainIngredientIds,
    cuisineIds: r.cuisineIds,
    shabbatKeepWarm: r.shabbatKeepWarm,
    makeAhead: r.makeAhead,
    servedCold: r.servedCold,
    passover: r.passover,
    coverImageId: r.coverImageId,
    originalScanIds: r.originalScanIds,
    ...(r.nutrition ? { nutrition: r.nutrition } : {}),
    ...(r.profile ? { profile: r.profile } : {}),
  };
}

/** A Cloudinary public_id inside a family's folder: families/{familyId}/… (no traversal). */
export const PUBLIC_ID_RE = /^families\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;
export const MAX_SCANS = 20;
export function inFamilyFolder(publicId: string, familyId: string): boolean {
  return PUBLIC_ID_RE.test(publicId) && publicId.length <= 300 && publicId.startsWith(`families/${familyId}/`);
}
/** A valid recipe photo public_id in any family folder (excluding /madeit/ community photos), used for Copy-on-Write shared images. */
export function isValidSharedPublicId(publicId: string): boolean {
  return PUBLIC_ID_RE.test(publicId) && publicId.length <= 300 && !publicId.includes('/madeit/');
}

/** Every image a recipe references (for clean-up when images are replaced). */
export function imageIdsOf(r: Pick<RecipeContent, 'coverImageId' | 'originalScanIds' | 'steps'>): string[] {
  return [r.coverImageId, ...r.originalScanIds, ...r.steps.map((s) => s.imageId)].filter((x): x is string => typeof x === 'string');
}

/** Drops blank ingredient rows, blank steps and empty untitled groups before validation. */
export function tidyContent(r: RecipeContent): RecipeContent {
  const groups = r.ingredientGroups
    .map((g) => ({ ...g, title: g.title.trim(), items: g.items.filter((i) => i.name.trim() !== '') }))
    .filter((g) => g.items.length > 0 || g.title !== '');
  return {
    ...r,
    title: r.title.trim(),
    story: r.story.trim(),
    fromPerson: r.fromPerson.trim(),
    ingredientGroups: groups,
    steps: r.steps.filter((s) => s.text.trim() !== ''),
  };
}

export function isInTrash(r: Pick<Recipe, 'deletedAt'>): boolean {
  return r.deletedAt !== null;
}

/** Days left before a trashed recipe may be purged (never negative). */
export function trashDaysLeft(deletedAt: Date, now: Date): number {
  const ms = deletedAt.getTime() + LIMITS.trashDays * 86_400_000 - now.getTime();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}
