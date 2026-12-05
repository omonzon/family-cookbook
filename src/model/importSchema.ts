import { ID_RE, KASHRUT, LIMITS, SOURCE_KINDS } from './recipe';
import { NUTRITION_MAX } from './nutritionSchema';
import { ALLERGENS, EQUIPMENT, PROFILE_LIMITS, type AiProfile, type ClarityScore, type Difficulty, type Spice } from './profile';
import { z } from './z';

// AI import contract (PLAN.md §4 item 8, §7.5, §13ב), shared by the Worker and the client.
// AI output is data, never instructions: every string is cleaned (no URLs, no control or bidi
// override characters) and cut to the recipe limits, option ids must be ones the family sent,
// and anything malformed is dropped. The Worker validates, and the client validates again.

export const IMPORT_LIMITS = {
  recipes: 5,
  hashtags: 30,
  uncertain: 200,
  optionItems: 200,
  optionLabel: 40,
  originalLine: 300,
  originalText: 20_000,
  text: 20_000,
  images: 10,
  /** base64 characters per image (≈3 MB of bytes). */
  imageChars: 4_000_000,
  url: 2048,
  author: 100,
  /** Video upload (§13ב): checked in the browser from metadata and again by the Worker. */
  videoBytes: 100_000_000,
  videoSeconds: 180,
  /** IMPORT_PLAN F: a cookbook PDF has at most this many pages (the browser cuts it into windows). */
  bookPages: 150,
  /** IMPORT_PLAN F: recipes in one answer for a window of a cookbook (6 pages can hold many short recipes); `recipes` stays the single-flow limit. */
  bookRecipes: 12,
} as const;

/**
 * Recipes kept from one answer. Photos and PDF pages: up to `bookRecipes`, since one picture often holds
 * several recipes (a card or infographic with three side by side). Text, a page, a post or a video: `recipes`.
 */
export const maxRecipesFor = (mode: string): number => (mode === 'images' ? IMPORT_LIMITS.bookRecipes : IMPORT_LIMITS.recipes);

export const OPTION_LIST_IDS = ['course', 'mainIngredient', 'cuisine', 'diet', 'occasion', 'unit'] as const;
export type OptionListId = (typeof OPTION_LIST_IDS)[number];
export const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'youtube', 'threads'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const EXTRACTED_FROM = ['caption', 'website', 'video', 'image', 'text', 'pdf'] as const;
export const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const VIDEO_MIME = ['video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp'] as const;

// ---------------------------------------------------------------------------------------------
// Cleaning

