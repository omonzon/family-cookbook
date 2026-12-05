import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIST_IDS, type OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { AutoPlanDialog } from './AutoPlanDialog';
import { autoPrefsKey, type Proposal } from './autoPlan';
import type { CheckSend } from './checkPlan';
import type { AdviseRequest, AdviseResult } from '../model/adviseSchema';
import { cellKey, type Cells } from './week';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// No Firebase in these tests: the AI check gets a fake `check` (or null) from each test.
vi.mock('../images/config', () => ({ photoConfig: null, idToken: async () => 'id-token-for-tests' }));

const FAMILY = 'fAm7Kq2Lp9Xv4Tz1Wb8N';
const M_LUNCH = 'Hd7sY2nQe5Uj8Kf3Va6P';
const M_DINNER = 'Lw4cX9mBr1Gt6Ez8Ns2D';
const M_HIDDEN = 'Pk2aJ7vNw4Ty9Lq5Rc8M';
const meal = (id: string, label: string, order: number, systemKey: string | null, hidden = false): OptionItem => ({ id, label, normLabel: label, order, systemKey, archived: false, ...(hidden ? { hidden } : {}) });
const OPTIONS = {
  ...(Object.fromEntries(LIST_IDS.map((l) => [l, []])) as unknown as OptionLists),
  meal: [meal(M_LUNCH, 'ארוחת צהריים', 2, 'lunch'), meal(M_DINNER, 'ארוחת ערב', 3, 'dinner'), meal(M_HIDDEN, 'הפסקת ארבע', 4, null, true)],
  diet: [{ id: 'dVg3Bp7Cx2Lm9Qr5Ws1E', label: 'טבעוני', normLabel: 'טבעוני', order: 1, systemKey: 'vegan', archived: false }],
};

const TITLES = ['שקשוקה', 'מג׳דרה', 'עוף בתנור', 'קציצות ברוטב', 'פסטה ברוטב עגבניות', 'מרק עדשים', 'סלמון בתנור', 'חמין של סבתא', 'קוסקוס', 'לזניה', 'שניצל'];
const recipe = (i: number, over: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: `rT${String(i).padStart(2, '0')}Lk2Mq9Vb3Xn7Hp4`,
  title: TITLES[i] ?? `מתכון ${i}`,
  source: MANUAL_SOURCE,
  createdBy: 'uOwner8sK2',
  updatedBy: 'uOwner8sK2',
  version: 1,
  schemaVersion: 2,
  createdAt: new Date(2026, 0, i + 1),
  updatedAt: null,
  deletedAt: null,
  deletedBy: null,
  layout: null,
  parentRecipeId: null,
  versionLabel: '',
  createdAtRaw: null,
  ...over,
});
const BOOK = TITLES.map((_, i) => recipe(i));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(props: Partial<Parameters<typeof AutoPlanDialog>[0]> = {}) {
  const onSave = vi.fn((p: Proposal) => ({ cells: Object.fromEntries(Object.entries(p).map(([k, id]) => [k, [id]])) as Cells, added: Object.keys(p).length }));
  const onShopping = vi.fn(async () => ({ listId: 'lSt9Qw2Er5Ty8Ui1Op4A', added: 12, merged: 0 }));
  let s = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(
      <AutoPlanDialog
        familyId={FAMILY}
        recipes={BOOK}
        options={OPTIONS}
        cells={{}}
        loadRecent={async () => []}
        onSave={onSave}
        onShopping={onShopping}
        lists={[{ id: 'lSt9Qw2Er5Ty8Ui1Op4A', name: 'קניות לשבת' }]}
        onClose={() => {}}
        seed={() => ++s}
        {...props}
      />,
    ),
  );
  return { onSave, onShopping };
}

const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const titles = () => [...document.querySelectorAll('[data-testid="auto-title"]')].map((e) => e.textContent);
const cells = () => [...document.querySelectorAll('[data-cell]')].map((e) => e.getAttribute('data-cell'));
async function click(el: Element | undefined | null) {
  expect(el).toBeTruthy();
  await act(async () => {
    (el as HTMLElement).click();
  });
}

