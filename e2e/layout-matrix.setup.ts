import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test as setup } from '@playwright/test';
import { TEMPLATE_IDS, defaultLayout, readingOrder, type LayoutBlock, type RecipeLayout, type TemplateId } from '../src/model/layout';
import { adminCopy } from './support/emulator';

// Phase 4b matrix data: the extreme recipe from recipes-matrix.setup.ts (200-char mixed-bidi
// title, 100 ingredients, 60 steps), copied once per template with every block filled, a
// free-text block, 10 photos of extreme shapes and decorations; plus seeded random block orders.
const DIR = path.resolve('test-results/.matrix');
export const LAYOUT_IDS = path.join(DIR, 'layout-ids.json');

const LONG_WORD = 'Supercalifragilisticexpialidocious_ובעברית_גם_מילה_ארוכה_מאוד';
const BODY = `${'טיפ חשוב עם English ומספרים 1½ כוסות ב־180°. '.repeat(12)}${LONG_WORD}`;

/** Deterministic PRNG (mulberry32), so a failing order can be reproduced from its seed. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fullLayout(t: TemplateId, familyId: string, photos: string[]): RecipeLayout {
  const l = defaultLayout(t);
  const filled: LayoutBlock[] = l.blocks.map((b) => {
    if (b.type === 'tips') return { ...b, body: BODY, title: `טיפים של סבתא ל-${LONG_WORD}`.slice(0, 60) };
    if (b.type === 'serving' || b.type === 'notes') return { ...b, body: BODY };
    if (b.type === 'ingredients') return { ...b, title: 'מה צריך (Ingredients) לעוגה הגדולה' };
    return b;
  });
  const text: LayoutBlock = { id: 't_FreeText01', type: 'text', column: 'main', order: filled.length, hidden: false, title: 'הרכבה', body: BODY };
  const [, s1, s2, s3, s4, s5, s6] = photos;
  return {
    ...l,
    blocks: [...filled, text],
    images: [
      { imageId: s1 ?? '', placement: 'gallery', aspect: '1:1', focal: { x: 0.5, y: 0.3 } },
      { imageId: s2 ?? '', placement: 'gallery', aspect: '16:9', focal: { x: 0.8, y: 0.5 } },
      { imageId: s3 ?? '', placement: 'after-block', blockId: 't_FreeText01', aspect: 'auto', focal: { x: 0.5, y: 0.5 } },
      { imageId: s4 ?? '', placement: 'side', aspect: '4:3', focal: { x: 0.5, y: 0.5 } },
      { imageId: s5 ?? '', placement: 'after-block', blockId: 'story', aspect: '3:2', focal: { x: 0.1, y: 0.9 } },
      { imageId: s6 ?? '', placement: 'gallery', aspect: '4:3', focal: { x: 0.5, y: 0.5 } },
    ],
    decor: [
      { decorationId: 'pomegranate', target: { kind: 'image', id: `families/${familyId}/e2e_wide_cover` }, anchor: 'top-start', size: 'm', rotate: 8 },
      { decorationId: 'ph-sparkle', target: { kind: 'heading', id: 'ingredients' }, anchor: 'top-end', size: 's', rotate: -12 },
      { decorationId: 'herb-sprig', target: { kind: 'heading', id: 'steps' }, anchor: 'center', size: 'l', rotate: 0 },
      { decorationId: 'lucide-cookie', target: { kind: 'image', id: s1 ?? '' }, anchor: 'bottom-end', size: 's', rotate: 15 },
    ],
  };
}

setup('copy the extreme recipe once per template and in seeded random orders', async () => {
  const { familyId, live } = JSON.parse(readFileSync(path.join(DIR, 'ids.json'), 'utf8')) as { familyId: string; live: string };
  const img = (name: string) => `families/${familyId}/${name}`;
  // 10 photos: a wide cover and 9 originals of extreme shapes (the fake Cloudinary serves a tall
  // or a wide JPEG by name).
  const scans = Array.from({ length: 9 }, (_, i) => img(`e2e_${i % 2 ? 'wide' : 'tall'}_scan_${i + 1}`));
  const photos = [img('e2e_wide_cover'), ...scans];
  const ids: Record<string, string> = {};
  for (const t of TEMPLATE_IDS) {
    const id = `xLay${t.padEnd(12, '0')}`;
    await adminCopy(`families/${familyId}/recipes/${live}`, `families/${familyId}/recipes/${id}`, {
      coverImageId: photos[0],
      originalScanIds: scans,
      // Category ids in the source are picked from generated option ids, so they differ per run;
      // none here keeps the screenshots stable (chips are covered by the recipes matrix).
      dietIds: [], occasionIds: [], courseIds: [],
      layout: fullLayout(t, familyId, photos),
    });
    ids[t] = id;
  }
  for (const seed of [1, 2, 3]) {
    const r = rng(seed);
    const t = TEMPLATE_IDS[Math.floor(r() * TEMPLATE_IDS.length)] ?? 'classic';
    const base = fullLayout(t, familyId, photos);
    const shuffled = readingOrder(base.blocks)
      .map((b) => ({ b, k: r() }))
      .sort((p, q) => p.k - q.k)
      .map(({ b }, i) => ({ ...b, order: i, column: r() < 0.5 ? ('main' as const) : ('side' as const), hidden: r() < 0.15 }));
    const id = `xLaySeed${String(seed).padStart(8, '0')}`;
    await adminCopy(`families/${familyId}/recipes/${live}`, `families/${familyId}/recipes/${id}`, {
      coverImageId: photos[0],
      originalScanIds: scans,
      // Category ids in the source are picked from generated option ids, so they differ per run;
      // none here keeps the screenshots stable (chips are covered by the recipes matrix).
      dietIds: [], occasionIds: [], courseIds: [],
      layout: { ...base, blocks: shuffled },
    });
    ids[`seed-${seed}-${t}`] = id;
  }
  writeFileSync(LAYOUT_IDS, JSON.stringify(ids));
});
