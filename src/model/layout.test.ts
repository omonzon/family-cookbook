import { describe, expect, it } from 'vitest';
import {
  BLOCK_TYPES,
  DECOR_IDS,
  TEMPLATES,
  TEMPLATE_IDS,
  applyTemplate,
  columnBlocks,
  decorCoversFocal,
  defaultLayout,
  isEmptyBlock,
  moveInReadingOrder,
  moveToColumn,
  newTextBlock,
  placedImages,
  readLayout,
  readingOrder,
  sanitizeLayout,
  type RecipeLayout,
} from './layout';
import { LayoutValidationError, prepareLayout } from './layoutSchema';
import { EMPTY_CONTENT, type RecipeContent } from './recipe';

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const COVER = `families/${FAM}/cover_Qw8Er7Ty`;
const STEP_IMG = `families/${FAM}/step_Zx1Cv2Bn`;
const SCAN = `families/${FAM}/scan_Lk9Jh8Gf`;

const recipe: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה',
  story: 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים.',
  coverImageId: COVER,
  originalScanIds: [SCAN],
  ingredientGroups: [{ id: 'gAb3dEf9hJk1', title: 'לבצק', items: [{ id: 'iQ2wE4rT6yU8', qty: 1.5, unitId: null, name: 'קמח', note: '' }] }],
  steps: [
    { id: 'sLk8Jh6Gf4D2', text: 'מערבבים ולשים 10 דקות', timerSec: 600, imageId: STEP_IMG },
    { id: 'sMn5Bv4Cx3Z1', text: 'אופים 35 דקות ב־180°', timerSec: null, imageId: null },
  ],
};

const ids = (l: RecipeLayout, col?: 'main' | 'side') => (col ? columnBlocks(l.blocks, col) : readingOrder(l.blocks)).map((x) => x.id);

describe('templates and defaults', () => {
  it('every template places every singleton block type exactly once', () => {
    for (const id of TEMPLATE_IDS) {
      const types = TEMPLATES[id].blocks.map((x) => x.type).sort();
      expect(types, id).toEqual(BLOCK_TYPES.filter((t) => t !== 'text').sort());
    }
  });
  it('defaultLayout ranks blocks 0..n-1 in template order', () => {
    const l = defaultLayout('grandma');
    expect(l.blocks.map((x) => x.order)).toEqual(l.blocks.map((_, i) => i));
    expect(ids(l)[0]).toBe('story');
    expect(l.theme.frameId).toBe('stitched');
  });
});

describe('readLayout (lenient, never throws)', () => {
  it('no layout → null (the page uses the default template; no migration)', () => {
    expect(readLayout(undefined)).toBeNull();
    expect(readLayout(null)).toBeNull();
    expect(readLayout('magazine')).toBeNull();
  });
  it('an unknown template falls back to the default and keeps the blocks and their texts', () => {
    const l = readLayout({ templateId: 'retired-2025', blocks: [{ id: 'tips', type: 'tips', column: 'side', order: 0, hidden: false, body: 'לא לפתוח את התנור' }] });
    expect(l?.templateId).toBe('classic');
    expect(l?.blocks.find((x) => x.id === 'tips')?.body).toBe('לא לפתוח את התנור');
    // Missing blocks join (so nothing disappears), ranked after the stored ones.
    expect(l?.blocks).toHaveLength(9);
    expect(ids(l as RecipeLayout)[0]).toBe('tips');
  });
  it('drops duplicate ids, duplicate singleton types, unknown types and enums', () => {
    const l = readLayout({
      templateId: 'minimal',
      blocks: [
        { id: 'steps', type: 'steps', column: 'main', order: 1, hidden: false },
        { id: 'steps', type: 'story', column: 'main', order: 2, hidden: false },
        { id: 'x2', type: 'steps', column: 'side', order: 3, hidden: false },
        { id: 'x3', type: 'video', column: 'main', order: 4, hidden: false },
        { id: 't1', type: 'text', column: 'sideways', order: 5, hidden: 'yes', styleId: 'neon' },
      ],
      decor: [{ decorationId: 'clipart-cat', target: { kind: 'image', id: COVER }, anchor: 'top-start', size: 'm', rotate: 0 }],
      theme: { frameId: 'gold-leaf' },
    }) as RecipeLayout;
    expect(l.blocks.filter((x) => x.type === 'steps')).toHaveLength(1);
    const t1 = l.blocks.find((x) => x.id === 't1');
    expect(t1).toMatchObject({ column: 'main', hidden: false });
    expect(t1?.styleId).toBeUndefined();
    expect(l.decor).toEqual([]);
    expect(l.theme.frameId).toBe('line');
  });
  it('clamps rotation and focal points', () => {
    const l = readLayout({
      templateId: 'classic',
      images: [{ imageId: COVER, placement: 'hero', aspect: '16:9', focal: { x: 7, y: -1 } }],
      decor: [{ decorationId: 'lemon', target: { kind: 'heading', id: 'story' }, anchor: 'top-end', size: 'l', rotate: 90 }],
    }) as RecipeLayout;
    expect(l.images[0]?.focal).toEqual({ x: 1, y: 0 });
    expect(l.decor[0]?.rotate).toBe(15);
  });
});

