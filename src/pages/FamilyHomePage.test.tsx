import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../pwa/online', () => ({ useOnline: () => true }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: async () => 'x' }));
const { FamilyHomePage } = await import('./FamilyHomePage');

const FAMILY = { id: 'fA7kQ2mZ9xLp3Rt8Wv1N', name: 'משפחת לוי', ownerUid: 'uOwner0000000000000', kitniyotOnPassover: false } as never;
const LISTS = { unit: [], course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], aisle: [], meal: [] } as unknown as OptionLists;
const recipe = (id: string, title: string): Recipe => parseRecipe(id, { ...EMPTY_CONTENT, title, version: 1 });
const chamin = recipe('rChamin000000000001x', 'חמין של שבת');
const kugel = recipe('rKugel000000000002x', 'קוגל תפוחי אדמה');

let root: Root | null = null;
let host: HTMLElement;
beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function mount(favorites: readonly string[] | null) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const view = (f: readonly string[] | null) => (
    <FamilyHomePage family={FAMILY} role="owner" recipes={{ status: 'ready', data: [chamin, kugel] }} options={{ status: 'ready', data: LISTS }} favorites={f} />
  );
  act(() => root?.render(view(favorites)));
  return (f: readonly string[] | null) => act(() => root?.render(view(f)));
}
const chip = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'מועדפים');
const cards = () => host.querySelectorAll('[data-testid="recipe-card"]').length;

describe('the favourites chip (UX B3)', () => {
  it('shows only my favourites when on, and everything when off', () => {
    mount([chamin.id]);
    expect(cards()).toBe(2);
    act(() => chip()?.click());
    expect(chip()?.getAttribute('aria-pressed')).toBe('true');
    expect(cards()).toBe(1);
    act(() => chip()?.click());
    expect(cards()).toBe(2);
  });
  it('is left out while the favourites cannot be loaded and the chip is off', () => {
    mount(null);
    expect(chip()).toBeUndefined();
  });
  it('can always be turned off: when the favourites vanish while it is on, the chip stays', () => {
    const rerender = mount([chamin.id]);
    act(() => chip()?.click());
    expect(cards()).toBe(1);
    rerender(null);
    expect(chip()?.getAttribute('aria-pressed')).toBe('true');
    act(() => chip()?.click());
    expect(chip()).toBeUndefined(); // off and the favourites are still unavailable: nothing to show
    expect(cards()).toBe(2);
  });
});
