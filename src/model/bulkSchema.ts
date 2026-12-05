import { ImportOptionsSchema, allowedIdsOf, cleanedText, type AllowedIds, type OptionListId } from './importSchema';
import { NutritionIngredientSchema } from './nutritionSchema';
import { ALLERGENS, DIFFICULTY_LEVELS, EQUIPMENT, PROFILE_LIMITS, SPICE_LEVELS, type Allergen, type Difficulty, type Equipment, type Spice } from './profile';
import { ID_RE, KASHRUT, LIMITS, PASSOVER, type Kashrut, type Passover } from './recipe';
import { z } from './z';

// "עדכון כל המתכונים" (POST /ai/bulk): the family's owner gives one free-text instruction, the app sends the
// live recipes in batches, and the AI answers per recipe ONLY the changes it proposes. Shared by the Worker
// (which cleans the AI's answer with bulkResultSchema before it leaves) and the client (which checks the
// request before it leaves and cleans the answer again). Nothing is written until the owner approves it in
// the review screen; the writes go through the normal save paths (src/advisor/bulkRunner.ts).
//
// The whitelist is the contract: only the fields in BULK_FIELDS can come back, tag ids only from the
// family's lists (or ids the recipe already has), enums only from the app's values, numbers in range. No
// title, ingredient, step, story or person text in v1. `null` never clears a value: it means "no change".
// Privacy (PLAN.md §5): a recipe goes out as title, ingredient names with quantities and unit LABELS, short
// step texts and the current values of the editable fields; never its story, who it is from, notes or ids
// of anything but the recipe itself and the family's option lists.

export const BULK_LIMITS = {
  instruction: 1000,
  /** Recipes per call (one Gemini answer must stay short and on time). */
  batchRecipes: 15,
  /** A batch's JSON is packed up to this many bytes (the Worker's body limit is well above it). */
  batchBytes: 200_000,
  ingredients: 60,
  steps: 20,
  stepText: 300,
  reason: 200,
} as const;

export const BULK_TAG_FIELDS = ['courseIds', 'mainIngredientIds', 'cuisineIds', 'dietIds', 'occasionIds'] as const;
export type BulkTagField = (typeof BULK_TAG_FIELDS)[number];
export const BULK_TAG_LIST: Record<BulkTagField, Exclude<OptionListId, 'unit'>> = {
  courseIds: 'course',
  mainIngredientIds: 'mainIngredient',
  cuisineIds: 'cuisine',
  dietIds: 'diet',
  occasionIds: 'occasion',
};

/** Fields of the recipe itself (a normal save, version + 1). */
export const BULK_CONTENT_FIELDS = ['kashrut', ...BULK_TAG_FIELDS, 'shabbatKeepWarm', 'makeAhead', 'servedCold', 'passover', 'servings', 'prepMin', 'cookMin'] as const;
/** Fields of the ratings profile (src/model/profile.ts): set with setProfileField, saved as a ratings-only write. */
export const BULK_PROFILE_FIELDS = ['difficulty', 'kidsCanHelp', 'waitMin', 'spice', 'freezable', 'allergens', 'equipment'] as const;
export const BULK_FIELDS = [...BULK_CONTENT_FIELDS, ...BULK_PROFILE_FIELDS] as const;
export type BulkContentField = (typeof BULK_CONTENT_FIELDS)[number];
export type BulkProfileField = (typeof BULK_PROFILE_FIELDS)[number];
export type BulkField = (typeof BULK_FIELDS)[number];

/** The current value of every editable field of one recipe. */
export interface BulkValues {
  kashrut: Kashrut | null;
  courseIds: string[];
  mainIngredientIds: string[];
  cuisineIds: string[];
  dietIds: string[];
  occasionIds: string[];
  shabbatKeepWarm: boolean;
  makeAhead: boolean;
  servedCold: boolean;
  passover: Passover | null;
  servings: number | null;
  prepMin: number | null;
  cookMin: number | null;
  difficulty: Difficulty | null;
  kidsCanHelp: boolean | null;
  waitMin: number | null;
  spice: Spice | null;
  freezable: boolean | null;
  allergens: Allergen[];
  equipment: Equipment[];
}
/** What the AI proposes for one recipe: only fields that change, never null. */
export type BulkChanges = { [K in BulkField]?: NonNullable<BulkValues[K]> };

const isContentField = (f: BulkField): f is BulkContentField => (BULK_CONTENT_FIELDS as readonly string[]).includes(f);
export const isProfileField = (f: BulkField): f is BulkProfileField => !isContentField(f);

// ---- the request ----

const tagIds = z.array(z.string().regex(ID_RE)).max(LIMITS.tagIds);
const minutes = z.number().int().min(0).max(LIMITS.minutes);
const servings = z.number().int().min(1).max(LIMITS.servings);
const waitMin = z.number().int().min(0).max(PROFILE_LIMITS.waitMin);

export const BulkCurrentSchema = z.strictObject({
  kashrut: z.enum(KASHRUT).nullable(),
  courseIds: tagIds,
  mainIngredientIds: tagIds,
  cuisineIds: tagIds,
  dietIds: tagIds,
  occasionIds: tagIds,
  shabbatKeepWarm: z.boolean(),
  makeAhead: z.boolean(),
  servedCold: z.boolean(),
  passover: z.enum(PASSOVER).nullable(),
  servings: servings.nullable(),
  prepMin: minutes.nullable(),
  cookMin: minutes.nullable(),
  difficulty: z.literal(DIFFICULTY_LEVELS).nullable(),
  kidsCanHelp: z.boolean().nullable(),
  waitMin: waitMin.nullable(),
  spice: z.literal(SPICE_LEVELS).nullable(),
  freezable: z.boolean().nullable(),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length),
  equipment: z.array(z.enum(EQUIPMENT)).max(EQUIPMENT.length),
});