describe('moving blocks between slots', () => {
  it('phone preview: moves in the one reading order', () => {
    const l = defaultLayout('classic');
    const moved = moveInReadingOrder(l.blocks, 'steps', 0);
    expect(readingOrder(moved).map((x) => x.id).slice(0, 3)).toEqual(['steps', 'hero', 'story']);
    expect(readingOrder(moved).map((x) => x.order)).toEqual(moved.map((_, i) => i));
  });
  it('two-column preview: into the other column at an index; the reading order follows', () => {
    const l = defaultLayout('classic');
    // side column is ingredients, tips, notes. Put steps between ingredients and tips.
    const moved = moveToColumn(l.blocks, 'steps', 'side', 1);
    expect(columnBlocks(moved, 'side').map((x) => x.id)).toEqual(['ingredients', 'steps', 'tips', 'notes']);
    expect(columnBlocks(moved, 'main').map((x) => x.id)).not.toContain('steps');
    const order = readingOrder(moved).map((x) => x.id);
    expect(order.indexOf('steps')).toBe(order.indexOf('ingredients') + 1);
  });
  it('moving to the top of a column puts it before that column’s first block', () => {
    const moved = moveToColumn(defaultLayout('classic').blocks, 'gallery', 'side', 0);
    const order = readingOrder(moved).map((x) => x.id);
    expect(order.indexOf('gallery')).toBe(order.indexOf('ingredients') - 1);
  });
  it('applyTemplate keeps titles, bodies, hidden flags and free-text blocks', () => {
    const l = defaultLayout('classic');
    const tips = l.blocks.find((x) => x.id === 'tips');
    if (tips) Object.assign(tips, { title: 'סודות', body: 'מלח בסוף', hidden: true });
    l.blocks.push({ ...newTextBlock(l.blocks.length), id: 't_Kq8Wm2Zx', title: 'הרכבה', body: 'שכבה ועוד שכבה' });
    const m = applyTemplate(l, 'magazine');
    expect(m.templateId).toBe('magazine');
    expect(m.theme).toEqual(TEMPLATES.magazine.theme);
    expect(m.blocks.find((x) => x.id === 'tips')).toMatchObject({ title: 'סודות', body: 'מלח בסוף', hidden: true, column: 'side' });
    expect(m.blocks.find((x) => x.id === 't_Kq8Wm2Zx')).toMatchObject({ title: 'הרכבה' });
    expect(readingOrder(m.blocks).map((x) => x.order)).toEqual(m.blocks.map((_, i) => i));
  });
});