const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
// C0/C1 controls (except tab/newline), zero-width characters and bidi overrides/isolates.
const range = (a: number, b: number) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`;
const CONTROL = new RegExp(`[${range(0x00, 0x08)}${range(0x0b, 0x1f)}${range(0x7f, 0x9f)}${range(0x200b, 0x200f)}${range(0x202a, 0x202e)}${range(0x2060, 0x2069)}${String.fromCodePoint(0xfeff)}]`, 'g');

/** Text from the AI or a third party, made safe to show and store: no links, no controls, cut. */
export function cleanText(s: string, max: number): string {
  return s
    .normalize('NFC')
    .replace(CONTROL, '')
    .replace(URL_IN_TEXT, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim()
    .slice(0, max)
    .trim();
}

const text = (max: number) =>
  z
    .string()
    .catch('')
    .transform((s) => cleanText(s, max));
/** A string from the AI: anything not a string becomes '', then cleaned and cut (cleanText). */
export const cleanedText = text;

const intIn = (min: number, max: number) =>
  z
    .number()
    .nullable()
    .catch(null)
    .transform((n) => {
      if (n === null || !Number.isFinite(n)) return null;
      const r = Math.round(n);
      return r < min || r > max ? null : r;
    });

// ---------------------------------------------------------------------------------------------
// The family's option lists, sent to the AI as id + label (only ids come back)

export const OptionRefSchema = z.object({
  id: z.string().regex(ID_RE),
  label: z.string().trim().min(1).max(IMPORT_LIMITS.optionLabel),
});
export type OptionRef = z.infer<typeof OptionRefSchema>;
const optionList = z.array(OptionRefSchema).max(IMPORT_LIMITS.optionItems);
export const ImportOptionsSchema = z.object({
  course: optionList,
  mainIngredient: optionList,
  cuisine: optionList,
  diet: optionList,
  occasion: optionList,
  unit: optionList,
});
export type ImportOptions = z.infer<typeof ImportOptionsSchema>;
export type AllowedIds = Record<OptionListId, ReadonlySet<string>>;

export function allowedIdsOf(options: ImportOptions): AllowedIds {
  const out = {} as Record<OptionListId, Set<string>>;
  for (const list of OPTION_LIST_IDS) out[list] = new Set(options[list].map((o) => o.id));
  return out;
}

// ---------------------------------------------------------------------------------------------
// What the AI returns (after cleaning). Paths in `uncertain` use the AI's own indexes.

export const UNCERTAIN_PATH = /^(?:title|servings|prepMin|cookMin|kashrut|groups\.\d{1,2}\.items\.\d{1,3}|steps\.\d{1,2})$/;

// ---------------------------------------------------------------------------------------------
// IMPORT_PLAN G3: where the main photo of the finished dish is, inside one of the pictures sent.

/** The box of a recipe's main photo: `image` is the 1-based number of the picture in the request; the rest are fractions (0-1) of that picture. */
export interface CoverBox {
  image: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The smallest side of a box, as a fraction of the picture (anything smaller is noise, not a photo). */
export const COVER_MIN_SIDE = 0.08;
/** A little slack for rounding in the model's numbers (x + w may reach 1.001). */
const COVER_EDGE_SLACK = 0.001;

const fraction = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000 : null);

/**
 * A box from the model, or null. The model's numbers are data like everything else it returns: each
 * is clamped to 0-1, then the box must be at least 8% wide and high and lie inside the picture
 * (x + w and y + h within 1.001, then cut to exactly 1). Anything else, including NaN, a missing
 * number, text, extra shapes, or an `image` that isn't a whole number from 1 to 10, is null. It
 * never throws and never fails the recipe it belongs to.
 */
export function parseCoverBox(v: unknown): CoverBox | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const image = o.image;
  if (typeof image !== 'number' || !Number.isInteger(image) || image < 1 || image > IMPORT_LIMITS.images) return null;
  const x = fraction(o.x);
  const y = fraction(o.y);
  let w = fraction(o.w);
  let h = fraction(o.h);
  if (x === null || y === null || w === null || h === null) return null;
  if (w < COVER_MIN_SIDE || h < COVER_MIN_SIDE) return null;
  if (x + w > 1 + COVER_EDGE_SLACK || y + h > 1 + COVER_EDGE_SLACK) return null;
  w = Math.round(Math.min(w, 1 - x) * 10_000) / 10_000;
  h = Math.round(Math.min(h, 1 - y) * 10_000) / 10_000;
  return { image, x, y, w, h };
}

/**
 * A box means something only for a picture that was really sent: `pictures` is how many photos or
 * PDF pages the request held (0 for text, a caption, a web page or a video, so every box goes).
 */
export function coversWithin<R extends { cover: CoverBox | null }>(recipes: R[], pictures: number): R[] {
  return recipes.map((r) => (r.cover && r.cover.image <= pictures ? r : { ...r, cover: null }));
}

const coverBox = z
  .unknown()
  .catch(null)
  .transform((v) => parseCoverBox(v));

// ---------------------------------------------------------------------------------------------
// IMPORT_PLAN F3: a window of a cookbook. The model says which pictures of the window a recipe covers
// and whether it began before / goes on after them. All of it is optional and is data like the rest.

/** The first and last picture of a window a recipe is on (1-based within the window). */
export interface PageSpan {
  from: number;
  to: number;
}

/** A page span from the model, or undefined: two whole numbers from 1 to 10 with from <= to. Never throws. */
export function parsePageSpan(v: unknown): PageSpan | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const { from, to } = v as Record<string, unknown>;
  if (typeof from !== 'number' || typeof to !== 'number' || !Number.isInteger(from) || !Number.isInteger(to)) return undefined;
  if (from < 1 || to > IMPORT_LIMITS.images || from > to) return undefined;
  return { from, to };
}

const pageSpan = z
  .unknown()
  .transform((v) => parsePageSpan(v))
  .optional();

/**
 * The cookbook fields mean something only inside a window, and only for pictures that were sent:
 * `pictures` is how many pages the window held, or null when the request was not a window (every
 * field goes). Pages past the last picture are cut to it; a span starting past it goes.
 */
export function bookFieldsWithin<R extends { pages?: PageSpan | undefined; continuesFromPrevious?: boolean | undefined; continuesOnNext?: boolean | undefined }>(recipes: R[], pictures: number | null): R[] {
  return recipes.map((r) => {
    const { pages, continuesFromPrevious, continuesOnNext, ...rest } = r;
    if (pictures === null) return rest as R;
    const cut = pages && pages.from <= pictures ? { from: pages.from, to: Math.min(pages.to, pictures) } : undefined;
    return { ...rest, ...(cut ? { pages: cut } : {}), ...(continuesFromPrevious !== undefined ? { continuesFromPrevious } : {}), ...(continuesOnNext !== undefined ? { continuesOnNext } : {}) } as R;
  });
}

// ---------------------------------------------------------------------------------------------
// The recipe profile ("דירוגים", src/model/profile.ts): estimated inside the same extraction call, and by
// POST /ai/profile for an existing recipe. Data like everything else the model returns.

const roundedIn = (v: unknown, min: number, max: number): number | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const r = Math.round(v);
  return r < min || r > max ? null : r;
};
const enumsIn = <T extends string>(list: readonly T[], v: unknown): T[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is T => list.includes(x as T)))] : []);

/**
 * The model's profile, or null when it is not an object. Every field is cleaned on its own and never sinks
 * the rest: numbers are rounded and out-of-range ones are null, enum lists keep only the app's values
 * (deduplicated), clarity needs a score of 1-5 and keeps at most 5 notes, each cleaned like other AI text
 * (no links, no control characters) and cut to 120 characters. `manual` and `basis` are never taken from
 * the model (the app sets them). Idempotent: the Worker cleans the answer and the client cleans it again.
 */
export function cleanAiProfile(v: unknown): AiProfile | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const bool = (x: unknown) => (typeof x === 'boolean' ? x : null);
  const c = o.clarity;
  let clarity: AiProfile['clarity'] = null;
  if (typeof c === 'object' && c !== null && !Array.isArray(c)) {
    const score = roundedIn((c as Record<string, unknown>).score, 1, 5);
    const rawFixes = (c as Record<string, unknown>).fixes;
    if (score !== null) {
      const fixes = (Array.isArray(rawFixes) ? rawFixes : [])
        .filter((f): f is string => typeof f === 'string')
        .map((f) => cleanText(f, PROFILE_LIMITS.fixText))
        .filter(Boolean)
        .slice(0, PROFILE_LIMITS.fixes);
      clarity = { score: score as ClarityScore, fixes };
    }
  }
  return {
    difficulty: roundedIn(o.difficulty, 1, 3) as Difficulty | null,
    kidsCanHelp: bool(o.kidsCanHelp),
    waitMin: roundedIn(o.waitMin, 0, PROFILE_LIMITS.waitMin),
    spice: roundedIn(o.spice, 0, 3) as Spice | null,
    freezable: bool(o.freezable),
    allergens: enumsIn(ALLERGENS, o.allergens),
    equipment: enumsIn(EQUIPMENT, o.equipment),
    clarity,
  };
}

/** A nutrition extra from the model: absent stays absent, a number is clamped into 0..max, anything else is null. */
const nutritionExtra = (max: number, decimals: 0 | 1) =>
  z
    .unknown()
    .optional()
    .transform((v): number | null | undefined => {
      if (v === undefined) return undefined;
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      const n = Math.min(max, Math.max(0, v));
      return decimals === 0 ? Math.round(n) : Math.round(n * 10) / 10;
    })
    .optional();

/** One recipe as the AI returns it, cleaned (also the advisor's "adapted recipe" draft, Phase 6). */
export function aiRecipeSchema(allowed: AllowedIds) {
  const ids = (list: OptionListId) =>
    z
      .array(z.string())
      .catch([])
      .transform((a) => [...new Set(a.filter((id) => allowed[list].has(id)))].slice(0, LIMITS.tagIds));

  const ingredient = z.object({
    qty: z
      .number()
      .nullable()
      .catch(null)
      .transform((n) => (n === null || !Number.isFinite(n) || n < 0 || n > LIMITS.qty ? null : n)),
    unitId: z
      .string()
      .nullable()
      .catch(null)
      .transform((id) => (id && allowed.unit.has(id) ? id : null)),
    unitText: text(30),
    name: text(LIMITS.ingredientName),
    note: text(LIMITS.ingredientNote),
    optional: z.boolean().optional().catch(undefined),
    original: text(IMPORT_LIMITS.originalLine),
  });

  const group = z.object({
    title: text(LIMITS.groupTitle),
    items: z
      .array(ingredient)
      .catch([])
      .transform((items) => items.filter((i) => i.name !== '').slice(0, LIMITS.ingredients)),
  });

  const step = z.object({
    text: text(LIMITS.stepText),
    original: text(LIMITS.stepText),
  });

  return z.object({
    title: text(LIMITS.title),
    titleOriginal: text(LIMITS.title),
    story: text(LIMITS.story),
    servings: intIn(1, LIMITS.servings),
    prepMin: intIn(0, LIMITS.minutes),
    cookMin: intIn(0, LIMITS.minutes),
    kashrut: z.enum(KASHRUT).nullable().catch(null),
    groups: z
      .array(group)
      .catch([])
      .transform((gs) => {
        // At most 10 groups and 100 ingredients across them (the rules' limits).
        let left: number = LIMITS.ingredients;
        return gs.slice(0, LIMITS.groups).map((g) => {
          const items = g.items.slice(0, Math.max(0, left));
          left -= items.length;
          return { ...g, items };
        }).filter((g) => g.items.length > 0 || g.title !== '');
      }),
    steps: z
      .array(step)
      .catch([])
      .transform((ss) => ss.filter((s) => s.text !== '').slice(0, LIMITS.steps)),
    courseIds: ids('course'),
    mainIngredientIds: ids('mainIngredient'),
    cuisineIds: ids('cuisine'),
    dietIds: ids('diet'),
    occasionIds: ids('occasion'),
    hashtags: z
      .array(z.string())
      .catch([])
      .transform((a) => [...new Set(a.map((h) => cleanText(h.replace(/^[#＃]+/, ''), 40)).filter(Boolean))].slice(0, IMPORT_LIMITS.hashtags)),
    uncertain: z
      .array(z.string())
      .catch([])
      .transform((a) => [...new Set(a.filter((p) => UNCERTAIN_PATH.test(p)))].slice(0, IMPORT_LIMITS.uncertain)),
    sourceLanguage: z
      .string()
      .catch('und')
      .transform((s) => (/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(s) ? s : 'und')),
    /** G3: only photos and PDF pages ask for it; everything else (and any bad box) is null. */
    cover: coverBox,
    /** F3: only a window of a cookbook asks for these three; all optional (absent in every other answer). */
    pages: pageSpan,
    continuesFromPrevious: z.boolean().optional().catch(undefined),
    continuesOnNext: z.boolean().optional().catch(undefined),
    nutrition: z
      .object({
        calories: z.number().min(0).max(200_000),
        proteinG: z.number().min(0).max(20_000),
        carbsG: z.number().min(0).max(20_000),
        fatG: z.number().min(0).max(20_000),
        fiberG: z.number().min(0).max(10_000).nullable().optional(),
        sugarG: nutritionExtra(NUTRITION_MAX.sugarG, 1),
        satFatG: nutritionExtra(NUTRITION_MAX.satFatG, 1),
        sodiumMg: nutritionExtra(NUTRITION_MAX.sodiumMg, 0),
        weightG: nutritionExtra(NUTRITION_MAX.weightG, 0),
      })
      .nullable()
      .optional()
      .catch(null),
    /** Ratings (src/model/profile.ts): null when absent or not an object; never fails the recipe. */
    profile: z
      .unknown()
      .optional()
      .transform((v) => cleanAiProfile(v))
      .optional(),
  });
}

/** Something with neither ingredients nor steps is not a recipe (nothing invented). */
export const hasRecipeContent = (r: { groups: { items: unknown[] }[]; steps: unknown[] }) => r.groups.some((g) => g.items.length > 0) || r.steps.length > 0;

/** `maxRecipes`: see `maxRecipesFor` (5 for text, a page or a post; 12 for photos and PDF pages). */
export function aiResultSchema(allowed: AllowedIds, maxRecipes: number = IMPORT_LIMITS.recipes) {
  const recipe = aiRecipeSchema(allowed);
  return z.object({
    recipes: z
      .array(recipe)
      .catch([])
      // No invented recipe: something with neither ingredients nor steps is not a recipe.
      .transform((rs) => rs.filter(hasRecipeContent).slice(0, maxRecipes)),
    noRecipeReason: text(300),
  });
}
export type AiResult = z.infer<ReturnType<typeof aiResultSchema>>;
export type AiRecipe = AiResult['recipes'][number];

// ---------------------------------------------------------------------------------------------
// Where a recipe came from (stored as recipe.source, PLAN.md §13ב)

const httpsUrl = z
  .string()
  .max(IMPORT_LIMITS.url)
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && !u.username && !u.password;
    } catch {
      return false;
    }
  });

export const SourceInfoSchema = z.object({
  kind: z.enum(SOURCE_KINDS),
  platform: z.enum(PLATFORMS).nullable(),
  url: httpsUrl.nullable(),
  urlHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  author: z
    .string()
    .nullable()
    .transform((s) => (s === null ? null : cleanText(s, IMPORT_LIMITS.author) || null)),
  authorUrl: httpsUrl.nullable().catch(null),
  /**
   * IMPORT_PLAN G1: the main photo of the page or post, a public https link the browser may ask the
   * Worker to fetch (`/import/image`). Never stored on the recipe. Optional on the wire (an old
   * Worker or answer has none) and never fatal: anything that is not a clean https link is null.
   */
  imageUrl: httpsUrl.nullable().catch(null),
  extractedFrom: z.array(z.enum(EXTRACTED_FROM)).max(EXTRACTED_FROM.length),
  /** The text the recipe was read from (caption, page text, pasted text), kept as the original. */
  originalText: z.string().transform((s) => cleanOriginal(s)),
});
export type SourceInfo = z.infer<typeof SourceInfoSchema>;

/** The stored original keeps its links out too (it is shown as plain text). */
export function cleanOriginal(s: string): string {
  return cleanText(s, IMPORT_LIMITS.originalText);
}

export const VIA = ['jsonld', 'ai', 'caption', 'video'] as const;

export function extractResponseSchema(allowed: AllowedIds, maxRecipes: number = IMPORT_LIMITS.recipes) {
  const ai = aiResultSchema(allowed, maxRecipes);
  return z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), via: z.enum(VIA), recipes: ai.shape.recipes, source: SourceInfoSchema }),
    z.object({ status: z.literal('needs_video'), source: SourceInfoSchema }),
    z.object({ status: z.literal('no_recipe'), source: SourceInfoSchema, reason: text(300) }),
  ]);
}
export type ExtractResponse = z.infer<ReturnType<typeof extractResponseSchema>>;

// ---------------------------------------------------------------------------------------------
// Requests to the Worker

export const ImagePartSchema = z.object({
  mimeType: z.enum(IMAGE_MIME),
  data: z.string().min(1).max(IMPORT_LIMITS.imageChars).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

/**
 * IMPORT_PLAN F3: the pictures of this request are pages `start` .. `start + images - 1` of a book of
 * `total` pages (1-based). OUR words to the model, built from these numbers; never data.
 */
export const BookWindowSchema = z.object({
  start: z.number().int().min(1).max(IMPORT_LIMITS.bookPages),
  total: z.number().int().min(1).max(IMPORT_LIMITS.bookPages),
});
export type BookWindow = z.infer<typeof BookWindowSchema>;

const base = { familyId: z.string().regex(ID_RE), options: ImportOptionsSchema };
export const ExtractRequestSchema = z.discriminatedUnion('mode', [
  z.object({ ...base, mode: z.literal('text'), text: z.string().trim().min(1).max(IMPORT_LIMITS.text) }),
  z
    .object({ ...base, mode: z.literal('images'), images: z.array(ImagePartSchema).min(1).max(IMPORT_LIMITS.images), from: z.enum(['image', 'pdf']), window: BookWindowSchema.optional() })
    // A window is a stretch of a PDF's pages: not for photos, and it must lie inside the book.
    .refine((r) => r.window === undefined || (r.from === 'pdf' && r.window.start + r.images.length - 1 <= r.window.total), { message: 'bad window' }),
  z.object({ ...base, mode: z.literal('url'), url: z.string().trim().min(1).max(IMPORT_LIMITS.url) }),
  z.object({ ...base, mode: z.literal('reel'), url: z.string().trim().min(1).max(IMPORT_LIMITS.url) }),
]);
export type ExtractRequest = z.infer<typeof ExtractRequestSchema>;

export const ResolveRequestSchema = z.object({ familyId: z.string().regex(ID_RE), url: z.string().trim().min(1).max(IMPORT_LIMITS.url) });
/** IMPORT_PLAN G2: one image the browser wants fetched for the review (`POST /import/image`). */
export const ImportImageRequestSchema = z.object({ familyId: z.string().regex(ID_RE), url: z.string().trim().min(1).max(IMPORT_LIMITS.url) });
export const ResolveResponseSchema = z.object({
  url: httpsUrl,
  urlHash: z.string().regex(/^[a-f0-9]{64}$/),
  platform: z.enum(PLATFORMS).nullable(),
  contentType: z.enum(['reel', 'post', 'video', 'short', 'website']),
});
export type ResolveResponse = z.infer<typeof ResolveResponseSchema>;
