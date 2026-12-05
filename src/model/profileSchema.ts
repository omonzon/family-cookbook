import { NutritionIngredientSchema } from './nutritionSchema';
import { ALLERGENS, CLARITY_SCORES, DIFFICULTY_LEVELS, EQUIPMENT, PROFILE_LIMITS, SPICE_LEVELS, type AiProfile } from './profile';
import { ID_RE, LIMITS } from './recipe';
import { z } from './z';

// POST /ai/profile: the ratings (src/model/profile.ts) of an EXISTING recipe, shared by the Worker and the
// client. The import's extraction already estimates them inside its own call; this route is for recipes
// saved before ratings existed, or after a change made them stale. The request is the recipe as text
// (title, numbers, ingredient names with quantities and unit LABELS, step texts; never ids, notes, the
// story or who it is from); the answer is the AI's profile, cleaned with cleanAiProfile (Worker) and
// checked again here (client). Only `manual` and `basis` are the app's: mergeAiProfile sets them.

export const PROFILE_REQUEST_LIMITS = {
  ingredients: LIMITS.ingredients,
  steps: LIMITS.steps,
  stepText: LIMITS.stepText,
  title: LIMITS.title,
} as const;

const minutes = z.number().int().min(0).max(LIMITS.minutes).nullable();

export const ProfileRequestSchema = z
  .strictObject({
    familyId: z.string().regex(ID_RE),
    title: z.string().max(PROFILE_REQUEST_LIMITS.title),
    servings: z.number().int().min(1).max(LIMITS.servings).nullable(),
    prepMin: minutes,
    cookMin: minutes,
    /** Name, quantity and unit label, as for /ai/nutrition; optional rows are sent (they may hold allergens). */
    ingredients: z.array(NutritionIngredientSchema).max(PROFILE_REQUEST_LIMITS.ingredients),
    steps: z.array(z.string().min(1).max(PROFILE_REQUEST_LIMITS.stepText)).max(PROFILE_REQUEST_LIMITS.steps),
  })
  .refine((r) => r.ingredients.length > 0 || r.steps.length > 0, { message: 'nothing to rate' });
export type ProfileRequest = z.infer<typeof ProfileRequestSchema>;

/** The answer as the client accepts it: exactly the AI profile shape, in range (the Worker already cleaned it). */
export const AiProfileSchema = z.strictObject({
  difficulty: z.literal(DIFFICULTY_LEVELS).nullable(),
  kidsCanHelp: z.boolean().nullable(),
  waitMin: z.number().int().min(0).max(PROFILE_LIMITS.waitMin).nullable(),
  spice: z.literal(SPICE_LEVELS).nullable(),
  freezable: z.boolean().nullable(),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length),
  equipment: z.array(z.enum(EQUIPMENT)).max(EQUIPMENT.length),
  clarity: z
    .strictObject({
      score: z.literal(CLARITY_SCORES),
      fixes: z.array(z.string().min(1).max(PROFILE_LIMITS.fixText)).max(PROFILE_LIMITS.fixes),
    })
    .nullable(),
});

export const ProfileResponseSchema = z.strictObject({ profile: AiProfileSchema });
export type ProfileResponse = { profile: AiProfile };

// The schema and the hand-written type must describe the same shape.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Same<z.infer<typeof AiProfileSchema>, AiProfile> = true;
void sameShape;
