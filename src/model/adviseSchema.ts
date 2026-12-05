import { ImagePartSchema, ImportOptionsSchema, aiRecipeSchema, cleanedText, hasRecipeContent, type AllowedIds } from './importSchema';
import { ID_RE, KASHRUT, LIMITS } from './recipe';
import { z } from './z';

// AI advisor contract (PLAN.md §4 item 9, Phase 6), shared by the Worker and the client.
// Privacy (§5): only recipe content goes out: title, ingredient names, steps and tag labels. No
// names, emails, fromPerson or story. Requests are strict objects, so an extra field (a story, a
// person's name) is refused, never forwarded. AI output is data: every string is cleaned (no
// links, no controls), recipe ids must be ones the client sent, and the client validates again.

export const ADVISE_LIMITS = {
  /** Recipe summaries per call (free-tier budget); picked by local search relevance first. */
  recipes: 60,
  question: 4000,
  /** "שאל על המתכון": one short question about the open recipe. */
  askQuestion: 300,
  ingredientsText: 2000,
  missing: 120,
  summaryIngredients: 40,
  summaryTags: 12,
  summarySteps: 400,
  tagLabel: 40,
  unitLabel: 30,
  answer: 800,
  matches: 10,
  reason: 300,
  ideas: 5,
  ideaTitle: 120,
  changes: 30,
  change: 200,
  /** check-plan: the proposed dishes of one week (at most 84 meals), their ingredients, the diet labels. */
  planDishes: 84,
  planIngredients: 40,
  planDiets: 10,
  proteinTarget: 200,
} as const;

export const ADVISE_MODES = ['search', 'ingredients', 'adapt', 'generate', 'ask', 'check-plan'] as const;
export type AdviseMode = (typeof ADVISE_MODES)[number];
export const ADAPTATIONS = ['vegan', 'gluten-free', 'parve', 'less-sugar', 'substitute', 'custom'] as const;
export type Adaptation = (typeof ADAPTATIONS)[number];
export const ADAPTATION_LABELS: Record<Adaptation, string> = {
  vegan: 'טבעוני',
  'gluten-free': 'בלי גלוטן',
  parve: 'פרווה',
  'less-sugar': 'פחות סוכר',
  substitute: 'החלפת רכיב שחסר',
  custom: 'בקשה חופשית / הוספת הוראות מטקסט',
};

const str = (max: number) => z.string().max(max);
const id = z.string().regex(ID_RE);

/** One family recipe, as little as search needs: no person, no story, no photos. */
export const RecipeSummarySchema = z.strictObject({
  id,
  title: str(LIMITS.title),
  ingredients: z.array(str(LIMITS.ingredientName)).max(ADVISE_LIMITS.summaryIngredients),
  tags: z.array(str(ADVISE_LIMITS.tagLabel)).max(ADVISE_LIMITS.summaryTags),
  kashrut: z.enum(KASHRUT).nullable(),
  minutes: z.number().int().min(0).max(LIMITS.minutes * 2).nullable(),
  /** The start of the method (helps "something warm", "no oven"), cut short. */
  steps: str(ADVISE_LIMITS.summarySteps),
  nutritionPerServing: z
    .strictObject({
      calories: z.number().int().min(0).max(200_000),
      proteinG: z.number().min(0).max(20_000),
      carbsG: z.number().min(0).max(20_000),
      fatG: z.number().min(0).max(20_000),
    })
    .nullable()
    .optional(),
});
export type RecipeSummary = z.infer<typeof RecipeSummarySchema>;

