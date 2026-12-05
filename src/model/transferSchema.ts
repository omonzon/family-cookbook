import { z } from './z';
import { ID_RE, LIMITS, PUBLIC_ID_RE, SOURCE_KINDS, contentOf, tidyContent, type Recipe, type RecipeContent } from './recipe';
import { LABEL_MAX, SYSTEM_KEY_RE, type ListId, type OptionItem } from './options';
import { RecipeContentSchema } from './recipeSchema';
import { DOCS_PER_SEND, RECIPES_PER_DOC, RECIPES_PER_SEND } from '../transfers/model';

// Item 6: one recipe as it travels to another family's book inside recipeTransfers/{id}.recipes.
// The sender builds it (buildTransferRecipe) and the receiver re-validates it (parseTransferRecipe)
// before showing or saving anything: the document was written by someone else.
// What travels: the content (no scans), the import credit without the original text or who
// imported it, and the option items the recipe refers to (id, label, systemKey) so the receiver
// can map them onto its own lists. Never: layout, scans, version link/label, search text, "made it",
// comments, favourites, notes, creator and times.

export const TRANSFER_RECIPE_BYTES = 48 * 1024;
export const TRANSFER_DOC_BYTES = 700 * 1024;

/** The lists a recipe refers to (aisles and meals never travel). */
export const TRANSFER_LISTS = ['course', 'mainIngredient', 'cuisine', 'diet', 'occasion', 'unit'] as const;
export type TransferListId = (typeof TRANSFER_LISTS)[number];
const TAG_FIELD = {
  course: 'courseIds',
  mainIngredient: 'mainIngredientIds',
  cuisine: 'cuisineIds',
  diet: 'dietIds',
  occasion: 'occasionIds',
} as const satisfies Record<Exclude<TransferListId, 'unit'>, keyof RecipeContent>;

const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'youtube', 'threads'] as const;
const httpsUrl = z
  .string()
  .max(2048)
  .refine((s) => {
    if (/\s/.test(s)) return false;
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && !u.username && !u.password;
    } catch {
      return false;
    }
  });

export const TransferSourceSchema = z
  .object({
    kind: z.enum(SOURCE_KINDS),
    platform: z.enum(PLATFORMS).nullable(),
    url: httpsUrl.nullable(),
    urlHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    author: z.string().max(100).nullable(),
    authorUrl: httpsUrl.nullable(),
    extractedFrom: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(5),
  })
  .strict();
export type TransferSource = z.infer<typeof TransferSourceSchema>;

export const TransferOptionItemSchema = z
  .object({
    id: z.string().regex(ID_RE),
    label: z.string().trim().min(1).max(LABEL_MAX),
    systemKey: z.string().regex(SYSTEM_KEY_RE).nullable(),
  })
  .strict();
export type TransferOptionItem = z.infer<typeof TransferOptionItemSchema>;

const optionList = z.array(TransferOptionItemSchema).max(LIMITS.ingredients);
export const TransferOptionsSchema = z
  .object({
    course: optionList.optional(),
    mainIngredient: optionList.optional(),
    cuisine: optionList.optional(),
    diet: optionList.optional(),
    occasion: optionList.optional(),
    unit: optionList.optional(),
  })
  .strict();
export type TransferOptions = z.infer<typeof TransferOptionsSchema>;

export const TransferRecipeSchema = z
  .object({
    content: RecipeContentSchema.refine((c) => c.originalScanIds.length === 0, { message: 'scans never travel' }),
    source: TransferSourceSchema.optional(),
    options: TransferOptionsSchema,
  })
  .strict();
export type TransferRecipe = z.infer<typeof TransferRecipeSchema>;

export const jsonBytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v) ?? '').length;

export class TooManyRecipesError extends Error {
  constructor() {
    super(`אפשר לשלוח עד ${RECIPES_PER_SEND} מתכונים בבת אחת.`);
  }
}

function isManual(r: Recipe): boolean {
  const s = r.source;
  return s.kind === 'manual' && !s.platform && !s.url && !s.urlHash && !s.author && !s.authorUrl && s.extractedFrom.length === 0;
}