describe('AutoPlanDialog', () => {
  it('previews dinners and the Shabbat lunch, swaps one, rebuilds, and writes only on "שמור לתכנון"', async () => {
    const { onSave, onShopping } = render();
    // Hidden meals are not offered.
    expect(document.body.textContent).not.toContain('הפסקת ארבע');
    await click(button('הצג הצעה'));
    expect(cells()).toEqual([...['sun', 'mon', 'tue', 'wed', 'thu', 'fri'].map((d) => cellKey(d as 'sun', M_DINNER)), cellKey('sat', M_LUNCH), cellKey('sat', M_DINNER)]);
    expect(document.body.textContent).toContain('ארוחת ליל שבת');
    expect(document.body.textContent).toContain('סעודת צהרי שבת');
    expect(new Set(titles()).size).toBe(8);
    expect(onSave).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('ההצעה לשבוע'); // the pressed button is gone: the focus goes to the step

    const before = titles();
    await click(document.querySelector('[aria-label="החלף: ראשון, ארוחת ערב"]'));
    const after = titles();
    expect(after[0]).not.toBe(before[0]);
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(new Set(after).size).toBe(8);

    await click(button('בנה מחדש'));
    expect(titles()).not.toEqual(after);
    const shown = titles();

    await click(button('שמור לתכנון'));
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]?.[0] ?? {};
    expect(Object.keys(saved)).toHaveLength(8);
    expect(Object.values(saved).map((id) => BOOK.find((r) => r.id === id)?.title)).toEqual(shown);
    expect(document.body.textContent).toContain('נוספו 8 ארוחות לתכנון השבוע');

    await click(button('הוסף לרשימת קניות'));
    expect(onShopping).toHaveBeenCalledWith(expect.objectContaining({ [cellKey('sat', M_LUNCH)]: [saved[cellKey('sat', M_LUNCH)]] }), 'new');
    expect(document.body.textContent).toContain('נוספו 12 פריטים');
  });

  it('leaves filled meals alone and says when there are only N suitable recipes', async () => {
    const filled: Cells = { [cellKey('sun', M_DINNER)]: [BOOK[0]?.id ?? ''] };
    render({ recipes: BOOK.slice(0, 4), cells: filled });
    await click(button('הצג הצעה'));
    expect(cells()).not.toContain(cellKey('sun', M_DINNER));
    expect(titles()).not.toContain('שקשוקה');
    expect(titles()).toHaveLength(3);
    expect(document.body.textContent).toContain('רק 3 מתכונים מתאימים');
  });

  it('an empty book (or one with only trash) says so', () => {
    render({ recipes: [recipe(0, { deletedAt: new Date(2026, 9, 1) })] });
    expect(document.body.textContent).toContain('אין עדיין מתכונים בספר');
    expect(button('הצג הצעה')).toBeUndefined();
  });

  it('remembers the choices on the device', async () => {
    render();
    const vegan = [...document.querySelectorAll('label')].find((l) => l.textContent === 'טבעוני')?.querySelector('input');
    await click(vegan);
    const sat = [...document.querySelectorAll('label')].find((l) => l.textContent === 'שבת')?.querySelector('input');
    await click(sat);
    await click(button('הצג הצעה'));
    expect(document.body.textContent).toContain('אין מתכונים שמתאימים לסינון');
    const stored = JSON.parse(localStorage.getItem(autoPrefsKey(FAMILY)) ?? '{}') as { days: string[]; tags: { diet: string[] } };
    expect(stored.days).not.toContain('sat');
    expect(stored.tags.diet).toEqual(['dVg3Bp7Cx2Lm9Qr5Ws1E']);
    act(() => root?.unmount());
    host?.remove();
    render();
    expect(([...document.querySelectorAll('label')].find((l) => l.textContent === 'טבעוני')?.querySelector('input') as HTMLInputElement).checked).toBe(true);
    expect(([...document.querySelectorAll('label')].find((l) => l.textContent === 'שבת')?.querySelector('input') as HTMLInputElement).checked).toBe(false);
  });
});