/** The recipe to adapt: its content only (the same privacy rule). Units go as labels. */
export const AdaptRecipeSchema = z.strictObject({
  id,
  title: str(LIMITS.title),
  servings: z.number().int().min(1).max(LIMITS.servings).nullable(),
  kashrut: z.enum(KASHRUT).nullable(),
  groups: z
    .array(
      z.strictObject({
        title: str(LIMITS.groupTitle),
        items: z
          .array(
            z.strictObject({
              qty: z.number().min(0).max(LIMITS.qty).nullable(),
              unitId: id.nullable(),
              unit: str(ADVISE_LIMITS.unitLabel),
              name: str(LIMITS.ingredientName),
              note: str(LIMITS.ingredientNote),
            }),
          )
          .max(LIMITS.ingredients),
      }),
    )
    .max(LIMITS.groups),
  steps: z.array(str(LIMITS.stepText)).max(LIMITS.steps),
  tags: z.array(str(ADVISE_LIMITS.tagLabel)).max(ADVISE_LIMITS.summaryTags),
});
export type AdaptRecipe = z.infer<typeof AdaptRecipeSchema>;

/** check-plan (FEATURE_PLAN_BATCH2 item 3): one proposed dish, content only (no story, person, steps or photos). */
export const PlanDishSchema = z.strictObject({
  id,
  title: str(LIMITS.title),
  kashrut: z.enum(KASHRUT).nullable(),
  servings: z.number().int().min(1).max(LIMITS.servings).nullable(),
  ingredients: z
    .array(z.strictObject({ qty: z.number().min(0).max(LIMITS.qty).nullable(), unit: str(ADVISE_LIMITS.unitLabel), name: str(LIMITS.ingredientName) }))
    .max(ADVISE_LIMITS.planIngredients),
  /** Known from the recipe's nutrition; null asks the AI for an estimate. */
  proteinPerServingG: z.number().min(0).max(2000).nullable(),
});
export type PlanDish = z.infer<typeof PlanDishSchema>;

const uniqueIds = (rs: readonly { id: string }[]) => new Set(rs.map((r) => r.id)).size === rs.length;
const summaries = z.array(RecipeSummarySchema).max(ADVISE_LIMITS.recipes).refine(uniqueIds, 'duplicate recipe id');
const question = z.string().trim().max(ADVISE_LIMITS.question);
const base = { familyId: id };

/**
 * Batch 2 item 2: the recipe editor's AI assistant (adapt) may send photos of the recipe. At most
 * three, and small enough together to fit the Worker's /ai/advise body limit (6 MB) with the rest.
 */
export const ADAPT_PHOTOS = { max: 3, totalChars: 5_000_000 } as const;
/** What the assistant asks when the cook attached photos and wrote nothing. */
export const DEFAULT_PHOTO_INSTRUCTION = 'השלם מה שחסר מהצילום';
/** Shown (and the form left as it was) when the photos hold no recipe. */
export const NO_RECIPE_IN_PHOTO = 'לא נמצא מתכון בצילום, והטופס לא השתנה. אפשר לצלם שוב את דף המתכון או לכתוב מה להוסיף.';
const adaptPhotos = z
  .array(z.strictObject(ImagePartSchema.shape))
  .min(1)
  .max(ADAPT_PHOTOS.max)
  .refine((ims) => ims.reduce((n, im) => n + im.data.length, 0) <= ADAPT_PHOTOS.totalChars, 'photos too large');