export const BulkRecipeSchema = z.strictObject({
  id: z.string().regex(ID_RE),
  title: z.string().max(LIMITS.title),
  /** Name, quantity and unit LABEL, as for /ai/profile. */
  ingredients: z.array(NutritionIngredientSchema).max(BULK_LIMITS.ingredients),
  steps: z.array(z.string().min(1).max(BULK_LIMITS.stepText)).max(BULK_LIMITS.steps),
  current: BulkCurrentSchema,
});
export type BulkRecipe = z.infer<typeof BulkRecipeSchema>;

export const BulkRequestSchema = z
  .strictObject({
    familyId: z.string().regex(ID_RE),
    instruction: z.string().trim().min(1).max(BULK_LIMITS.instruction),
    options: ImportOptionsSchema,
    recipes: z.array(BulkRecipeSchema).min(1).max(BULK_LIMITS.batchRecipes),
  })
  .refine((r) => new Set(r.recipes.map((x) => x.id)).size === r.recipes.length, { message: 'repeated recipe id' });
export type BulkRequest = z.input<typeof BulkRequestSchema>;
export type BulkRequestParsed = z.output<typeof BulkRequestSchema>;

// The schema and the hand-written type must describe the same shape.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Same<z.infer<typeof BulkCurrentSchema>, BulkValues> = true;
void sameShape;

// ---- the answer ----

export interface BulkProposal {
  recipeId: string;
  changes: BulkChanges;
  /** Short Hebrew, cleaned AI text (shown as text only). */
  reason: string;
}
export interface BulkResponse {
  results: BulkProposal[];
}

export interface BulkContext {
  allowed: AllowedIds;
  /** The recipes that were sent, by id, with their current values. */
  current: ReadonlyMap<string, BulkValues>;
}

export function bulkContextOf(req: BulkRequestParsed): BulkContext {
  return { allowed: allowedIdsOf(req.options), current: new Map(req.recipes.map((r) => [r.id, r.current])) };
}

/** One value per field, strictly typed: anything else (null included) is "no change". */
const VALUE: { [K in BulkField]: z.ZodType<unknown> } = {
  kashrut: z.enum(KASHRUT),
  courseIds: z.array(z.string()),
  mainIngredientIds: z.array(z.string()),
  cuisineIds: z.array(z.string()),
  dietIds: z.array(z.string()),
  occasionIds: z.array(z.string()),
  shabbatKeepWarm: z.boolean(),
  makeAhead: z.boolean(),
  servedCold: z.boolean(),
  passover: z.enum(PASSOVER),
  servings,
  prepMin: minutes,
  cookMin: minutes,
  difficulty: z.literal(DIFFICULTY_LEVELS),
  kidsCanHelp: z.boolean(),
  waitMin,
  spice: z.literal(SPICE_LEVELS),
  freezable: z.boolean(),
  allergens: z.array(z.unknown()),
  equipment: z.array(z.unknown()),
};

const sameSet = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x) => b.includes(x)) && b.every((x) => a.includes(x));
const isTagField = (f: BulkField): f is BulkTagField => (BULK_TAG_FIELDS as readonly string[]).includes(f);

/**
 * The proposed changes for one recipe, cleaned: whitelisted fields only, strict values, tag ids from the
 * family's lists or ones the recipe already has (an archived option is never dropped by accident), enum lists
 * in the app's order, and no field whose value equals the current one. Pure; also used for the undo copy.
 */
export function cleanChanges(raw: Record<string, unknown>, current: BulkValues, allowed: AllowedIds): BulkChanges {
  const out: Record<string, unknown> = {};
  for (const field of BULK_FIELDS) {
    if (!Object.hasOwn(raw, field)) continue;
    const parsed = VALUE[field].safeParse(raw[field]);
    if (!parsed.success) continue;
    let value: unknown = parsed.data;
    if (isTagField(field)) {
      const now = current[field];
      const ok = (id: string) => allowed[BULK_TAG_LIST[field]].has(id) || now.includes(id);
      const wanted = [...new Set((value as string[]).filter(ok))];
      value = [...now.filter((id) => wanted.includes(id)), ...wanted.filter((id) => !now.includes(id))];
      if ((value as string[]).length > LIMITS.tagIds || sameSet(value as string[], now)) continue;
    } else if (field === 'allergens' || field === 'equipment') {
      const list: readonly string[] = field === 'allergens' ? ALLERGENS : EQUIPMENT;
      const given = value as unknown[];
      value = list.filter((w) => given.includes(w));
      if (sameSet(value as string[], current[field])) continue;
    } else if (value === current[field]) {
      continue;
    }
    out[field] = value;
  }
  return out as BulkChanges;
}

/** The AI's answer, cleaned (Worker) and checked again (client) with the same schema. */
export function bulkResultSchema(ctx: BulkContext) {
  const entry = z
    .object({
      recipeId: z.string().catch(''),
      changes: z.record(z.string(), z.unknown()).catch({}),
      reason: cleanedText(BULK_LIMITS.reason),
    })
    .catch({ recipeId: '', changes: {}, reason: '' });
  return z
    .object({ results: z.array(entry).catch([]) })
    .catch({ results: [] })
    .transform(({ results }): BulkResponse => {
      const seen = new Set<string>();
      const out: BulkProposal[] = [];
      for (const r of results) {
        const current = ctx.current.get(r.recipeId);
        if (!current || seen.has(r.recipeId)) continue;
        seen.add(r.recipeId);
        const changes = cleanChanges(r.changes, current, ctx.allowed);
        if (Object.keys(changes).length === 0) continue;
        out.push({ recipeId: r.recipeId, changes, reason: r.reason });
      }
      return { results: out };
    });
}
