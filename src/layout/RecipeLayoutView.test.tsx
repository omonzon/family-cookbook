import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultLayout, moveInReadingOrder, type RecipeLayout } from '../model/layout';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The renderer is pure UI; keep Firebase out of the test (option-list hooks import it).
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: { workerUrl: 'http://127.0.0.1:8797', cloudName: 'demo-cookbook' }, idToken: async () => 'x' }));
const { RecipeLayoutView } = await import('./RecipeLayoutView');

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const COVER = `families/${FAM}/cover_Qw8Er7Ty`;
const OPTIONS = { unit: [], course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [] } as unknown as OptionLists;

function recipe(over: Record<string, unknown> = {}): Recipe {
  return parseRecipe('rC8mWq2Lp5Zx1Vb7Nk3T', {
    ...EMPTY_CONTENT,
    title: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה',
    story: 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים.',
    coverImageId: COVER,
    ingredientGroups: [{ id: 'gAb3dEf9hJk1', title: 'לבצק', items: [{ id: 'iQ2wE4rT6yU8', qty: 1.5, unitId: null, name: 'קמח', note: '' }] }],
    steps: [{ id: 'sLk8Jh6Gf4D2', text: 'מערבבים ולשים 10 דקות', timerSec: 600, imageId: null }],
    version: 3,
    ...over,
  });
}

beforeAll(() => {
  // jsdom has no ResizeObserver; width 0 → one column, which is what these tests check.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function render(r: Recipe, layout: RecipeLayout, preview: { showEmpty: boolean } | null = null) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<RecipeLayoutView recipe={r} options={OPTIONS} layout={layout} preview={preview} />));
  return host;
}
const blockOrder = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-block]')).map((b) => b.getAttribute('data-block'));

describe('RecipeLayoutView', () => {
  it('narrow: blocks in reading order; empty blocks are not shown', () => {
    const el = render(recipe(), defaultLayout('classic'));
    expect(el.querySelector('[data-columns]')?.getAttribute('data-columns')).toBe('1');
    expect(blockOrder(el)).toEqual(['hero', 'story', 'ingredients', 'steps']);
    expect(el.querySelector('h1')?.textContent).toContain('סָבְתָא');
    expect(el.querySelector('[data-recipe-page]')?.getAttribute('data-palette')).toBe('terracotta');
  });
  it('follows a moved block (the order the phone shows)', () => {
    const l = defaultLayout('classic');
    const el = render(recipe(), { ...l, blocks: moveInReadingOrder(l.blocks, 'steps', 0) });
    expect(blockOrder(el)).toEqual(['steps', 'hero', 'story', 'ingredients']);
  });
  it('hidden blocks are not rendered; the editor preview shows empty ones as slots', () => {
    const l = defaultLayout('classic');
    l.blocks = l.blocks.map((b) => (b.type === 'story' ? { ...b, hidden: true } : b));
    expect(blockOrder(render(recipe(), l))).not.toContain('story');
    act(() => root?.unmount());
    const el = render(recipe(), l, { showEmpty: true });
    expect(el.querySelectorAll('[data-empty-slot]').length).toBeGreaterThan(0);
    expect(el.querySelector('[data-block="tips"][data-empty-slot]')).not.toBeNull();
  });
  it('block titles, text blocks and heading decorations', () => {
    const l = defaultLayout('classic');
    l.blocks = l.blocks.map((b) => (b.type === 'tips' ? { ...b, title: 'הסוד של סבתא', body: 'לא לפתוח את התנור' } : b.type === 'ingredients' ? { ...b, title: 'מה צריך' } : b));
    l.decor = [{ decorationId: 'lemon', target: { kind: 'heading', id: 'tips' }, anchor: 'top-end', size: 's', rotate: -8 }];
    const el = render(recipe(), l);
    const headings = Array.from(el.querySelectorAll('h2')).map((h) => h.textContent);
    expect(headings).toContain('מה צריך');
    expect(headings).toContain('הסוד של סבתא');
    expect(el.textContent).toContain('לא לפתוח את התנור');
    const decor = el.querySelector('[data-block="tips"] [data-decor]');
    expect(decor?.getAttribute('aria-hidden')).toBe('true');
    expect((decor as HTMLElement).style.rotate).toBe('-8deg');
  });
  it('photos are cropped by CSS around the focal point, at the layout’s aspect', () => {
    const l = { ...defaultLayout('classic'), images: [{ imageId: COVER, placement: 'hero' as const, aspect: '16:9' as const, focal: { x: 0.25, y: 0.8 } }] };
    const img = render(recipe(), l).querySelector('[data-block="hero"] img') as HTMLImageElement;
    expect(img.getAttribute('data-aspect')).toBe('16:9');
    expect(img.style.objectPosition).toBe('25% 80%');
    expect(img.src).toContain('c_limit');
  });
  it('magazine: the title sits on the hero photo, always on a scrim; without a photo it does not', () => {
    const el = render(recipe(), defaultLayout('magazine'));
    const scrim = el.querySelector('[data-over-image] [data-scrim]');
    expect(scrim?.querySelector('h1')).not.toBeNull();
    expect(scrim?.className).toContain('bg-scrim');
    expect(blockOrder(el)).not.toContain('hero');
    act(() => root?.unmount());
    const plain = render(recipe({ coverImageId: null }), defaultLayout('magazine'));
    expect(plain.querySelector('[data-over-image]')).toBeNull();
    expect(plain.querySelector('h1')).not.toBeNull();
  });
  it('a deleted photo leaves no hole', () => {
    const l = { ...defaultLayout('classic'), images: [{ imageId: `families/${FAM}/gone`, placement: 'gallery' as const, aspect: '1:1' as const, focal: { x: 0.5, y: 0.5 } }] };
    const el = render(recipe({ coverImageId: null }), l);
    expect(el.querySelectorAll('img')).toHaveLength(0);
    expect(blockOrder(el)).toEqual(['story', 'ingredients', 'steps']);
  });
});
