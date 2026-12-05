import type { RecipeContent } from './recipe';

// Recipe page layout (PLAN.md §13א feature 4): slots in a grid, never free pixel positions.
// Types, fixed catalogues, template defaults, a lenient reader and pure helpers live here (no Zod,
// no React). The Zod schema that validates before saving is ./layoutSchema (editor chunk only).
// Firestore Rules check the top-level shape and list sizes (firestore.rules → validLayout).
//
// Reading order: `order` is one global rank over all blocks. Phones (and narrow containers) show
// the blocks in that order; wide screens split them into the two columns, keeping the rank order
// inside each column. So moving a block on the phone preview also decides where it sits in its
// column, and the page never needs a second "mobile order".

export const LAYOUT_SCHEMA_VERSION = 1;

export const TEMPLATE_IDS = ['classic', 'magazine', 'grandma', 'minimal', 'festive'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];
export const DEFAULT_TEMPLATE_ID: TemplateId = 'classic';

export const BLOCK_TYPES = ['hero', 'story', 'ingredients', 'steps', 'serving', 'tips', 'notes', 'scans', 'gallery', 'text'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
/** Types whose content lives in the block itself (`body`), not in the recipe's fields. */
export const BODY_BLOCK_TYPES: readonly BlockType[] = ['serving', 'tips', 'notes', 'text'];
/** Every type except free text appears exactly once. */
export const SINGLETON_BLOCK_TYPES = BLOCK_TYPES.filter((t) => t !== 'text');

export const COLUMNS = ['main', 'side'] as const;
export type Column = (typeof COLUMNS)[number];
export const BLOCK_STYLE_IDS = ['plain', 'card', 'tinted', 'outlined'] as const;
export type BlockStyleId = (typeof BLOCK_STYLE_IDS)[number];

export const PLACEMENTS = ['hero', 'side', 'after-block', 'in-step', 'gallery'] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const ASPECTS = ['1:1', '4:3', '3:2', '16:9', 'auto'] as const;
export type Aspect = (typeof ASPECTS)[number];

export const ANCHORS = ['top-start', 'top-end', 'bottom-start', 'bottom-end', 'center'] as const;
export type Anchor = (typeof ANCHORS)[number];
export const DECOR_SIZES = ['s', 'm', 'l'] as const;
export type DecorSize = (typeof DECOR_SIZES)[number];
/** Decorations sit on an image or beside a heading, never on body text (PLAN.md §13א). */
export const DECOR_TARGET_KINDS = ['image', 'heading'] as const;
export type DecorTargetKind = (typeof DECOR_TARGET_KINDS)[number];

export const FRAME_IDS = ['none', 'line', 'double', 'stitched', 'corners'] as const;
export const HEADING_STYLE_IDS = ['serif', 'sans', 'underline', 'band'] as const;
export const SUBHEADING_STYLE_IDS = ['olive', 'accent', 'ink'] as const;
export const PALETTE_IDS = ['terracotta', 'olive', 'plum', 'teal', 'honey'] as const;
export const DIVIDER_IDS = ['none', 'line', 'double', 'dots', 'sprig'] as const;
export type FrameId = (typeof FRAME_IDS)[number];
export type HeadingStyleId = (typeof HEADING_STYLE_IDS)[number];
export type SubheadingStyleId = (typeof SUBHEADING_STYLE_IDS)[number];
export type PaletteId = (typeof PALETTE_IDS)[number];
export type DividerId = (typeof DIVIDER_IDS)[number];

/** Original illustrations (src/layout/decor/illustrations.tsx), Lucide (ISC) and Phosphor (MIT). */
export const ILLUSTRATION_IDS = [
  'challah', 'olive-branch', 'lemon', 'pomegranate', 'wheat', 'teapot', 'rolling-pin', 'whisk', 'pot', 'cutlery',
  'layer-cake', 'cupcake', 'pita', 'tomato', 'garlic', 'chili', 'apple-honey', 'shabbat-candles', 'herb-sprig', 'coffee-cup',
] as const;
export const LUCIDE_DECOR_IDS = ['lucide-croissant', 'lucide-cake-slice', 'lucide-cookie', 'lucide-cherry', 'lucide-citrus', 'lucide-wheat', 'lucide-coffee', 'lucide-chef-hat'] as const;
export const PHOSPHOR_DECOR_IDS = ['ph-avocado', 'ph-bread', 'ph-cheese', 'ph-pepper', 'ph-orange-slice', 'ph-flower-tulip', 'ph-sparkle', 'ph-heart'] as const;
export const DECOR_IDS = [...ILLUSTRATION_IDS, ...LUCIDE_DECOR_IDS, ...PHOSPHOR_DECOR_IDS] as const;
export type DecorId = (typeof DECOR_IDS)[number];

export const LAYOUT_LIMITS = {
  blocks: 20,
  textBlocks: 6,
  images: 40,
  decor: 12,
  blockTitle: 60,
  blockBody: 3000,
  rotate: 15,
} as const;

export interface LayoutBlock {
  id: string;
  type: BlockType;
  column: Column;
  /** Global reading rank (see the note at the top). */
  order: number;
  hidden: boolean;
  /** Own heading instead of the type's default ("לבצק", "הרכבה"). */
  title?: string;
  styleId?: BlockStyleId;
  /** Text of serving/tips/notes/free-text blocks. */
  body?: string;
}
export interface Focal {
  x: number;
  y: number;
}
export interface LayoutImage {
  imageId: string;
  placement: Placement;
  blockId?: string;
  stepId?: string;
  aspect: Aspect;
  focal: Focal;
}
export interface LayoutDecor {
  decorationId: DecorId;
  target: { kind: DecorTargetKind; id: string };
  anchor: Anchor;
  size: DecorSize;
  rotate: number;
}
export interface LayoutTheme {
  frameId: FrameId;
  headingStyleId: HeadingStyleId;
  subheadingStyleId: SubheadingStyleId;
  accentPaletteId: PaletteId;
  dividerId: DividerId;
}
export interface RecipeLayout {
  templateId: TemplateId;
  blocks: LayoutBlock[];
  images: LayoutImage[];
  decor: LayoutDecor[];
  theme: LayoutTheme;
  schemaVersion: typeof LAYOUT_SCHEMA_VERSION;
}

// ---------- templates ----------
export interface TemplateDef {
  id: TemplateId;
  label: string;
  description: string;
  /** The hero photo spans the top with the title on it (always over a scrim). */
  heroOverlay: boolean;
  /** Where the side column sits on wide screens (logical: start = right in Hebrew). */
  sideAt: 'start' | 'end';
  /** Blocks in reading order. */
  blocks: { type: BlockType; column: Column }[];
  theme: LayoutTheme;
}

const b = (type: BlockType, column: Column) => ({ type, column });

export const TEMPLATES: Record<TemplateId, TemplateDef> = {
  classic: {
    id: 'classic',
    label: 'קלאסי',
    description: 'תמונה וסיפור, ואז הרכיבים לצד ההכנה',
    heroOverlay: false,
    sideAt: 'start',
    blocks: [b('hero', 'main'), b('story', 'main'), b('ingredients', 'side'), b('steps', 'main'), b('serving', 'main'), b('tips', 'side'), b('notes', 'side'), b('scans', 'main'), b('gallery', 'main')],
    theme: { frameId: 'none', headingStyleId: 'serif', subheadingStyleId: 'olive', accentPaletteId: 'terracotta', dividerId: 'none' },
  },
  magazine: {
    id: 'magazine',
    label: 'מגזין',
    description: 'תמונה גדולה עם הכותרת עליה',
    heroOverlay: true,
    sideAt: 'end',
    blocks: [b('hero', 'main'), b('story', 'main'), b('ingredients', 'side'), b('steps', 'main'), b('tips', 'side'), b('serving', 'main'), b('notes', 'side'), b('gallery', 'main'), b('scans', 'main')],
    theme: { frameId: 'none', headingStyleId: 'sans', subheadingStyleId: 'accent', accentPaletteId: 'plum', dividerId: 'line' },
  },
  grandma: {
    id: 'grandma',
    label: 'כרטיס של סבתא',
    description: 'כרטיס תפור, הסיפור קודם',
    heroOverlay: false,
    sideAt: 'start',
    blocks: [b('story', 'main'), b('hero', 'side'), b('ingredients', 'side'), b('steps', 'main'), b('notes', 'side'), b('tips', 'main'), b('serving', 'main'), b('scans', 'main'), b('gallery', 'side')],
    theme: { frameId: 'stitched', headingStyleId: 'serif', subheadingStyleId: 'olive', accentPaletteId: 'honey', dividerId: 'sprig' },
  },
  minimal: {
    id: 'minimal',
    label: 'מינימלי',
    description: 'נקי ושקט, רכיבים והכנה',
    heroOverlay: false,
    sideAt: 'start',
    blocks: [b('hero', 'main'), b('ingredients', 'side'), b('steps', 'main'), b('story', 'main'), b('serving', 'main'), b('tips', 'side'), b('notes', 'side'), b('scans', 'main'), b('gallery', 'main')],
    theme: { frameId: 'line', headingStyleId: 'sans', subheadingStyleId: 'ink', accentPaletteId: 'olive', dividerId: 'line' },
  },
  festive: {
    id: 'festive',
    label: 'חגיגי',
    description: 'מסגרת עם פינות וכותרות בפס צבע',
    heroOverlay: false,
    sideAt: 'end',
    blocks: [b('hero', 'main'), b('story', 'main'), b('ingredients', 'side'), b('steps', 'main'), b('serving', 'main'), b('tips', 'side'), b('notes', 'side'), b('gallery', 'main'), b('scans', 'main')],
    theme: { frameId: 'corners', headingStyleId: 'band', subheadingStyleId: 'accent', accentPaletteId: 'teal', dividerId: 'double' },
  },
};

export const BLOCK_LABELS: Record<BlockType, string> = {
  hero: 'תמונה ראשית',
  story: 'הסיפור',
  ingredients: 'רכיבים',
  steps: 'אופן ההכנה',
  serving: 'סיום והגשה',
  tips: 'טיפים',
  notes: 'הערות',
  scans: 'המתכון המקורי',
  gallery: 'גלריה',
  text: 'טקסט חופשי',
};

export const isTemplateId = (v: unknown): v is TemplateId => (TEMPLATE_IDS as readonly unknown[]).includes(v);

/** The template's blocks and theme. Singleton blocks get their type as id (stable decor targets). */
export function defaultLayout(templateId: TemplateId = DEFAULT_TEMPLATE_ID): RecipeLayout {
  const t = TEMPLATES[templateId];
  return {
    templateId,
    blocks: t.blocks.map((x, i) => ({ id: x.type, type: x.type, column: x.column, order: i, hidden: false })),
    images: [],
    decor: [],
    theme: { ...t.theme },
    schemaVersion: LAYOUT_SCHEMA_VERSION,
  };
}

/**
 * Switches template (or resets to it) without losing what the person wrote: block titles,
 * bodies, hidden flags and free-text blocks stay; positions and theme come from the template.
 */
export function applyTemplate(layout: RecipeLayout, templateId: TemplateId, keep: { theme?: boolean } = {}): RecipeLayout {
  const base = defaultLayout(templateId);
  const byType = new Map(layout.blocks.filter((x) => x.type !== 'text').map((x) => [x.type, x]));
  const blocks: LayoutBlock[] = base.blocks.map((x) => {
    const old = byType.get(x.type);
    return old ? { ...old, column: x.column, order: x.order } : x;
  });
  const texts = layout.blocks.filter((x) => x.type === 'text').sort((p, q) => p.order - q.order);
  texts.forEach((x, i) => blocks.push({ ...x, column: 'main', order: blocks.length + i }));
  return { ...layout, templateId, blocks: renumber(blocks), theme: keep.theme ? layout.theme : base.theme };
}

// ---------- ordering helpers (pure; the editor and the renderer share them) ----------
const byOrder = (p: LayoutBlock, q: LayoutBlock) => p.order - q.order;

/** Ranks 0..n-1 in the current order. */
export function renumber(blocks: LayoutBlock[]): LayoutBlock[] {
  return [...blocks].sort(byOrder).map((x, i) => (x.order === i ? x : { ...x, order: i }));
}

/** Reading order (phones, narrow containers, screen readers). */
export function readingOrder(blocks: LayoutBlock[]): LayoutBlock[] {
  return [...blocks].sort(byOrder);
}

export function columnBlocks(blocks: LayoutBlock[], column: Column): LayoutBlock[] {
  return readingOrder(blocks).filter((x) => x.column === column);
}

/** Moves a block to `index` in the reading order (phone preview). */
export function moveInReadingOrder(blocks: LayoutBlock[], id: string, index: number): LayoutBlock[] {
  const list = readingOrder(blocks);
  const from = list.findIndex((x) => x.id === id);
  if (from < 0) return blocks;
  const [moved] = list.splice(from, 1);
  if (!moved) return blocks;
  list.splice(Math.max(0, Math.min(index, list.length)), 0, moved);
  return list.map((x, i) => ({ ...x, order: i }));
}

/**
 * Moves a block into `column` at `index` among that column's blocks (two-column preview). Its
 * reading rank lands right after the block it now follows in that column (or before the first).
 */
export function moveToColumn(blocks: LayoutBlock[], id: string, column: Column, index: number): LayoutBlock[] {
  const list = readingOrder(blocks);
  const from = list.findIndex((x) => x.id === id);
  const movedBlock = list[from];
  if (!movedBlock) return blocks;
  list.splice(from, 1);
  const moved = { ...movedBlock, column };
  const inColumn = list.filter((x) => x.column === column);
  const i = Math.max(0, Math.min(index, inColumn.length));
  let at: number;
  if (inColumn.length === 0) at = Math.min(from, list.length);
  else if (i === 0) at = list.indexOf(inColumn[0] as LayoutBlock);
  else at = list.indexOf(inColumn[i - 1] as LayoutBlock) + 1;
  list.splice(at, 0, moved);
  return list.map((x, k) => ({ ...x, order: k }));
}

// ---------- lenient reader: never throws; unknown values fall back, dangling parts are dropped ----------
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
const clamp01 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
const shortStr = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

export function readLayout(raw: unknown): RecipeLayout | null {
  if (!isObj(raw)) return null;
  // A template that no longer exists falls back to the default without losing the blocks.
  const templateId = isTemplateId(raw.templateId) ? raw.templateId : DEFAULT_TEMPLATE_ID;
  const tpl = TEMPLATES[templateId];
  const seenIds = new Set<string>();
  const seenTypes = new Set<BlockType>();
  const blocks: LayoutBlock[] = [];
  for (const x of Array.isArray(raw.blocks) ? raw.blocks : []) {
    if (!isObj(x) || typeof x.id !== 'string' || !x.id || seenIds.has(x.id)) continue;
    if (!(BLOCK_TYPES as readonly unknown[]).includes(x.type)) continue;
    const type = x.type as BlockType;
    if (type !== 'text' && seenTypes.has(type)) continue;
    seenIds.add(x.id);
    seenTypes.add(type);
    const block: LayoutBlock = {
      id: x.id,
      type,
      column: oneOf(COLUMNS, x.column, 'main'),
      order: typeof x.order === 'number' && Number.isFinite(x.order) ? x.order : blocks.length,
      hidden: x.hidden === true,
    };
    const title = shortStr(x.title, LAYOUT_LIMITS.blockTitle);
    if (title !== undefined) block.title = title;
    if ((BLOCK_STYLE_IDS as readonly unknown[]).includes(x.styleId)) block.styleId = x.styleId as BlockStyleId;
    const body = shortStr(x.body, LAYOUT_LIMITS.blockBody);
    if (body !== undefined) block.body = body;
    blocks.push(block);
  }
  // Block types added after this layout was saved join at the end, where the template puts them.
  for (const d of tpl.blocks) {
    if (!seenTypes.has(d.type) && !seenIds.has(d.type)) blocks.push({ id: d.type, type: d.type, column: d.column, order: Number.MAX_SAFE_INTEGER, hidden: false });
  }
  const images: LayoutImage[] = [];
  const seenImages = new Set<string>();
  for (const x of Array.isArray(raw.images) ? raw.images : []) {
    if (!isObj(x) || typeof x.imageId !== 'string' || seenImages.has(x.imageId)) continue;
    if (!(PLACEMENTS as readonly unknown[]).includes(x.placement)) continue;
    seenImages.add(x.imageId);
    const img: LayoutImage = {
      imageId: x.imageId,
      placement: x.placement as Placement,
      aspect: oneOf(ASPECTS, x.aspect, '4:3'),
      focal: isObj(x.focal) ? { x: clamp01(x.focal.x), y: clamp01(x.focal.y) } : { x: 0.5, y: 0.5 },
    };
    if (typeof x.blockId === 'string') img.blockId = x.blockId;
    if (typeof x.stepId === 'string') img.stepId = x.stepId;
    images.push(img);
  }
  const decor: LayoutDecor[] = [];
  for (const x of Array.isArray(raw.decor) ? raw.decor : []) {
    if (!isObj(x) || !isObj(x.target) || typeof x.target.id !== 'string') continue;
    if (!(DECOR_IDS as readonly unknown[]).includes(x.decorationId)) continue;
    if (!(DECOR_TARGET_KINDS as readonly unknown[]).includes(x.target.kind)) continue;
    const rot = typeof x.rotate === 'number' && Number.isFinite(x.rotate) ? Math.round(x.rotate) : 0;
    decor.push({
      decorationId: x.decorationId as DecorId,
      target: { kind: x.target.kind as DecorTargetKind, id: x.target.id },
      anchor: oneOf(ANCHORS, x.anchor, 'top-end'),
      size: oneOf(DECOR_SIZES, x.size, 'm'),
      rotate: Math.max(-LAYOUT_LIMITS.rotate, Math.min(LAYOUT_LIMITS.rotate, rot)),
    });
  }
  const th = isObj(raw.theme) ? raw.theme : {};
  return {
    templateId,
    blocks: renumber(blocks),
    images,
    decor,
    theme: {
      frameId: oneOf(FRAME_IDS, th.frameId, tpl.theme.frameId),
      headingStyleId: oneOf(HEADING_STYLE_IDS, th.headingStyleId, tpl.theme.headingStyleId),
      subheadingStyleId: oneOf(SUBHEADING_STYLE_IDS, th.subheadingStyleId, tpl.theme.subheadingStyleId),
      accentPaletteId: oneOf(PALETTE_IDS, th.accentPaletteId, tpl.theme.accentPaletteId),
      dividerId: oneOf(DIVIDER_IDS, th.dividerId, tpl.theme.dividerId),
    },
    schemaVersion: LAYOUT_SCHEMA_VERSION,
  };
}

// ---------- images ----------
type ImageContent = Pick<RecipeContent, 'coverImageId' | 'originalScanIds' | 'steps'>;

export interface PlacedImage extends LayoutImage {
  /** Where the photo comes from in the recipe. */
  source: 'cover' | 'step' | 'scan';
}

/** Default placement of every recipe photo the layout doesn't mention. */
function defaultImages(c: ImageContent): PlacedImage[] {
  const out: PlacedImage[] = [];
  if (c.coverImageId) out.push({ imageId: c.coverImageId, placement: 'hero', aspect: '3:2', focal: { x: 0.5, y: 0.5 }, source: 'cover' });
  for (const s of c.steps) {
    if (s.imageId) out.push({ imageId: s.imageId, placement: 'in-step', stepId: s.id, aspect: '4:3', focal: { x: 0.5, y: 0.5 }, source: 'step' });
  }
  return out;
}

export function imageSource(c: ImageContent, imageId: string): PlacedImage['source'] | null {
  if (c.coverImageId === imageId) return 'cover';
  if (c.steps.some((s) => s.imageId === imageId)) return 'step';
  if (c.originalScanIds.includes(imageId)) return 'scan';
  return null;
}

/**
 * Every photo with its effective placement: the layout's entry if it has one (and it still points
 * at something that exists), else the default. Scans not placed elsewhere stay in the scans block,
 * so they are not listed. At most one hero.
 */
export function placedImages(layout: RecipeLayout, c: ImageContent): PlacedImage[] {
  const blockIds = new Set(layout.blocks.map((x) => x.id));
  const stepIds = new Set(c.steps.map((s) => s.id));
  const explicit = new Map<string, PlacedImage>();
  for (const img of layout.images) {
    const source = imageSource(c, img.imageId);
    if (!source) continue;
    if (img.placement === 'after-block' && !(img.blockId && blockIds.has(img.blockId))) continue;
    if (img.placement === 'in-step' && !(img.stepId && stepIds.has(img.stepId))) continue;
    explicit.set(img.imageId, { ...img, source });
  }
  const out: PlacedImage[] = [];
  for (const d of defaultImages(c)) out.push(explicit.get(d.imageId) ?? d);
  for (const [id, img] of explicit) if (img.source === 'scan' && !out.some((o) => o.imageId === id)) out.push(img);
  let hero = false;
  return out.filter((img) => {
    if (img.placement !== 'hero') return true;
    if (hero) return false;
    hero = true;
    return true;
  });
}

/** Drops parts of a layout that point at things the recipe no longer has (after a content edit). */
export function sanitizeLayout(layout: RecipeLayout, c: ImageContent): RecipeLayout {
  const blockIds = new Set(layout.blocks.map((x) => x.id));
  const stepIds = new Set(c.steps.map((s) => s.id));
  const images = layout.images.filter((img) => {
    if (!imageSource(c, img.imageId)) return false;
    if (img.placement === 'after-block') return !!img.blockId && blockIds.has(img.blockId);
    if (img.placement === 'in-step') return !!img.stepId && stepIds.has(img.stepId);
    return true;
  });
  const imageIds = new Set([c.coverImageId, ...c.originalScanIds, ...c.steps.map((s) => s.imageId)].filter(Boolean));
  const decor = layout.decor.filter((d) => (d.target.kind === 'image' ? imageIds.has(d.target.id) : blockIds.has(d.target.id)));
  return { ...layout, images, decor };
}

// ---------- decorations vs. the photo's focal point ----------
export const DECOR_FRACTION: Record<DecorSize, number> = { s: 0.16, m: 0.24, l: 0.32 };
/** Distance of a corner decoration from the photo's edges, as a fraction of its width. */
export const DECOR_INSET = 0.04;
const FOCAL_MARGIN = 0.05;

export function aspectRatio(a: Aspect): number {
  if (a === 'auto') return 4 / 3;
  const [w, h] = a.split(':').map(Number);
  return (w ?? 4) / (h ?? 3);
}

/** The decoration's box in the photo's 0..1 coordinates (x from the left; the page is RTL). */
export function decorBox(anchor: Anchor, size: DecorSize, aspect: Aspect): { x0: number; y0: number; x1: number; y1: number } {
  const fw = DECOR_FRACTION[size];
  const fh = fw * aspectRatio(aspect);
  const i = DECOR_INSET;
  const iy = i * aspectRatio(aspect);
  const right = { x0: 1 - i - fw, x1: 1 - i };
  const left = { x0: i, x1: i + fw };
  const top = { y0: iy, y1: iy + fh };
  const bottom = { y0: 1 - iy - fh, y1: 1 - iy };
  switch (anchor) {
    case 'top-start':
      return { ...right, ...top };
    case 'top-end':
      return { ...left, ...top };
    case 'bottom-start':
      return { ...right, ...bottom };
    case 'bottom-end':
      return { ...left, ...bottom };
    default:
      return { x0: 0.5 - fw / 2, x1: 0.5 + fw / 2, y0: 0.5 - fh / 2, y1: 0.5 + fh / 2 };
  }
}

export function decorCoversFocal(anchor: Anchor, size: DecorSize, aspect: Aspect, focal: Focal): boolean {
  const box = decorBox(anchor, size, aspect);
  const m = FOCAL_MARGIN;
  return focal.x >= box.x0 - m && focal.x <= box.x1 + m && focal.y >= box.y0 - m && focal.y <= box.y1 + m;
}

/** Anchors where a decoration may not go on the hero photo (the overlaid title's band). */
export function blockedHeroAnchors(templateId: TemplateId): Anchor[] {
  return TEMPLATES[templateId].heroOverlay ? ['bottom-start', 'bottom-end', 'center'] : [];
}

function shortId(len: number): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(len)), (b) => abc[b % abc.length]).join('');
}

export function newTextBlock(order: number): LayoutBlock {
  return { id: `t_${shortId(10)}`, type: 'text', column: 'main', order, hidden: false, title: '', body: '' };
}

/** A block has nothing to show (hidden in the page, a dashed slot in the editor). */
export function isEmptyBlock(block: LayoutBlock, c: RecipeContent, images: PlacedImage[]): boolean {
  switch (block.type) {
    case 'hero':
      return !images.some((i) => i.placement === 'hero');
    case 'story':
      return c.story.trim() === '';
    case 'ingredients':
      return c.ingredientGroups.every((g) => g.items.length === 0);
    case 'steps':
      return c.steps.length === 0;
    case 'scans':
      return !c.originalScanIds.some((id) => !images.some((i) => i.imageId === id));
    case 'gallery':
      return !images.some((i) => i.placement === 'gallery');
    default:
      return (block.body ?? '').trim() === '';
  }
}
