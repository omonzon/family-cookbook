import { z } from './z';
import {
  ANCHORS,
  ASPECTS,
  BLOCK_STYLE_IDS,
  BLOCK_TYPES,
  BODY_BLOCK_TYPES,
  COLUMNS,
  DECOR_IDS,
  DECOR_SIZES,
  DECOR_TARGET_KINDS,
  DIVIDER_IDS,
  FRAME_IDS,
  HEADING_STYLE_IDS,
  LAYOUT_LIMITS,
  LAYOUT_SCHEMA_VERSION,
  PALETTE_IDS,
  PLACEMENTS,
  SINGLETON_BLOCK_TYPES,
  SUBHEADING_STYLE_IDS,
  TEMPLATE_IDS,
  blockedHeroAnchors,
  decorCoversFocal,
  imageSource,
  placedImages,
  renumber,
  type RecipeLayout,
} from './layout';
import { ID_RE, type RecipeContent } from './recipe';

// Zod validation of a page layout before saving (editor chunk only). Enums are the fixed sets
// from ./layout: no free colours, fonts, positions or decorations. Cross-references (images,
// steps, blocks, decor targets) are checked against the recipe in prepareLayout.

const unit = z.number().min(0).max(1);

export const LayoutBlockSchema = z
  .object({
    id: z.string().regex(ID_RE),
    type: z.enum(BLOCK_TYPES),
    column: z.enum(COLUMNS),
    order: z.number().int().min(0).max(10_000),
    hidden: z.boolean(),
    title: z.string().trim().max(LAYOUT_LIMITS.blockTitle).optional(),
    styleId: z.enum(BLOCK_STYLE_IDS).optional(),
    body: z.string().trim().max(LAYOUT_LIMITS.blockBody).optional(),
  })
  .strict();

export const LayoutImageSchema = z
  .object({
    imageId: z.string().max(300),
    placement: z.enum(PLACEMENTS),
    blockId: z.string().regex(ID_RE).optional(),
    stepId: z.string().regex(ID_RE).optional(),
    aspect: z.enum(ASPECTS),
    focal: z.object({ x: unit, y: unit }).strict(),
  })
  .strict();

export const LayoutDecorSchema = z
  .object({
    decorationId: z.enum(DECOR_IDS),
    target: z.object({ kind: z.enum(DECOR_TARGET_KINDS), id: z.string().max(300) }).strict(),
    anchor: z.enum(ANCHORS),
    size: z.enum(DECOR_SIZES),
    rotate: z.number().int().min(-LAYOUT_LIMITS.rotate).max(LAYOUT_LIMITS.rotate),
  })
  .strict();

export const LayoutSchema = z
  .object({
    templateId: z.enum(TEMPLATE_IDS),
    blocks: z.array(LayoutBlockSchema).max(LAYOUT_LIMITS.blocks),
    images: z.array(LayoutImageSchema).max(LAYOUT_LIMITS.images),
    decor: z.array(LayoutDecorSchema).max(LAYOUT_LIMITS.decor),
    theme: z
      .object({
        frameId: z.enum(FRAME_IDS),
        headingStyleId: z.enum(HEADING_STYLE_IDS),
        subheadingStyleId: z.enum(SUBHEADING_STYLE_IDS),
        accentPaletteId: z.enum(PALETTE_IDS),
        dividerId: z.enum(DIVIDER_IDS),
      })
      .strict(),
    schemaVersion: z.literal(LAYOUT_SCHEMA_VERSION),
  })
  .strict();

// The schema and the hand-written type must describe the same shape.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Same<z.infer<typeof LayoutSchema>, RecipeLayout> = true;
void sameShape;

export class LayoutValidationError extends Error {
  readonly issues: { path: PropertyKey[]; message: string }[];
  constructor(issues: { path: PropertyKey[]; message: string }[]) {
    super('invalid layout');
    this.issues = issues;
  }
}

type Issue = { path: PropertyKey[]; message: string };

