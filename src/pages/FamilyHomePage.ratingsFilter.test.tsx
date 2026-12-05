import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { profileBasis } from '../model/profile';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../pwa/online', () => ({ useOnline: () => true }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: async () => 'x' }));
const { FamilyHomePage } = await import('./FamilyHomePage');

// The home page's filter panel, ratings part: difficulty, total time, kids, spice and "without an allergen".

const FAMILY = { id: 'fA7kQ2mZ9xLp3Rt8Wv1N', name: 'משפחת לוי', ownerUid: 'uOwner0000000000000', kitniyotOnPassover: false } as never;
const LISTS = { unit: [], course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], aisle: [], meal: [] } as unknown as OptionLists;
const rating = (over: Record<string, unknown>) => ({
  difficulty: null,
  kidsCanHelp: null,
  waitMin: null,
  spice: null,
  freezable: null,
  allergens: [],
  equipment: [],
  clarity: null,
  manual: [],
  basis: 'k3x9q2m7a1',
  ...over,
});
const make = (id: string, title: string, content: Record<string, unknown>): Recipe => parseRecipe(id, { ...EMPTY_CONTENT, title, version: 1, ...content });
/** Ratings the AI made for exactly this recipe (the basis is the recipe's own), so they are not "out of date". */
const rated = (id: string, title: string, content: Record<string, unknown>, over: Record<string, unknown>): Recipe => {
  const bare = make(id, title, content);
  return make(id, title, { ...content, profile: rating({ ...over, basis: profileBasis(bare) }) });
};
const cake = rated('rCake0000000000001x', 'עוגת שוקולד', { prepMin: 10, cookMin: 20 }, { difficulty: 1, kidsCanHelp: true, spice: 0, allergens: ['gluten', 'eggs'] });
const chamin = rated('rChamin000000000002x', 'חמין של שבת', { prepMin: 30, cookMin: 600 }, { difficulty: 2, kidsCanHelp: false, spice: 1, allergens: [] });
const old = make('rOld00000000000003x', 'מתכון ישן בלי מדדים', { prepMin: 10, cookMin: 10 });
const BOOK = [cake, chamin, old];

let root: Root | null = null;
let host: HTMLElement;
beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<FamilyHomePage family={FAMILY} role="owner" recipes={{ status: 'ready', data: BOOK }} options={{ status: 'ready', data: LISTS }} favorites={null} />));
  act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click());
}
const titlesShown = () => [...host.querySelectorAll('[data-testid="recipe-card"]')].map((c) => c.textContent ?? '');
const chip = (group: string, text: string) => [...host.querySelectorAll(`[data-testid="${group}"] button`)].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const filterButton = () => host.querySelector('button[aria-expanded]')?.textContent ?? '';

describe('the ratings filters on the home page', () => {
  it('offers difficulty, total time, kids, spice and without-allergen groups in Hebrew', () => {
    mount();
    expect(['filter-difficulty', 'filter-time', 'filter-kids', 'filter-spice', 'filter-allergens'].every((id) => host.querySelector(`[data-testid="${id}"]`))).toBe(true);
    expect(chip('filter-difficulty', 'קל')).toBeDefined();
    expect(chip('filter-difficulty', 'מאתגר')).toBeDefined();
    expect(chip('filter-time', 'עד 30 דק׳')).toBeDefined();
    expect(chip('filter-time', 'עד שעה')).toBeDefined();
    expect(chip('filter-time', 'יותר משעה')).toBeDefined();
    expect(chip('filter-kids', 'ילדים יכולים לעזור')).toBeDefined();
    expect(chip('filter-allergens', 'גלוטן')).toBeDefined();
  });

  it('difficulty narrows the list and the badge counts it; unrated recipes drop out with a note', () => {
    mount();
    expect(titlesShown()).toHaveLength(3);
    act(() => chip('filter-difficulty', 'קל').click());
    expect(titlesShown().join('|')).toContain('עוגת שוקולד');
    expect(titlesShown()).toHaveLength(1);
    expect(filterButton()).toContain('(1)');
    expect(host.querySelector('[data-testid="filter-ratings-note"]')?.textContent).toContain('אין להם מדדים');
    act(() => chip('filter-difficulty', 'קל').click());
    expect(titlesShown()).toHaveLength(3);
  });

  it('"without an allergen" leaves out recipes that contain it AND recipes with no ratings (unknown is not safe)', () => {
    mount();
    act(() => chip('filter-allergens', 'גלוטן').click());
    expect(titlesShown()).toHaveLength(1);
    expect(titlesShown()[0]).toContain('חמין של שבת');
    expect(host.querySelector('[data-testid="filter-allergens-note"]')?.textContent).toContain('ה-AI עלול לטעות');
  });

  it('kids and total time combine (AND)', () => {
    mount();
    act(() => chip('filter-kids', 'ילדים יכולים לעזור').click());
    act(() => chip('filter-time', 'עד 30 דק׳').click());
    expect(titlesShown()).toHaveLength(1);
    expect(titlesShown()[0]).toContain('עוגת שוקולד');
    expect(filterButton()).toContain('(2)');
    act(() => chip('filter-time', 'עד 30 דק׳').click());
    act(() => chip('filter-time', 'יותר משעה').click());
    expect(titlesShown()).toHaveLength(0);
  });

  it('the clear button resets the ratings filters too', () => {
    mount();
    act(() => chip('filter-spice', 'לא חריף').click());
    expect(titlesShown()).toHaveLength(1);
    const clear = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('ניקוי הסינון'));
    act(() => clear?.click());
    expect(titlesShown()).toHaveLength(3);
    expect(chip('filter-spice', 'לא חריף').getAttribute('aria-pressed')).toBe('false');
  });
});