// ---- feature 3 of FEATURE_PLAN_BATCH2: the diet check, protein, and "בדיקה עם AI" ----

const D_VEGAN = 'dVg3Bp7Cx2Lm9Qr5Ws1E';
let g = 0;
const ingredients = (...names: string[]) => [{ id: `gQ${String(++g).padStart(3, '0')}aZ8xK2mN5pL7`, title: '', items: names.map((name) => ({ id: `iQ${String(++g).padStart(3, '0')}bY7wJ3nM4oK6`, qty: 1, unitId: null, name, note: '' })) }];
const nutrition = (proteinG: number, servings: number): Partial<Recipe> => ({ servings, nutrition: { calories: 1600, proteinG, carbsG: 120, fatG: 40 } });
const sundayDinner = (over: Record<string, unknown> = {}) =>
  localStorage.setItem(autoPrefsKey(FAMILY), JSON.stringify({ days: ['sun'], mealIds: [M_DINNER], shabbatLunch: false, tags: { diet: [D_VEGAN] }, ...over }));
const text = () => document.body.textContent ?? '';
const firstDish = (req: AdviseRequest) => (req.mode === 'check-plan' ? (req.dishes[0]?.id ?? '') : '');
const verdict = (matches: { id: string; reason: string }[], estimates: { id: string; proteinG: number }[]): AdviseResult => ({ mode: 'check-plan', status: 'ok', answer: 'בדקנו.', matches, ideas: [], changes: [], recipe: null, estimates });