describe('images', () => {
  it('defaults: cover is the hero, step photos sit in their step; scans stay in the scans block', () => {
    const p = placedImages(defaultLayout(), recipe);
    expect(p.map((i) => [i.imageId, i.placement])).toEqual([
      [COVER, 'hero'],
      [STEP_IMG, 'in-step'],
    ]);
  });
  it('layout entries override defaults; dangling ones are ignored; at most one hero', () => {
    const l: RecipeLayout = {
      ...defaultLayout(),
      images: [
        { imageId: STEP_IMG, placement: 'hero', aspect: '16:9', focal: { x: 0.2, y: 0.3 } },
        { imageId: SCAN, placement: 'gallery', aspect: '1:1', focal: { x: 0.5, y: 0.5 } },
        { imageId: `families/${FAM}/deleted_photo`, placement: 'gallery', aspect: '1:1', focal: { x: 0.5, y: 0.5 } },
      ],
    };
    const p = placedImages(l, recipe);
    expect(p.filter((i) => i.placement === 'hero').map((i) => i.imageId)).toEqual([COVER]);
    expect(p.find((i) => i.imageId === SCAN)?.placement).toBe('gallery');
    expect(p.some((i) => i.imageId.includes('deleted'))).toBe(false);
  });
  it('a deleted photo leaves no hole: its block is empty and hidden in the page', () => {
    const noCover = { ...recipe, coverImageId: null };
    const l = defaultLayout();
    const hero = l.blocks.find((x) => x.type === 'hero');
    expect(hero && isEmptyBlock(hero, noCover, placedImages(l, noCover))).toBe(true);
  });
  it('sanitizeLayout drops entries for removed steps and photos', () => {
    const l: RecipeLayout = {
      ...defaultLayout(),
      images: [{ imageId: STEP_IMG, placement: 'in-step', stepId: 'sLk8Jh6Gf4D2', aspect: '4:3', focal: { x: 0.5, y: 0.5 } }],
      decor: [{ decorationId: 'lemon', target: { kind: 'image', id: STEP_IMG }, anchor: 'top-end', size: 's', rotate: 0 }],
    };
    const after = sanitizeLayout(l, { ...recipe, steps: [] });
    expect(after.images).toEqual([]);
    expect(after.decor).toEqual([]);
  });
});

describe('decorations never cover the focal point', () => {
  it('a corner decoration covers a focal point in that corner only', () => {
    // top-start is the top-right corner on a Hebrew (RTL) page.
    expect(decorCoversFocal('top-start', 'm', '3:2', { x: 0.9, y: 0.1 })).toBe(true);
    expect(decorCoversFocal('top-start', 'm', '3:2', { x: 0.1, y: 0.1 })).toBe(false);
    expect(decorCoversFocal('center', 's', '1:1', { x: 0.5, y: 0.5 })).toBe(true);
    expect(decorCoversFocal('bottom-end', 'l', '16:9', { x: 0.5, y: 0.5 })).toBe(false);
  });
});

