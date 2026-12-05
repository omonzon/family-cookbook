import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

// UX D4: typing in the search box must not re-render every recipe tile on every keystroke, and
// the search index is not rebuilt when a listener callback hands over the same recipes again.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../pwa/online', () => ({ useOnline: () => true }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: async () => 'x' }));
// Every render of a tile renders its RecipeMeta once: counting those counts the tile's renders.
const tileRenders = new Map<string, number>();
vi.mock('../components/RecipeMeta', () => ({
  RecipeMeta: ({ recipe }: { recipe: { id: string } }) => {
    tileRenders.set(recipe.id, (tileRenders.get(recipe.id) ?? 0) + 1);
    return null;
  },
}));
const builds = vi.fn();
vi.mock('../search/index', async (orig) => {
  const real = await orig<typeof import('../search/index')>();
  return {
    ...real,
    buildIndex: (...a: Parameters<typeof real.buildIndex>) => {
      builds();
      return real.buildIndex(...a);
    },
  };
});
const { FamilyHomePage } = await import('./FamilyHomePage');

const FAMILY = { id: 'fA7kQ2mZ9xLp3Rt8Wv1N', name: 'משפחת לוי', ownerUid: 'uOwner0000000000000', kitniyotOnPassover: false } as never;
const LISTS = { unit: [], course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], aisle: [], meal: [] } as unknown as OptionLists;
const COUNT = 500;
/** 500 generated recipes, all "עוגת …" with a unique id and title (so a query finds them all). */
const generate = (): Recipe[] =>
  Array.from({ length: COUNT }, (_, n) =>
    parseRecipe(`rGen${String(n).padStart(4, '0')}${'k'.repeat(12)}`, {
      ...EMPTY_CONTENT,
      title: `עוגת תפוחים ${String(n).padStart(3, '0')} של סבתא`,
      version: 2,
      updatedAt: { toDate: () => new Date(Date.UTC(2026, 10, 1, 8, 0, n % 59)) },
    }),
  );

let root: Root | null = null;
let host: HTMLElement;
beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  tileRenders.clear();
  builds.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function mount(recipes: Recipe[]) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const view = (list: Recipe[]) => <FamilyHomePage family={FAMILY} role="owner" recipes={{ status: 'ready', data: list }} options={{ status: 'ready', data: LISTS }} />;
  act(() => root?.render(view(recipes)));
  return (list: Recipe[]) => act(() => root?.render(view(list)));
}
const searchBox = () => host.querySelector<HTMLInputElement>('input[type="search"]');
function type(value: string) {
  const input = searchBox();
  if (!input) throw new Error('no search box');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const tiles = () => host.querySelectorAll('[data-testid="recipe-card"]').length;

describe('typing in the search box (UX D4)', () => {
  it('with 500 recipes, five edits of the query render each unchanged tile at most once after its first render', () => {
    mount(generate());
    expect(tiles()).toBe(COUNT);
    expect([...tileRenders.values()].every((n) => n === 1)).toBe(true);
    for (const q of ['עו', 'עוג', 'עוגת', 'עוגת ', 'עוגת  ']) type(q);
    expect(tiles()).toBe(COUNT);
    expect(searchBox()?.value).toBe('עוגת  ');
    // One render for the highlight terms appearing, then none: the same terms are the same props.
    const worst = Math.max(...tileRenders.values());
    expect(worst).toBeLessThanOrEqual(2);
    expect(tileRenders.size).toBe(COUNT);
  });

  it('still highlights and filters as before', () => {
    mount(generate());
    type('סבתא');
    expect(tiles()).toBe(COUNT);
    expect(host.querySelectorAll('mark').length).toBeGreaterThanOrEqual(COUNT);
    type('תפוחים 042');
    expect(tiles()).toBe(1);
    expect(host.querySelector('[data-testid="recipe-card"]')?.textContent).toContain('042');
    type('');
    expect(tiles()).toBe(COUNT);
  });
});

describe('the search index (UX D4)', () => {
  it('is built once across three listener callbacks with the same recipes (new objects each time)', () => {
    const rerender = mount(generate());
    rerender(generate());
    rerender(generate());
    expect(builds).toHaveBeenCalledTimes(1);
  });

  it('is rebuilt when a recipe is saved again', () => {
    const rerender = mount(generate());
    const next = generate();
    next[7] = parseRecipe(next[7]?.id ?? '', { ...EMPTY_CONTENT, title: 'מרק עדשים חדש', version: 3, updatedAt: { toDate: () => new Date(Date.UTC(2026, 10, 2)) } });
    rerender(next);
    expect(builds).toHaveBeenCalledTimes(2);
  });
});
