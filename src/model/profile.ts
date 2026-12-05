import type { RecipeContent } from './recipe';

// Recipe profile ("דירוגים"): how hard, how spicy, how long it waits, allergens, special equipment and how
// clear the written recipe is. The AI estimates it inside the import's own extraction call (no extra call)
// or later with POST /ai/profile; a person may override any field, and the fields they set are listed in
// `manual` so an AI recompute never overwrites them (mergeAiProfile). `basis` is a short hash of what the
// estimate was made from (ingredients, steps, servings), so the UI can say the ratings may be out of date.
//
// Main bundle, no Zod: types, the fixed enums with their Hebrew labels, a lenient reader and pure helpers.
// The Zod schema that validates before saving is RecipeProfileSchema (./recipeSchema); the AI's answer is
// cleaned by cleanAiProfile (./importSchema); Firestore Rules mirror the limits (firestore.rules →
// validProfile). These enums are app-defined constants, not user-editable option lists, so comparing their
// literal values is correct here.

export const PROFILE_LIMITS = {
  /** Passive waiting (marinating, rising, chilling, overnight): up to a week, like prep/cook minutes. */
  waitMin: 10_080,
  /** Clarity notes: at most 5, each at most 120 characters. */
  fixes: 5,
  fixText: 120,
  /** `basis` is a short lowercase hash. */
  basis: 32,
} as const;

export const DIFFICULTY_LEVELS = [1, 2, 3] as const;
export type Difficulty = (typeof DIFFICULTY_LEVELS)[number];
export const SPICE_LEVELS = [0, 1, 2, 3] as const;
export type Spice = (typeof SPICE_LEVELS)[number];
export const CLARITY_SCORES = [1, 2, 3, 4, 5] as const;
export type ClarityScore = (typeof CLARITY_SCORES)[number];

