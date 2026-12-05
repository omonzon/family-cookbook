import { z } from './z';
import { ID_RE, KASHRUT, LIMITS, MAX_SCANS, PASSOVER, PUBLIC_ID_RE, inFamilyFolder, isValidSharedPublicId, imageIdsOf, tidyContent, type RecipeContent } from './recipe';
import { NUTRITION_MAX } from './nutritionSchema';
import { ALLERGENS, CLARITY_SCORES, DIFFICULTY_LEVELS, EQUIPMENT, PROFILE_FIELDS, PROFILE_LIMITS, SPICE_LEVELS } from './profile';

// Zod validation of what a person saves (and, in Phase 5, of AI output). Lives outside the
// main bundle: only the editor and import flows load it.

export const Id = z.string().regex(ID_RE);
const nullableInt = (min: number, max: number) => z.number().int().min(min).max(max).nullable();

export const IngredientSchema = z.object({
  id: Id,
  qty: z.number().min(0).max(LIMITS.qty).nullable(),
  unitId: Id.nullable(),
  name: z.string().trim().min(1).max(LIMITS.ingredientName),
  note: z.string().trim().max(LIMITS.ingredientNote),
  optional: z.boolean().optional(),
});

export const IngredientGroupSchema = z.object({
  id: Id,
  title: z.string().trim().max(LIMITS.groupTitle),
  items: z.array(IngredientSchema).max(LIMITS.ingredients),
});

export const StepSchema = z.object({
  id: Id,
  text: z.string().trim().min(1).max(LIMITS.stepText),
  timerSec: z.number().int().min(1).max(LIMITS.timerSec).nullable(),
  imageId: z.string().max(300).regex(PUBLIC_ID_RE).nullable(),
});

export const PublicId = z.string().max(300).regex(PUBLIC_ID_RE);

export const RecipeNutritionSchema = z.object({
  calories: z.number().min(0).max(200_000),
  proteinG: z.number().min(0).max(20_000),
  carbsG: z.number().min(0).max(20_000),
  fatG: z.number().min(0).max(20_000),
  fiberG: z.number().min(0).max(10_000).nullable().optional(),
  // Optional extras (front-of-pack traffic lights): older values have none. Limits = NUTRITION_MAX = validNutrition.
  sugarG: z.number().min(0).max(NUTRITION_MAX.sugarG).nullable().optional(),
  satFatG: z.number().min(0).max(NUTRITION_MAX.satFatG).nullable().optional(),
  sodiumMg: z.number().min(0).max(NUTRITION_MAX.sodiumMg).nullable().optional(),
  weightG: z.number().min(0).max(NUTRITION_MAX.weightG).nullable().optional(),
  ingredientsFingerprint: z.string().max(500).optional(),
  source: z.enum(['ai', 'local', 'manual']).optional(),
  // N1: values kept after an ingredient change that could not be recomputed. 12 keys in all, the rules' list.
  stale: z.boolean().optional(),
});

/** src/model/profile.ts → RecipeProfile; the rules mirror it (firestore.rules → validProfile). */
export const RecipeProfileSchema = z.object({
  difficulty: z.literal(DIFFICULTY_LEVELS).nullable(),
  kidsCanHelp: z.boolean().nullable(),
  waitMin: z.number().int().min(0).max(PROFILE_LIMITS.waitMin).nullable(),
  spice: z.literal(SPICE_LEVELS).nullable(),
  freezable: z.boolean().nullable(),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length),
  equipment: z.array(z.enum(EQUIPMENT)).max(EQUIPMENT.length),
  clarity: z
    .object({
      score: z.literal(CLARITY_SCORES),
      fixes: z.array(z.string().trim().min(1).max(PROFILE_LIMITS.fixText)).max(PROFILE_LIMITS.fixes),
    })
    .nullable(),
  manual: z.array(z.enum(PROFILE_FIELDS)).max(PROFILE_FIELDS.length),
  basis: z.string().max(PROFILE_LIMITS.basis).regex(/^[a-z0-9]+$/).nullable(),
});

const tagIds = z.array(Id).max(LIMITS.tagIds);

export const RecipeContentSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.title),
    story: z.string().trim().max(LIMITS.story),
    fromPerson: z.string().trim().max(LIMITS.fromPerson),
    servings: nullableInt(1, LIMITS.servings),
    prepMin: nullableInt(0, LIMITS.minutes),
    cookMin: nullableInt(0, LIMITS.minutes),
    kashrut: z.enum(KASHRUT).nullable(),
    ingredientGroups: z.array(IngredientGroupSchema).max(LIMITS.groups),
    steps: z.array(StepSchema).max(LIMITS.steps),
    dietIds: tagIds,
    occasionIds: tagIds,
    courseIds: tagIds,
    mainIngredientIds: tagIds,
    cuisineIds: tagIds,
    shabbatKeepWarm: z.boolean(),
    makeAhead: z.boolean(),
    servedCold: z.boolean(),
    passover: z.enum(PASSOVER).nullable(),
    coverImageId: PublicId.nullable(),
    originalScanIds: z.array(PublicId).max(MAX_SCANS),
    nutrition: RecipeNutritionSchema.nullable().optional(),
    profile: RecipeProfileSchema.nullable().optional(),
  })
  .superRefine((r, ctx) => {
    const total = r.ingredientGroups.reduce((n, g) => n + g.items.length, 0);
    if (total > LIMITS.ingredients) {
      ctx.addIssue({ code: 'custom', path: ['ingredientGroups'], message: `עד ${LIMITS.ingredients} רכיבים במתכון` });
    }
  });

// The schema and the hand-written type must describe the same shape.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Same<z.infer<typeof RecipeContentSchema>, RecipeContent> = true;
void sameShape;

export class RecipeValidationError extends Error {
  readonly issues: { path: PropertyKey[]; message: string }[];
  constructor(issues: { path: PropertyKey[]; message: string }[]) {
    super('invalid recipe');
    this.issues = issues;
  }
}

/** Tidies and validates content (the rules check the same top-level limits). */
export function prepareContent(raw: RecipeContent, familyId: string, opts?: { allowSharedImages?: boolean }): RecipeContent {
  const res = RecipeContentSchema.safeParse(tidyContent(raw));
  if (!res.success) throw new RecipeValidationError(res.error.issues.map((i) => ({ path: i.path, message: i.message })));
  const checkImg = opts?.allowSharedImages ? (id: string) => isValidSharedPublicId(id) : (id: string) => inFamilyFolder(id, familyId);
  const foreign = imageIdsOf(res.data).filter((id) => !checkImg(id));
  if (foreign.length) throw new RecipeValidationError(foreign.map(() => ({ path: ['images'], message: 'תמונה מחוץ לתיקייה של המשפחה' })));
  return res.data;
}