function crossCheck(l: RecipeLayout, c: RecipeContent): Issue[] {
  const issues: Issue[] = [];
  const add = (path: PropertyKey[], message: string) => issues.push({ path, message });

  // Blocks: unique ids, every singleton type exactly once, a few free-text blocks.
  const ids = new Set<string>();
  const types = new Map<string, number>();
  l.blocks.forEach((b, i) => {
    if (ids.has(b.id)) add(['blocks', i, 'id'], 'בלוק כפול');
    ids.add(b.id);
    types.set(b.type, (types.get(b.type) ?? 0) + 1);
    if (b.body !== undefined && !BODY_BLOCK_TYPES.includes(b.type)) add(['blocks', i, 'body'], 'לבלוק הזה אין טקסט משלו');
  });
  for (const t of SINGLETON_BLOCK_TYPES) {
    const n = types.get(t) ?? 0;
    if (n !== 1) add(['blocks'], n ? `הבלוק "${t}" מופיע ${n} פעמים` : `חסר הבלוק "${t}"`);
  }
  if ((types.get('text') ?? 0) > LAYOUT_LIMITS.textBlocks) add(['blocks'], `עד ${LAYOUT_LIMITS.textBlocks} בלוקים של טקסט חופשי`);

  // Images: real photos of this recipe, each once, pointing at things that exist.
  const stepIds = new Set(c.steps.map((s) => s.id));
  const seen = new Set<string>();
  let heroes = 0;
  l.images.forEach((img, i) => {
    if (!imageSource(c, img.imageId)) add(['images', i, 'imageId'], 'התמונה לא שייכת למתכון');
    if (seen.has(img.imageId)) add(['images', i, 'imageId'], 'תמונה כפולה');
    seen.add(img.imageId);
    if (img.placement === 'hero') heroes++;
    if (img.placement === 'after-block' && !(img.blockId && ids.has(img.blockId))) add(['images', i, 'blockId'], 'הבלוק לא קיים');
    if (img.placement === 'in-step' && !(img.stepId && stepIds.has(img.stepId))) add(['images', i, 'stepId'], 'השלב לא קיים');
    if (img.placement !== 'after-block' && img.blockId !== undefined) add(['images', i, 'blockId'], 'שדה לא צפוי');
    if (img.placement !== 'in-step' && img.stepId !== undefined) add(['images', i, 'stepId'], 'שדה לא צפוי');
  });
  if (heroes > 1) add(['images'], 'רק תמונה ראשית אחת');

  // Decorations: on a photo of this page (never on its focal point) or beside a block heading.
  const placed = placedImages(l, c);
  const heroId = placed.find((p) => p.placement === 'hero')?.imageId;
  const blockedOnHero = blockedHeroAnchors(l.templateId);
  l.decor.forEach((d, i) => {
    if (d.target.kind === 'heading') {
      if (!ids.has(d.target.id)) add(['decor', i, 'target'], 'הכותרת לא קיימת');
      return;
    }
    const img = placed.find((p) => p.imageId === d.target.id);
    if (!img) {
      add(['decor', i, 'target'], 'התמונה לא מוצגת בעמוד');
      return;
    }
    if (decorCoversFocal(d.anchor, d.size, img.aspect, img.focal)) add(['decor', i, 'anchor'], 'העיטור מסתיר את מרכז התמונה');
    if (img.imageId === heroId && blockedOnHero.includes(d.anchor)) add(['decor', i, 'anchor'], 'העיטור יעלה על הכותרת שעל התמונה');
  });
  return issues;
}

/** Validates a layout against the recipe it belongs to; returns it trimmed and re-ranked. */
export function prepareLayout(raw: RecipeLayout, content: RecipeContent): RecipeLayout {
  const res = LayoutSchema.safeParse(raw);
  if (!res.success) throw new LayoutValidationError(res.error.issues.map((i) => ({ path: i.path, message: i.message })));
  const issues = crossCheck(res.data, content);
  if (issues.length) throw new LayoutValidationError(issues);
  return { ...res.data, blocks: renumber(res.data.blocks) };
}