describe('prepareLayout (Zod, before saving)', () => {
  const ok = () => defaultLayout('festive');
  it('accepts every template’s default layout and a full custom one', () => {
    for (const t of TEMPLATE_IDS) expect(() => prepareLayout(defaultLayout(t), recipe)).not.toThrow();
    const l = ok();
    l.blocks.push({ ...newTextBlock(l.blocks.length), id: 't_Kq8Wm2Zx', title: 'הרכבה', body: 'שכבה ועוד שכבה, Layer 2 ו־3 כוסות' });
    l.images.push({ imageId: SCAN, placement: 'after-block', blockId: 't_Kq8Wm2Zx', aspect: 'auto', focal: { x: 0.5, y: 0.5 } });
    l.decor.push({ decorationId: 'pomegranate', target: { kind: 'heading', id: 't_Kq8Wm2Zx' }, anchor: 'top-start', size: 's', rotate: -8 });
    l.decor.push({ decorationId: 'ph-sparkle', target: { kind: 'image', id: COVER }, anchor: 'top-end', size: 'm', rotate: 12 });
    expect(prepareLayout(l, recipe).decor).toHaveLength(2);
  });
  const rejects = (l: RecipeLayout, path: string) => {
    try {
      prepareLayout(l, recipe);
    } catch (e) {
      expect(e).toBeInstanceOf(LayoutValidationError);
      expect((e as LayoutValidationError).issues.map((i) => i.path.join('.')).join(' | ')).toContain(path);
      return;
    }
    throw new Error(`accepted, expected an issue at ${path}`);
  };
  it('rejects a duplicate block id and a duplicate singleton type', () => {
    const l = ok();
    l.blocks.push({ ...(l.blocks[0] as RecipeLayout['blocks'][number]), order: 99 });
    rejects(l, 'blocks');
    const m = ok();
    m.blocks.push({ id: 'steps2', type: 'steps', column: 'main', order: 99, hidden: false });
    rejects(m, 'blocks');
  });
  it('rejects a missing singleton block', () => {
    const l = ok();
    l.blocks = l.blocks.filter((x) => x.type !== 'ingredients');
    rejects(l, 'blocks');
  });
  it('rejects ids that do not exist: image, step, block, decor target', () => {
    const a = ok();
    a.images.push({ imageId: `families/${FAM}/not_in_recipe`, placement: 'gallery', aspect: '1:1', focal: { x: 0.5, y: 0.5 } });
    rejects(a, 'images.0.imageId');
    const s = ok();
    s.images.push({ imageId: STEP_IMG, placement: 'in-step', stepId: 'sNoSuchStep1', aspect: '4:3', focal: { x: 0.5, y: 0.5 } });
    rejects(s, 'images.0.stepId');
    const bl = ok();
    bl.images.push({ imageId: SCAN, placement: 'after-block', blockId: 'nope', aspect: '4:3', focal: { x: 0.5, y: 0.5 } });
    rejects(bl, 'images.0.blockId');
    const d = ok();
    d.decor.push({ decorationId: 'lemon', target: { kind: 'heading', id: 'nope' }, anchor: 'top-end', size: 's', rotate: 0 });
    rejects(d, 'decor.0.target');
  });
  it('rejects enums outside the fixed sets (no free colours, fonts or decorations)', () => {
    rejects({ ...ok(), theme: { ...ok().theme, accentPaletteId: '#ff00ff' as never } }, 'theme.accentPaletteId');
    rejects({ ...ok(), templateId: 'retired-2025' as never }, 'templateId');
    const d = ok();
    d.decor.push({ decorationId: 'openmoji-1F35E' as never, target: { kind: 'image', id: COVER }, anchor: 'top-end', size: 's', rotate: 0 });
    rejects(d, 'decor.0.decorationId');
    const k = ok();
    k.decor.push({ decorationId: 'lemon', target: { kind: 'block' as never, id: 'story' }, anchor: 'top-end', size: 's', rotate: 0 });
    rejects(k, 'decor.0.target.kind');
  });
  it('rejects a decoration over the photo’s focal point, or over the overlaid title', () => {
    const l = ok();
    l.images.push({ imageId: COVER, placement: 'hero', aspect: '3:2', focal: { x: 0.9, y: 0.1 } });
    l.decor.push({ decorationId: 'lemon', target: { kind: 'image', id: COVER }, anchor: 'top-start', size: 'm', rotate: 0 });
    rejects(l, 'decor.0.anchor');
    const m = defaultLayout('magazine');
    m.decor.push({ decorationId: 'lemon', target: { kind: 'image', id: COVER }, anchor: 'bottom-start', size: 's', rotate: 0 });
    rejects(m, 'decor.0.anchor');
  });
  it('limits: rotation, titles, bodies, counts', () => {
    const r = ok();
    r.decor.push({ decorationId: 'lemon', target: { kind: 'heading', id: 'story' }, anchor: 'top-end', size: 's', rotate: 16 });
    rejects(r, 'decor.0.rotate');
    const t = ok();
    (t.blocks[0] as RecipeLayout['blocks'][number]).title = 'א'.repeat(61);
    rejects(t, 'blocks.0.title');
    const bd = ok();
    bd.blocks.push({ ...newTextBlock(20), body: 'ב'.repeat(3001) });
    rejects(bd, 'blocks.9.body');
    const many = ok();
    for (let i = 0; i < 7; i++) many.blocks.push(newTextBlock(20 + i));
    rejects(many, 'blocks');
    const dec = ok();
    for (let i = 0; i < 13; i++) dec.decor.push({ decorationId: DECOR_IDS[i % DECOR_IDS.length] ?? 'lemon', target: { kind: 'heading', id: 'story' }, anchor: 'top-end', size: 's', rotate: 0 });
    rejects(dec, 'decor');
  });
  it('a body on a block type that has no text is rejected; text is trimmed', () => {
    const l = ok();
    (l.blocks.find((x) => x.type === 'steps') as RecipeLayout['blocks'][number]).body = 'סתם';
    rejects(l, 'body');
    const t = ok();
    (t.blocks.find((x) => x.type === 'tips') as RecipeLayout['blocks'][number]).body = '  מלח בסוף  ';
    expect(prepareLayout(t, recipe).blocks.find((x) => x.type === 'tips')?.body).toBe('מלח בסוף');
  });
  it('re-ranks orders 0..n-1 on the way out', () => {
    const l = ok();
    l.blocks.forEach((x, i) => (x.order = i * 10 + 5));
    expect(prepareLayout(l, recipe).blocks.map((x) => x.order).sort((a, z) => a - z)).toEqual(l.blocks.map((_, i) => i));
  });
});
