import type { BlockStyleId, BlockType, DividerId, FrameId, HeadingStyleId, SubheadingStyleId, TemplateId } from '../model/layout';

// Visual definitions of the fixed sets (PLAN.md §13א). Static Tailwind class strings, so they are
// generated at build time; every colour is a token (text pairs are checked in palettes.test.ts).

export const FRAME_LABELS: Record<FrameId, string> = { none: 'בלי מסגרת', line: 'קו דק', double: 'קו כפול', stitched: 'תפר', corners: 'פינות' };
export const FRAME_CLASS: Record<FrameId, string> = {
  none: '',
  line: 'rounded-3xl border border-line p-4 @3xl:p-8',
  double: 'rounded-3xl border-[0.3125rem] border-double border-accent p-4 @3xl:p-8',
  stitched: 'rounded-3xl border-2 border-dashed border-accent bg-surface p-4 @3xl:p-8',
  corners: 'rp-frame-corners p-5 @3xl:p-10',
};

export const HEADING_LABELS: Record<HeadingStyleId, string> = { serif: 'קלאסית', sans: 'מודרנית', underline: 'עם קו', band: 'פס צבע' };
export const HEADING_CLASS: Record<HeadingStyleId, string> = {
  serif: 'font-display text-2xl font-bold',
  sans: 'font-body text-2xl font-extrabold',
  underline: 'font-display text-2xl font-bold w-fit max-w-full border-b-[0.1875rem] border-accent pb-1',
  band: 'font-display text-2xl font-bold w-fit max-w-full rounded-lg bg-accent px-3 py-1 text-on-accent',
};

export const SUBHEADING_LABELS: Record<SubheadingStyleId, string> = { olive: 'זית', accent: 'צבע ההדגשה', ink: 'דיו' };
export const SUBHEADING_CLASS: Record<SubheadingStyleId, string> = {
  olive: 'text-olive',
  accent: 'text-accent-strong',
  ink: 'text-ink',
};

export const BLOCK_STYLE_LABELS: Record<BlockStyleId, string> = { plain: 'פשוט', card: 'כרטיס', tinted: 'רקע עדין', outlined: 'מסגרת' };
export const BLOCK_STYLE_CLASS: Record<BlockStyleId, string> = {
  plain: '',
  card: 'rounded-2xl bg-surface p-5 shadow-card',
  tinted: 'rounded-2xl bg-sunken p-5',
  outlined: 'rounded-2xl border border-line p-5',
};

export const DIVIDER_LABELS: Record<DividerId, string> = { none: 'בלי', line: 'קו', double: 'קו כפול', dots: 'נקודות', sprig: 'ענף' };

/** A block's style when the person hasn't picked one: the template's choice. */
const TEMPLATE_BLOCK_STYLES: Record<TemplateId, Partial<Record<BlockType, BlockStyleId>>> = {
  classic: { ingredients: 'tinted', tips: 'tinted' },
  magazine: { ingredients: 'outlined', tips: 'outlined', notes: 'outlined' },
  grandma: { notes: 'tinted' },
  minimal: {},
  festive: { ingredients: 'card', tips: 'card', serving: 'card' },
};

export function blockStyleOf(templateId: TemplateId, type: BlockType, styleId: BlockStyleId | undefined): BlockStyleId {
  return styleId ?? TEMPLATE_BLOCK_STYLES[templateId][type] ?? 'plain';
}

export const DECOR_SIZE_CLASS = { s: 'size-8', m: 'size-12', l: 'size-16' } as const;
/** On a photo: a share of the photo's width (matches DECOR_FRACTION in src/model/layout.ts). */
export const DECOR_IMAGE_WIDTH_CLASS = { s: 'w-[16%]', m: 'w-[24%]', l: 'w-[32%]' } as const;

// "As the original" keeps the photo's own shape, but a very tall one is capped (cropped around
// the focal point), so it never fills a phone screen or runs past a printed A4 page.
export const ASPECT_CLASS = { '1:1': 'aspect-square', '4:3': 'aspect-[4/3]', '3:2': 'aspect-[3/2]', '16:9': 'aspect-video', auto: 'max-h-[32rem] print:max-h-[160mm]' } as const;