describe('AutoPlanDialog: diets and protein', () => {
  const chicken = recipe(20, { title: 'קארי "טבעוני"', dietIds: [D_VEGAN], ingredientGroups: ingredients('חזה עוף', 'חלב קוקוס') });
  const tofu = recipe(21, { title: 'טופו בגריל', dietIds: [D_VEGAN], kashrut: 'parve', ingredientGroups: ingredients('טופו קשה', 'רוטב סויה'), ...nutrition(96, 4) });
  const salad = recipe(22, { title: 'סלט ירוק', dietIds: [D_VEGAN], ingredientGroups: ingredients('חסה', 'מלפפון'), ...nutrition(12, 4) });
  const stew = recipe(23, { title: 'תבשיל של סבתא', story: 'סבתא רבקה הכינה את זה בכל שבת', fromPerson: 'סבתא רבקה', dietIds: [D_VEGAN], ingredientGroups: ingredients('רוטב פסטו מוכן', 'תפוחי אדמה') });

  it('a "vegan" recipe with chicken is not proposed and is listed under "לא נכללו" with the reason', async () => {
    sundayDinner({ days: ['sun', 'mon', 'tue', 'wed'] });
    render({ recipes: [chicken, tofu, salad] });
    await click(button('הצג הצעה'));
    expect(titles()).not.toContain('קארי "טבעוני"');
    expect(new Set(titles())).toEqual(new Set(['טופו בגריל', 'סלט ירוק']));
    const out = document.querySelector('[data-testid="auto-excluded"]');
    expect(out?.textContent).toContain('לא נכללו');
    expect(out?.textContent).toContain('קארי "טבעוני"');
    expect(out?.textContent).toContain('טבעוני: מכיל חזה עוף');
    // Not enough suitable recipes: the other dinners stay empty, and it says so.
    expect(text()).toContain('רק 2 מתכונים מתאימים, אז 2 ארוחות יישארו ריקות');
  });

  it('shows the protein per serving, "לא ידוע", and a warning below the target', async () => {
    sundayDinner({ days: ['sun', 'mon', 'tue'] });
    render({ recipes: [tofu, salad, stew] });
    await click(button('הצג הצעה'));
    const row = (title: string) => [...document.querySelectorAll('[data-cell]')].find((li) => li.textContent?.includes(title))?.textContent ?? '';
    expect(row('טופו בגריל')).toContain('חלבון: 24 גר׳');
    expect(row('טופו בגריל')).not.toContain('פחות מהיעד');
    expect(row('סלט ירוק')).toContain('חלבון: 3 גר׳');
    expect(row('סלט ירוק')).toContain('פחות מהיעד (20 גר׳)');
    expect(row('תבשיל של סבתא')).toContain('חלבון: לא ידוע');
    // Ranked by protein: the recipe that reaches the target gets the first dinner.
    expect(titles()[0]).toBe('טופו בגריל');
  });

  it('the protein target is editable and remembered; empty switches it off', async () => {
    render();
    const field = document.querySelector('input[name="proteinMinG"]') as HTMLInputElement;
    expect(field.value).toBe('20');
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      set?.call(field, '30');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('הצג הצעה'));
    expect((JSON.parse(localStorage.getItem(autoPrefsKey(FAMILY)) ?? '{}') as { proteinMinG: number }).proteinMinG).toBe(30);
    await click(button('חזרה לבחירה'));
    const again = document.querySelector('input[name="proteinMinG"]') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      set?.call(again, '');
      again.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('הצג הצעה'));
    expect((JSON.parse(localStorage.getItem(autoPrefsKey(FAMILY)) ?? '{}') as { proteinMinG: number | null }).proteinMinG).toBeNull();
  });

  it('"בדיקה עם AI": sends dishes and filters only, replaces a rejected dish and shows the AI protein estimate', async () => {
    sundayDinner();
    const check = vi.fn<CheckSend>(async (req) => {
      const first = firstDish(req);
      return verdict(first === stew.id ? [{ id: stew.id, reason: 'ברוטב פסטו יש גבינה' }] : [], first === stew.id ? [] : [{ id: first, proteinG: 18 }]);
    });
    // Only the stew and the salad: with the protein target the unknown stew comes first, then the salad (3 g).
    render({ recipes: [stew, salad], check });
    await click(button('הצג הצעה'));
    expect(titles()).toEqual(['תבשיל של סבתא']);
    await click(button('בדיקה עם AI'));
    expect(check).toHaveBeenCalledTimes(1);
    const req = check.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(req).toMatchObject({ familyId: FAMILY, mode: 'check-plan', diets: ['טבעוני'], proteinTargetG: 20 });
    const sent = JSON.stringify(req);
    expect(sent).toContain('רוטב פסטו מוכן');
    expect(sent).not.toContain('סבתא רבקה');
    expect(titles()).toEqual(['סלט ירוק']);
    const out = document.querySelector('[data-testid="auto-excluded"]');
    expect(out?.textContent).toContain('תבשיל של סבתא');
    expect(out?.textContent).toContain('ברוטב פסטו יש גבינה');
    expect(text()).toContain('מנה אחת לא התאימה והוחלפה');
    // "בנה מחדש" keeps the rejected dish out.
    await click(button('בנה מחדש'));
    expect(titles()).toEqual(['סלט ירוק']);
  });

  it('the AI protein estimate is shown for a dish with no nutrition', async () => {
    sundayDinner({ tags: {} });
    const check = vi.fn<CheckSend>(async (req) => verdict([], [{ id: firstDish(req), proteinG: 18 }]));
    render({ recipes: [stew], check });
    await click(button('הצג הצעה'));
    expect(text()).toContain('חלבון: לא ידוע');
    await click(button('בדיקה עם AI'));
    expect(text()).toContain('חלבון: כ-18 גר׳ (הערכת AI)');
    expect(text()).toContain('פחות מהיעד (20 גר׳)');
    expect(text()).toContain('כל המנות מתאימות');
  });

  it('an AI error is shown and nothing changes; no button when the AI is not available', async () => {
    sundayDinner();
    render({ recipes: [stew, salad], check: vi.fn(async () => Promise.reject(new Error('offline'))) });
    await click(button('הצג הצעה'));
    const before = titles();
    await click(button('בדיקה עם AI'));
    expect(document.querySelector('[data-testid="auto-check-error"]')?.textContent).toBeTruthy();
    expect(titles()).toEqual(before);
    act(() => root?.unmount());
    host?.remove();
    render({ recipes: [stew, salad], check: null });
    await click(button('הצג הצעה'));
    expect(button('בדיקה עם AI')).toBeUndefined();
  });
});