/** The major food allergens (EU/Israeli labelling, trimmed to what a family kitchen meets). */
export const ALLERGENS = ['gluten', 'eggs', 'dairy', 'peanuts', 'treeNuts', 'sesame', 'soy', 'fish', 'shellfish', 'celery', 'mustard'] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** SPECIAL equipment only: what a cook might not have or must get out (never pots, pans, knives or bowls). */
export const EQUIPMENT = [
  'oven',
  'mixer',
  'standMixer',
  'foodProcessor',
  'blender',
  'immersionBlender',
  'pressureCooker',
  'slowCooker',
  'grill',
  'airFryer',
  'deepFryer',
  'thermometer',
  'springform',
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

/** The fields a person can set by hand (everything but `manual` and `basis`). */
export const PROFILE_FIELDS = ['difficulty', 'kidsCanHelp', 'waitMin', 'spice', 'freezable', 'allergens', 'equipment', 'clarity'] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export interface RecipeClarity {
  /** How complete and clear the WRITTEN recipe is (amounts, times, temperatures, order), not how it tastes. */
  score: ClarityScore;
  /** Short Hebrew notes on what is missing or unclear (≤5, each ≤120 characters, no links). */
  fixes: string[];
}

export interface RecipeProfile {
  /** 1 קל (a child can make it with an adult), 2 בינוני (a home cook), 3 מאתגר (needs experience). */
  difficulty: Difficulty | null;
  /** Whether children can help safely. Separate from difficulty: easy is not safe (hot oil, knives). */
  kidsCanHelp: boolean | null;
  /** Passive waiting in minutes (marinating, rising, chilling, overnight), 0..10080. Not prep or cook time. */
  waitMin: number | null;
  /** 0 not spicy … 3 very spicy. */
  spice: Spice | null;
  /** Whether the finished dish freezes well. */
  freezable: boolean | null;
  allergens: Allergen[];
  equipment: Equipment[];
  clarity: RecipeClarity | null;
  /** The fields a person set by hand: an AI recompute never overwrites these. */
  manual: ProfileField[];
  /** profileBasis() of the recipe when the AI estimated it; null when never estimated. */
  basis: string | null;
}

/** What the AI estimates (the import's extraction or POST /ai/profile): everything but `manual` and `basis`. */
export type AiProfile = Omit<RecipeProfile, 'manual' | 'basis'>;

export const EMPTY_PROFILE: RecipeProfile = {
  difficulty: null,
  kidsCanHelp: null,
  waitMin: null,
  spice: null,
  freezable: null,
  allergens: [],
  equipment: [],
  clarity: null,
  manual: [],
  basis: null,
};

// ---- Hebrew labels (the UI step reads them from here) ----

export const PROFILE_FIELD_LABELS: Record<ProfileField, string> = {
  difficulty: 'רמת קושי',
  kidsCanHelp: 'ילדים יכולים לעזור',
  waitMin: 'זמן המתנה',
  spice: 'חריפות',
  freezable: 'מתאים להקפאה',
  allergens: 'אלרגנים',
  equipment: 'ציוד מיוחד',
  clarity: 'בהירות המתכון',
};

export const DIFFICULTY_LABELS: Record<Difficulty, { label: string; hint: string }> = {
  1: { label: 'קל', hint: 'מתאים לילדים בליווי מבוגר' },
  2: { label: 'בינוני', hint: 'לחובבי בישול' },
  3: { label: 'מאתגר', hint: 'לבשלנים מנוסים' },
};

export const SPICE_LABELS: Record<Spice, string> = { 0: 'לא חריף', 1: 'פיקנטי', 2: 'חריף', 3: 'חריף מאוד' };

export const CLARITY_LABELS: Record<ClarityScore, string> = {
  1: 'חסרים פרטים רבים',
  2: 'חסרים כמה פרטים',
  3: 'ברור ברובו',
  4: 'ברור',
  5: 'ברור ומלא',
};

export const ALLERGEN_LABELS: Record<Allergen, string> = {
  gluten: 'גלוטן',
  eggs: 'ביצים',
  dairy: 'חלב',
  peanuts: 'בוטנים',
  treeNuts: 'אגוזים',
  sesame: 'שומשום',
  soy: 'סויה',
  fish: 'דגים',
  shellfish: 'פירות ים',
  celery: 'סלרי',
  mustard: 'חרדל',
};

export const EQUIPMENT_LABELS: Record<Equipment, string> = {
  oven: 'תנור',
  mixer: 'מיקסר ידני',
  standMixer: 'מיקסר עומד',
  foodProcessor: 'מעבד מזון',
  blender: 'בלנדר',
  immersionBlender: 'בלנדר מוט',
  pressureCooker: 'סיר לחץ',
  slowCooker: 'סיר בישול איטי',
  grill: 'גריל',
  airFryer: 'סיר טיגון ללא שמן',
  deepFryer: 'מטגנת עמוקה',
  thermometer: 'מדחום מזון',
  springform: 'תבנית קפיצית',
};

/** Front-of-pack traffic lights (src/calc/nutrition.ts → trafficLights). */
export const LIGHT_LABELS: Record<'green' | 'amber' | 'red', string> = { green: 'נמוך', amber: 'בינוני', red: 'גבוה' };
export const LIGHT_KEY_LABELS: Record<'fat' | 'satFat' | 'sugar' | 'salt', string> = { fat: 'שומן', satFat: 'שומן רווי', sugar: 'סוכרים', salt: 'מלח' };

// ---- basis: what the estimate was made from ----

/** cyrb53: a fast, well-mixed 53-bit string hash (not cryptographic; it only detects change). */
function hash53(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * A short lowercase hash of what a profile is estimated from: every ingredient (name, quantity, unit id,
 * optional), every step's text and the servings. Title, story, tags and photos do not count. Pure.
 */
export function profileBasis(c: Pick<RecipeContent, 'ingredientGroups' | 'steps' | 'servings'>): string {
  const rows: string[] = [`s:${c.servings ?? ''}`];
  for (const g of c.ingredientGroups) {
    for (const i of g.items) rows.push(`i:${i.name.trim()}|${i.qty ?? ''}|${i.unitId ?? ''}|${i.optional ? 1 : 0}`);
  }
  for (const s of c.steps) rows.push(`t:${s.text.trim()}`);
  return hash53(rows.join('\n'));
}

/**
 * True when the stored profile was estimated for other ingredients, steps or servings than the recipe
 * has now (the UI marks the ratings "may be out of date"). False with no profile, or one never estimated.
 */
export function isProfileStale(c: Pick<RecipeContent, 'ingredientGroups' | 'steps' | 'servings' | 'profile'>): boolean {
  const basis = c.profile?.basis ?? null;
  return basis !== null && basis !== profileBasis(c);
}

// ---- editing ----

/** A person sets one field by hand: the value is kept and the field is listed in `manual`. */
export function setProfileField<K extends ProfileField>(profile: RecipeProfile | null | undefined, key: K, value: RecipeProfile[K]): RecipeProfile {
  const base = profile ?? EMPTY_PROFILE;
  return { ...base, [key]: value, manual: base.manual.includes(key) ? base.manual : [...base.manual, key] };
}

/**
 * "Back to the AI's value": the field stops being a hand-set one, so the next AI estimate may set it. The stored
 * value stays until then (the AI's own answer is not kept apart). The same object comes back when the field was
 * not in `manual`; null for no profile. Pure.
 */
export function clearManualField(profile: RecipeProfile | null | undefined, key: ProfileField): RecipeProfile | null {
  if (!profile) return null;
  if (!profile.manual.includes(key)) return profile;
  return { ...profile, manual: profile.manual.filter((k) => k !== key) };
}

/**
 * A new AI estimate over the stored profile: every field a person set by hand (`manual`) keeps its value,
 * the rest take the AI's; `basis` is what the AI was given (profileBasis of the recipe it saw).
 */
export function mergeAiProfile(existing: RecipeProfile | null | undefined, ai: AiProfile, basis: string): RecipeProfile {
  const manual = existing?.manual ?? [];
  const out: RecipeProfile = {
    difficulty: ai.difficulty,
    kidsCanHelp: ai.kidsCanHelp,
    waitMin: ai.waitMin,
    spice: ai.spice,
    freezable: ai.freezable,
    allergens: ai.allergens,
    equipment: ai.equipment,
    clarity: ai.clarity,
    manual: [...manual],
    basis,
  };
  if (existing) for (const k of manual) (out as unknown as Record<string, unknown>)[k] = existing[k];
  return out;
}

/**
 * One profile for two parts of the same recipe (a cookbook recipe cut by a page boundary, or seen twice on an
 * overlap page): conservative, never friendlier than either part. The harder difficulty and the spicier
 * spice; waiting added up (within a week); every allergen and tool of both; a yes for kidsCanHelp or
 * freezable only when both say yes, a no from either wins, otherwise null; the lower clarity score with the
 * notes of both (at most 5). A part without a profile adds nothing.
 */
export function combineAiProfiles(a: AiProfile | null | undefined, b: AiProfile | null | undefined): AiProfile | null {
  if (!a || !b) return a ?? b ?? null;
  const max = <T extends number>(x: T | null, y: T | null): T | null => (x === null ? y : y === null ? x : (Math.max(x, y) as T));
  const both = (x: boolean | null, y: boolean | null): boolean | null => (x === false || y === false ? false : x === true && y === true ? true : null);
  const union = <T extends string>(list: readonly T[], x: readonly T[], y: readonly T[]): T[] => list.filter((v) => x.includes(v) || y.includes(v));
  const wait = a.waitMin === null && b.waitMin === null ? null : Math.min(PROFILE_LIMITS.waitMin, (a.waitMin ?? 0) + (b.waitMin ?? 0));
  const clarity =
    a.clarity && b.clarity
      ? { score: Math.min(a.clarity.score, b.clarity.score) as ClarityScore, fixes: [...new Set([...a.clarity.fixes, ...b.clarity.fixes])].slice(0, PROFILE_LIMITS.fixes) }
      : (a.clarity ?? b.clarity);
  return {
    difficulty: max(a.difficulty, b.difficulty),
    kidsCanHelp: both(a.kidsCanHelp, b.kidsCanHelp),
    waitMin: wait,
    spice: max(a.spice, b.spice),
    freezable: both(a.freezable, b.freezable),
    allergens: union(ALLERGENS, a.allergens, b.allergens),
    equipment: union(EQUIPMENT, a.equipment, b.equipment),
    clarity,
  };
}

// ---- lenient reader (Firestore → app): malformed parts become null / are dropped ----

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string | number>(list: readonly T[], v: unknown): T | null => (list.includes(v as T) ? (v as T) : null);
const boolOrNull = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const enumList = <T extends string>(list: readonly T[], v: unknown): T[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is T => list.includes(x as T)))] : []);