export const AdviseRequestSchema = z.discriminatedUnion('mode', [
  z.strictObject({ ...base, mode: z.literal('search'), question: question.min(1), recipes: summaries }),
  z
    .strictObject({
      ...base,
      mode: z.literal('ingredients'),
      question: question.default(''),
      ingredients: z.string().trim().max(ADVISE_LIMITS.ingredientsText).default(''),
      /** A photo of the fridge or pantry (food only; the prompt says never to describe people). */
      image: ImagePartSchema.optional(),
      recipes: summaries,
    })
    .refine((r) => r.ingredients.length > 0 || r.image !== undefined, 'ingredients or a photo'),
  z.strictObject({
    ...base,
    mode: z.literal('adapt'),
    question: question.default(''),
    adaptation: z.enum(ADAPTATIONS),
    missing: z.string().trim().max(ADVISE_LIMITS.missing).default(''),
    recipe: AdaptRecipeSchema,
    options: ImportOptionsSchema,
    /** Batch 2 item 2: photos of the recipe (a cookbook page, a card) to fill in what is missing. */
    images: adaptPhotos.optional(),
  }),
  // 1113b item 4: a new recipe from the cook's description, what they have, and maybe a photo of
  // the fridge or of a dish. The answer is a draft in the import shape (family ids only).
  z.strictObject({
    ...base,
    mode: z.literal('generate'),
    question: question.min(1),
    ingredients: z.string().trim().max(ADVISE_LIMITS.ingredientsText).default(''),
    image: ImagePartSchema.optional(),
    options: ImportOptionsSchema,
  }),
  // "שאל על המתכון": a question about the recipe that is open (on its page or in cook mode). The
  // same privacy scope as adapt: recipe content only, no names, story or fromPerson. The answer is
  // text plus optional from/to/why changes, never a recipe; nothing is saved.
  z.strictObject({
    ...base,
    mode: z.literal('ask'),
    question: z.string().trim().min(1).max(ADVISE_LIMITS.askQuestion),
    recipe: AdaptRecipeSchema,
  }),
  // "בדיקה עם AI" on the automatic week plan: do the proposed dishes fit the chosen diets, and
  // how much protein a serving has where the recipe has no nutrition. Read-only: nothing is saved.
  z
    .strictObject({
      ...base,
      mode: z.literal('check-plan'),
      /** The chosen diets' labels, as the family named them. */
      diets: z.array(z.string().trim().min(1).max(ADVISE_LIMITS.tagLabel)).max(ADVISE_LIMITS.planDiets),
      /** Protein per serving wanted at lunch and dinner; null = none. */
      proteinTargetG: z.number().int().min(1).max(ADVISE_LIMITS.proteinTarget).nullable(),
      dishes: z.array(PlanDishSchema).min(1).max(ADVISE_LIMITS.planDishes).refine(uniqueIds, 'duplicate dish id'),
    })
    .refine((r) => r.diets.length > 0 || r.proteinTargetG !== null, 'a diet or a protein target'),
]);

/** Modes whose answer is a recipe draft (reviewed, then saved). */
const DRAFT_MODES: readonly AdviseMode[] = ['adapt', 'generate'];

/** 1113b item 4: where a generated recipe came from (no link, author or platform; rules check it). */
export function aiGeneratedSource(withImage: boolean) {
  return {
    kind: 'ai-generated' as const,
    platform: null,
    url: null,
    urlHash: null,
    author: null,
    authorUrl: null,
    extractedFrom: withImage ? (['text', 'image'] as ('text' | 'image')[]) : (['text'] as ('text' | 'image')[]),
    originalText: '',
  };
}
export type AdviseRequest = z.input<typeof AdviseRequestSchema>;
export type AdviseRequestParsed = z.infer<typeof AdviseRequestSchema>;

// ---------------------------------------------------------------------------------------------
// The answer (after cleaning). The same schema runs on the Worker and again in the browser.

export interface AdviseContext {
  mode: AdviseMode;
  /** The recipe ids the client sent: a match outside them is dropped. */
  recipeIds: ReadonlySet<string>;
  /** Option ids the family sent (adapt); other ids in the draft are dropped. */
  allowed: AllowedIds;
}

const EMPTY_ALLOWED: AllowedIds = { course: new Set(), mainIngredient: new Set(), cuisine: new Set(), diet: new Set(), occasion: new Set(), unit: new Set() };

export function adviseContextOf(req: AdviseRequestParsed): AdviseContext {
  if (req.mode === 'ask') return { mode: 'ask', recipeIds: new Set(), allowed: EMPTY_ALLOWED };
  if (req.mode === 'check-plan') return { mode: 'check-plan', recipeIds: new Set(req.dishes.map((d) => d.id)), allowed: EMPTY_ALLOWED };
  if (req.mode === 'adapt' || req.mode === 'generate') {
    const allowed = {} as Record<keyof AllowedIds, Set<string>>;
    for (const [k, list] of Object.entries(req.options)) allowed[k as keyof AllowedIds] = new Set(list.map((o) => o.id));
    return { mode: req.mode, recipeIds: new Set(req.mode === 'adapt' ? [req.recipe.id] : []), allowed };
  }
  return { mode: req.mode, recipeIds: new Set(req.recipes.map((r) => r.id)), allowed: EMPTY_ALLOWED };
}

