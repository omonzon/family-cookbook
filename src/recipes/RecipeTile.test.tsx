import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: { workerUrl: 'http://127.0.0.1:8797', cloudName: 'demo-cookbook' }, idToken: async () => 'x' }));
const { RecipeTile } = await import('./RecipeTile');
const { CloudImage } = await import('../images/CloudImage');

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const COVER = `families/${FAM}/cover_Qw8Er7Ty`;
const OPTIONS = { unit: [], course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [] } as unknown as OptionLists;

function recipe(over: Record<string, unknown> = {}): Recipe {
  return parseRecipe('rC8mWq2Lp5Zx1Vb7Nk3T', { ...EMPTY_CONTENT, title: 'עוגת גבינה של סבתא רחל', coverImageId: COVER, version: 1, ...over });
}

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}
const widthsOf = (img: Element | null) => [...(img?.getAttribute('srcset') ?? '').matchAll(/ (\d+)w(?:,|$)/g)].map((m) => Number(m[1]));

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});

describe('RecipeTile photo (UX A6)', () => {
  it('asks Cloudinary for list sizes only (320, 480, 640) with the list `sizes`', () => {
    const img = render(<RecipeTile recipe={recipe()} options={OPTIONS} />).querySelector('img');
    expect(widthsOf(img)).toEqual([320, 480, 640]);
    // B2: below sm the photo is a 96 px thumbnail beside the text, so the phone's size hint is 96px, not the screen width.
    expect(img?.getAttribute('sizes')).toBe('(min-width: 64rem) 22rem, (min-width: 40rem) 45vw, 96px');
    // The fallback src is a list width too, not the 960 of a full-page image.
    expect(img?.getAttribute('src')).toMatch(/w_640,/);
  });
  it('a recipe without a photo renders no image', () => {
    expect(render(<RecipeTile recipe={recipe({ coverImageId: null })} options={OPTIONS} />).querySelector('img')).toBeNull();
  });
  it('full-page CloudImage keeps the default ladder up to 1600', () => {
    const img = render(<CloudImage publicId={COVER} alt="x" aspect={[4, 3]} sizes="100vw" />).querySelector('img');
    expect(widthsOf(img)).toEqual([320, 480, 640, 960, 1280, 1600]);
    expect(img?.getAttribute('src')).toMatch(/w_960,/);
  });
});

describe('RecipeTile layout (UX B2)', () => {
  it('is one link: the title link stretches over the whole tile', () => {
    const tile = render(<RecipeTile recipe={recipe({ title: 'קוגל תפוחי אדמה', coverImageId: null })} options={OPTIONS} />);
    const links = tile.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T');
    expect(links[0]?.className).toContain('after:absolute');
    expect(links[0]?.className).toContain('after:inset-0');
    // The tile is the positioning context of the stretched link.
    expect(tile.querySelector('article')?.className).toContain('relative');
    // Still one link when the title is highlighted by a search.
    const found = render(<RecipeTile recipe={recipe({ title: 'קוגל תפוחי אדמה', coverImageId: null })} options={OPTIONS} terms={['קוגל']} />);
    expect(found.querySelectorAll('a')).toHaveLength(1);
  });
  it('a recipe without a photo has a placeholder only from sm up (no block on a phone)', () => {
    const tile = render(<RecipeTile recipe={recipe({ coverImageId: null })} options={OPTIONS} />);
    const placeholder = tile.querySelector('svg')?.parentElement;
    expect(placeholder?.className).toMatch(/(^| )hidden( |$)/);
    expect(placeholder?.className).toContain('sm:grid');
    expect(placeholder?.getAttribute('aria-hidden')).toBe('true');
  });
  it('a recipe with a photo is a row on a phone: a 96 px square thumbnail, the text beside it', () => {
    const tile = render(<RecipeTile recipe={recipe()} options={OPTIONS} />);
    expect(tile.querySelector('article')?.className).toContain('max-sm:flex-row');
    expect(tile.querySelector('svg.lucide-cooking-pot')).toBeNull();
    const img = tile.querySelector('img');
    expect(img?.className).toContain('max-sm:size-[96px]');
    expect(img?.className).toContain('max-sm:aspect-square');
  });
  it('a long mixed Hebrew and English title is clamped to two lines on a phone and keeps its full text in the title attribute', () => {
    const long = 'מתכון עם שם ארוך במיוחד של סבתא רחל לפסטה Arrabbiata ברוטב עגבניות ובזיליקום טרי מהגינה של דודה שרה ואחרי זה עוד קצת';
    const h3 = render(<RecipeTile recipe={recipe({ title: long, coverImageId: null })} options={OPTIONS} />).querySelector('h3');
    expect(h3?.className).toContain('max-sm:line-clamp-2');
    expect(h3?.getAttribute('title')).toBe(long);
  });
  it('an untitled recipe still has a link name', () => {
    expect(render(<RecipeTile recipe={recipe({ title: '', coverImageId: null })} options={OPTIONS} />).querySelector('a')?.textContent).toBe('ללא שם');
  });
});