function readClarity(v: unknown): RecipeClarity | null {
  if (!isObj(v)) return null;
  const score = oneOf(CLARITY_SCORES, v.score);
  if (score === null) return null;
  const fixes = Array.isArray(v.fixes)
    ? v.fixes
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.slice(0, PROFILE_LIMITS.fixText))
        .filter((x) => x.trim() !== '')
        .slice(0, PROFILE_LIMITS.fixes)
    : [];
  return { score, fixes };
}

/** A stored profile map, or null. Always returns every key, so an unchanged profile is written back identical. */
export function readProfile(v: unknown): RecipeProfile | null {
  if (!isObj(v)) return null;
  const wait = v.waitMin;
  return {
    difficulty: oneOf(DIFFICULTY_LEVELS, v.difficulty),
    kidsCanHelp: boolOrNull(v.kidsCanHelp),
    waitMin: typeof wait === 'number' && Number.isInteger(wait) && wait >= 0 && wait <= PROFILE_LIMITS.waitMin ? wait : null,
    spice: oneOf(SPICE_LEVELS, v.spice),
    freezable: boolOrNull(v.freezable),
    allergens: enumList(ALLERGENS, v.allergens),
    equipment: enumList(EQUIPMENT, v.equipment),
    clarity: readClarity(v.clarity),
    manual: enumList(PROFILE_FIELDS, v.manual),
    basis: typeof v.basis === 'string' && v.basis.length <= PROFILE_LIMITS.basis && /^[a-z0-9]+$/.test(v.basis) ? v.basis : null,
  };
}