/** Phase 8a item 2: the advisor answers only about the family's cooking. */
export const ADVISE_STATUS = ['ok', 'off_topic'] as const;
export type AdviseStatus = (typeof ADVISE_STATUS)[number];
/** Shown instead of anything the model wrote when a question is out of scope. */
export const OFF_TOPIC_MESSAGE = 'היועץ עונה רק על בישול: מתכונים, רכיבים ותחליפים, כשרות, שבת ופסח, והמתכונים בספר של המשפחה. אפשר לשאול משהו מהמטבח.';

export function adviseResultSchema(ctx: AdviseContext) {
  const recipe = aiRecipeSchema(ctx.allowed);
  return z
    .object({
      // A missing or unknown status (older answers kept in this tab) counts as on topic.
      status: z.enum(ADVISE_STATUS).catch('ok'),
      answer: cleanedText(ADVISE_LIMITS.answer),
      matches: z
        .array(z.object({ id: z.string().catch(''), reason: cleanedText(ADVISE_LIMITS.reason) }).catch({ id: '', reason: '' }))
        .catch([])
        .transform((ms) => {
          const seen = new Set<string>();
          return ms
            .filter((m) => !DRAFT_MODES.includes(ctx.mode) && ctx.recipeIds.has(m.id) && !seen.has(m.id) && seen.add(m.id))
            .slice(0, ctx.mode === 'check-plan' ? ADVISE_LIMITS.planDishes : ADVISE_LIMITS.matches);
        }),
      ideas: z
        .array(z.object({ title: cleanedText(ADVISE_LIMITS.ideaTitle), why: cleanedText(ADVISE_LIMITS.reason) }).catch({ title: '', why: '' }))
        .catch([])
        .transform((is) => (DRAFT_MODES.includes(ctx.mode) || ctx.mode === 'ask' || ctx.mode === 'check-plan' ? [] : is.filter((i) => i.title !== '').slice(0, ADVISE_LIMITS.ideas))),
      // check-plan: protein per serving (g) for the dishes sent; anything else is dropped.
      estimates: z
        .array(z.object({ id: z.string().catch(''), proteinG: z.number().min(0).max(2000).catch(-1) }).catch({ id: '', proteinG: -1 }))
        .catch([])
        .transform((es) => {
          const seen = new Set<string>();
          return es
            .filter((e) => ctx.mode === 'check-plan' && e.proteinG >= 0 && ctx.recipeIds.has(e.id) && !seen.has(e.id) && seen.add(e.id))
            .map((e) => ({ id: e.id, proteinG: Math.round(e.proteinG) }));
        }),
      changes: z
        .array(z.object({ from: cleanedText(ADVISE_LIMITS.change), to: cleanedText(ADVISE_LIMITS.change), why: cleanedText(ADVISE_LIMITS.reason) }).catch({ from: '', to: '', why: '' }))
        .catch([])
        .transform((cs) => (ctx.mode === 'adapt' || ctx.mode === 'ask' ? cs.filter((c) => c.from !== '' || c.to !== '').slice(0, ADVISE_LIMITS.changes) : [])),
      recipe: recipe
        .nullable()
        .catch(null)
        // An advisor draft has no pictures to point at: a cover box (a field of the import shape) is never kept (Fable review I1).
        .transform((r) => (DRAFT_MODES.includes(ctx.mode) && r && hasRecipeContent(r) ? { ...r, cover: null } : null)),
    })
    .transform(({ estimates, ...r }) =>
      r.status === 'off_topic'
        ? // Nothing the model wrote is kept: only the fixed message.
          { mode: ctx.mode, status: r.status, answer: OFF_TOPIC_MESSAGE, matches: [], ideas: [], changes: [], recipe: null }
        : { mode: ctx.mode, ...r, ...(ctx.mode === 'check-plan' ? { estimates } : {}) },
    );
}
export type AdviseResult = z.infer<ReturnType<typeof adviseResultSchema>>;