/** One recipe as it is sent (not yet validated: prepareTransfer and the receiver do that). */
export function buildTransferRecipe(r: Recipe, lists: Partial<Record<ListId, readonly OptionItem[]>>, opts: { includeStory: boolean }): TransferRecipe {
  const base = contentOf(r);
  const options: TransferOptions = {};
  const pick = (list: TransferListId, ids: readonly string[]): string[] => {
    const known = lists[list] ?? [];
    const found: TransferOptionItem[] = [];
    for (const id of ids) {
      const it = known.find((i) => i.id === id);
      if (it && !found.some((f) => f.id === id)) found.push({ id: it.id, label: it.label.slice(0, LABEL_MAX), systemKey: it.systemKey });
    }
    if (found.length) options[list] = found;
    return found.map((f) => f.id);
  };
  const tags = {} as Record<(typeof TAG_FIELD)[keyof typeof TAG_FIELD], string[]>;
  for (const list of Object.keys(TAG_FIELD) as (keyof typeof TAG_FIELD)[]) tags[TAG_FIELD[list]] = pick(list, base[TAG_FIELD[list]]);
  const units = new Set(pick('unit', base.ingredientGroups.flatMap((g) => g.items.map((i) => i.unitId).filter((u): u is string => u !== null))));
  const content: RecipeContent = tidyContent({
    ...base,
    ...tags,
    story: opts.includeStory ? base.story : '',
    fromPerson: opts.includeStory ? base.fromPerson : '',
    ingredientGroups: base.ingredientGroups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, unitId: i.unitId && units.has(i.unitId) ? i.unitId : null })) })),
    originalScanIds: [],
  });
  const out: TransferRecipe = { content, options };
  if (!isManual(r)) {
    const s = r.source;
    out.source = {
      kind: s.kind,
      platform: (PLATFORMS as readonly (string | null)[]).includes(s.platform) ? (s.platform as TransferSource['platform']) : null,
      url: s.url,
      urlHash: s.urlHash,
      author: s.author,
      authorUrl: s.authorUrl,
      extractedFrom: s.extractedFrom.filter((x) => x !== 'family-transfer').slice(0, 5),
    };
  }
  return out;
}

/** A stored recipe from a transfer, strictly re-checked; null when anything is off. */
export function parseTransferRecipe(raw: unknown): TransferRecipe | null {
  if (typeof raw !== 'object' || raw === null || jsonBytes(raw) > TRANSFER_RECIPE_BYTES) return null;
  const res = TransferRecipeSchema.safeParse(raw);
  return res.success ? res.data : null;
}

export interface PreparedTransfer {
  /** Up to 5 documents of up to 10 recipes each, each document ≤700 KB. */
  docs: TransferRecipe[][];
  skipped: { title: string; reason: 'too-large' | 'invalid' }[];
}

/** Builds, checks and splits what is sent. Throws TooManyRecipesError above 50 recipes. */
export function prepareTransfer(recipes: readonly Recipe[], lists: Partial<Record<ListId, readonly OptionItem[]>>, opts: { includeStory: boolean }): PreparedTransfer {
  if (recipes.length > RECIPES_PER_SEND) throw new TooManyRecipesError();
  const skipped: PreparedTransfer['skipped'] = [];
  const ok: TransferRecipe[] = [];
  for (const r of recipes) {
    const built = buildTransferRecipe(r, lists, opts);
    const res = TransferRecipeSchema.safeParse(built);
    if (!res.success) skipped.push({ title: r.title, reason: 'invalid' });
    else if (jsonBytes(res.data) > TRANSFER_RECIPE_BYTES) skipped.push({ title: r.title, reason: 'too-large' });
    else ok.push(res.data);
  }
  const docs: TransferRecipe[][] = [];
  let cur: TransferRecipe[] = [];
  let bytes = 0;
  for (const t of ok) {
    const size = jsonBytes(t) + 1;
    if (cur.length >= RECIPES_PER_DOC || (cur.length > 0 && bytes + size > TRANSFER_DOC_BYTES)) {
      docs.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(t);
    bytes += size;
  }
  if (cur.length) docs.push(cur);
  if (docs.length > DOCS_PER_SEND) throw new TooManyRecipesError();
  return { docs, skipped };
}

/** The photos of a received recipe that may be copied: cover and step photos in the sender book folder. */
export function transferImageIds(t: TransferRecipe, fromFamilyId: string): string[] {
  const ids = [t.content.coverImageId, ...t.content.steps.map((s) => s.imageId)];
  return ids.filter((id): id is string => typeof id === 'string' && isTransferImage(id, fromFamilyId));
}

export function isTransferImage(id: string, fromFamilyId: string): boolean {
  return PUBLIC_ID_RE.test(id) && id.length <= 300 && id.startsWith(`families/${fromFamilyId}/`) && !id.includes('/madeit/');
}
