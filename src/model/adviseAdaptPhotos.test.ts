import { describe, expect, it } from 'vitest';
import { ADAPT_PHOTOS, AdviseRequestSchema, type AdaptRecipe } from './adviseSchema';

// Batch 2 item 2: the recipe editor's AI assistant can take up to three photos of the recipe (a
// cookbook page, a handwritten card, a screenshot) to fill in what the form is missing. Only the
// adapt mode takes them; the other modes are unchanged.

const FAM = 'fM3nQ8zLp2Rt7Wv1Xk4J';
const WEBP = 'UklGRlYAAABXRUJQVlA4IEoAAADQAQCdASoBAAEAAkA4JaQAA3AA/vuUAAA=';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const RECIPE: AdaptRecipe = {
  id: 'rBabka7Kq2LmZ0aTq9Xc',
  title: 'בבקה שוקולד של סבתא רחל',
  servings: 10,
  kashrut: 'dairy',
  groups: [{ title: 'בצק', items: [{ qty: 500, unitId: 'uGrm7Kq2LmZ0aTq9Xc', unit: 'גרם', name: 'קמח', note: '' }] }],
  steps: [],
  tags: [],
};
const OPTIONS = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [{ id: 'uGrm7Kq2LmZ0aTq9Xc', label: 'גרם' }] };
const adapt = (over: Record<string, unknown> = {}) => ({ familyId: FAM, mode: 'adapt', adaptation: 'custom', question: 'השלם את ההוראות מהצילום', recipe: RECIPE, options: OPTIONS, ...over });
const photo = (data = WEBP, mimeType = 'image/webp') => ({ mimeType, data });

describe('adapt with photos of the recipe', () => {
  it('accepts one to three photos (webp from the picker, png from a paste)', () => {
    for (const images of [[photo()], [photo(), photo(PNG, 'image/png')], [photo(), photo(), photo()]]) {
      const r = AdviseRequestSchema.safeParse(adapt({ images }));
      expect(r.success).toBe(true);
      if (r.success && r.data.mode === 'adapt') expect(r.data.images).toHaveLength(images.length);
    }
  });

  it('still works with no photos at all (text only, as before)', () => {
    const r = AdviseRequestSchema.safeParse(adapt());
    expect(r.success).toBe(true);
    if (r.success && r.data.mode === 'adapt') expect(r.data.images).toBeUndefined();
  });

  it('refuses a fourth photo and an empty list', () => {
    expect(ADAPT_PHOTOS.max).toBe(3);
    expect(AdviseRequestSchema.safeParse(adapt({ images: [photo(), photo(), photo(), photo()] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(adapt({ images: [] })).success).toBe(false);
  });

  it('refuses a type Gemini is not sent (gif, heic, svg) and data that is not base64', () => {
    for (const mimeType of ['image/gif', 'image/heic', 'image/svg+xml', 'application/pdf']) {
      expect(AdviseRequestSchema.safeParse(adapt({ images: [photo(WEBP, mimeType)] })).success).toBe(false);
    }
    expect(AdviseRequestSchema.safeParse(adapt({ images: [photo('<svg onload=alert(1)>')] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(adapt({ images: [{ ...photo(), caption: 'סבתא רחל במטבח' }] })).success).toBe(false);
  });

  it('refuses photos that together would not fit the Worker body limit', () => {
    const big = 'A'.repeat(Math.ceil(ADAPT_PHOTOS.totalChars / 2) + 4);
    expect(AdviseRequestSchema.safeParse(adapt({ images: [photo(big), photo(big)] })).success).toBe(false);
    expect(ADAPT_PHOTOS.totalChars).toBeLessThan(6 * 1024 * 1024 - 200_000);
  });

  it('the other modes still take no photo list', () => {
    const ask = { familyId: FAM, mode: 'ask', question: 'מה זה שמרים יבשים?', recipe: RECIPE, images: [photo()] };
    expect(AdviseRequestSchema.safeParse(ask).success).toBe(false);
    const search = { familyId: FAM, mode: 'search', question: 'משהו מתוק לשבת', recipes: [], images: [photo()] };
    expect(AdviseRequestSchema.safeParse(search).success).toBe(false);
  });
});
