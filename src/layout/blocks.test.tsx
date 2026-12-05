import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionItem } from '../model/options';
import type { OptionLists } from '../options/hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Pure UI: keep Firebase out of the test (option-list hooks import it).
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: async () => 'x' }));
const { IngredientsContent } = await import('./blocks');

const KG = 'uKg4Q8mZ2xLp9Rt3Wv1N';
const PIECE = 'uPc7Hk2Jd6Fs0Ga5Ye8B';
const CUP = 'uCp3Vn9Xb1Zm5Lk7Qw2E';

function unit(id: string, label: string, systemKey: string | null, order: number): OptionItem {
  return { id, label, normLabel: label, order, systemKey, archived: false };
}
// The family renamed the count unit: it must still be found by systemKey, not by its label.
const OPTIONS = {
  unit: [unit(KG, 'ק״ג', 'kg', 0), unit(PIECE, 'יחידה', 'piece', 1), unit(CUP, 'כוס', 'cup', 2)],
  course: [],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
} as unknown as OptionLists;
const RENAMED = { ...OPTIONS, unit: [unit(KG, 'קילוגרם', 'kg', 0), unit(PIECE, 'פריט', 'piece', 1)] } as unknown as OptionLists;

function recipe(items: Array<{ qty: number | null; unitId: string | null; name: string }>): Recipe {
  return parseRecipe('rC8mWq2Lp5Zx1Vb7Nk3T', {
    ...EMPTY_CONTENT,
    title: 'נתח בקר',
    ingredientGroups: [{ id: 'gAb3dEf9hJk1', title: '', items: items.map((it, i) => ({ id: `iQ2wE4rT6yU${i}`, note: '', ...it })) }],
    version: 1,
  });
}

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function renderRows(items: Array<{ qty: number | null; unitId: string | null; name: string }>, options: OptionLists = OPTIONS) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<IngredientsContent recipe={recipe(items)} options={options} subheadingClass="" interactive={false} />));
  // At least one row is always rendered here, so the first one is typed as present.
  return Array.from(host.querySelectorAll('li')) as [HTMLLIElement, ...HTMLLIElement[]];
}

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});

describe('ingredient row: quantity, unit, name', () => {
  it('the amount wrapper is dir=rtl (a nested-isolate bdi would fall back to ltr) and the DOM order is qty, unit', () => {
    const [li] = renderRows([{ qty: 1, unitId: KG, name: 'בשר בקר' }]);
    const qty = li.querySelector('[data-qty]') as HTMLElement;
    const wrapper = qty.parentElement as HTMLElement;
    expect(wrapper.getAttribute('dir')).toBe('rtl');
    expect(wrapper.tagName).not.toBe('BDI');
    expect(wrapper.textContent).toBe('1 ק״ג');
    const unit = qty.nextElementSibling as HTMLElement;
    expect(unit.textContent).toBe('ק״ג');
    expect(li.textContent).toBe('1 ק״גבשר בקר');
  });
  it('quantity only', () => {
    const [li] = renderRows([{ qty: 3, unitId: null, name: 'לימונים' }]);
    expect(li.querySelector('[data-qty]')?.textContent).toBe('3');
    expect(li.querySelector('[data-qty]')?.parentElement?.textContent).toBe('3');
  });
  it('unit only', () => {
    const [li] = renderRows([{ qty: null, unitId: CUP, name: 'קמח' }]);
    expect(li.querySelector('[data-qty]')).toBeNull();
    expect(li.querySelector('[dir="rtl"]')?.textContent).toBe('כוס');
  });
  it('neither: no amount wrapper at all', () => {
    const [li] = renderRows([{ qty: null, unitId: null, name: 'מלח לפי הטעם' }]);
    expect(li.querySelector('[dir="rtl"]')).toBeNull();
    expect(li.textContent).toBe('מלח לפי הטעם');
  });
  it('the plain count unit is not shown: "6 ביצים", found by systemKey even when renamed', () => {
    const [li] = renderRows([{ qty: 6, unitId: PIECE, name: 'ביצים' }]);
    expect(li.querySelector('[dir="rtl"]')?.textContent).toBe('6');
    expect(li.textContent).not.toContain('יחידה');
    const [renamed] = (act(() => root?.unmount()), renderRows([{ qty: 6, unitId: PIECE, name: 'ביצים' }], RENAMED));
    expect(renamed.textContent).toBe('6ביצים');
  });
  it('the count unit with no quantity shows nothing in front of the name', () => {
    const [li] = renderRows([{ qty: null, unitId: PIECE, name: 'ביצים' }]);
    expect(li.querySelector('[dir="rtl"]')).toBeNull();
  });
  it('an English name and a fraction stay as they are', () => {
    const rows = renderRows([
      { qty: 2, unitId: CUP, name: 'Tahini' },
      { qty: 0.5, unitId: KG, name: 'בשר' },
    ]);
    expect(rows.at(0)?.textContent).toBe('2 כוסTahini');
    expect(rows.at(0)?.querySelector('[dir="rtl"]')?.textContent).toBe('2 כוס');
    expect(rows.at(1)?.querySelector('[data-qty]')?.textContent).toMatch(/½|1\/2/);
    expect(rows.at(1)?.querySelector('[dir="rtl"]')?.getAttribute('dir')).toBe('rtl');
  });
  it('a very long name stays in its own span', () => {
    const long = 'בשר '.repeat(60) + 'beef';
    const li = renderRows([{ qty: 1, unitId: KG, name: long }]).at(0);
    expect(li?.textContent?.endsWith('beef')).toBe(true);
  });
});
