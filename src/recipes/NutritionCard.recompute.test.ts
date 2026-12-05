import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { NutritionCard } from './NutritionCard';
import type { RecomputeUi } from './recompute';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// "חשב מחדש": the control on the nutrition card, who sees it, and what it asks first. The card only
// shows state and reports clicks; the page runs the call and the save (recompute.ts, tested there).

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  for (const d of document.querySelectorAll('[data-overlay]')) d.remove();
});

const OPTIONS: OptionLists = {
  course: [],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  meal: [],
  aisle: [],
  unit: [{ id: 'uG', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false }],
};

function makeRecipe(over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id: 'rCake8mWq2Lp5Zx1Vb7N',
    title: 'עוגת שמרים של סבתא רוחמה',
    servings: 4,
    source: MANUAL_SOURCE,
    createdBy: 'u1',
    updatedBy: 'u1',
    version: 1,
    schemaVersion: 2,
    createdAt: null,
    updatedAt: null,
    deletedAt: null,
    deletedBy: null,
    layout: null,
    parentRecipeId: null,
    versionLabel: '',
    createdAtRaw: null,
    ...over,
  };
}

const GROUPS = (...names: string[]) => [
  { id: 'gRc1Aa2Bb3Cc', title: '', items: names.map((name, i) => ({ id: `iRc${i}Aa2Bb3Cc`, qty: 100, unitId: 'uG', name, note: '' })) },
];
const AI = { calories: 1000, proteinG: 80, carbsG: 100, fatG: 30, source: 'ai' } as const;
const STALE = makeRecipe({ nutrition: { ...AI, stale: true } });

const ui = (over: Partial<RecomputeUi> = {}): RecomputeUi => ({ online: true, busy: false, error: null, done: false, onRecompute: vi.fn(), ...over });

function mount(recipe: Recipe, recompute?: RecomputeUi): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(createElement(NutritionCard, { recipe, options: OPTIONS, currentServings: 4, ...(recompute ? { recompute } : {}) }));
  });
  return host;
}
function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
}
const q = (id: string) => host?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;
const click = (el: Element | null | undefined) => act(() => void (el as HTMLElement).click());
const dialog = () => document.querySelector('[role="dialog"]');
const dialogButton = (label: string) => [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === label);

describe('NutritionCard: who sees חשב מחדש', () => {
  it('a viewer (no recompute prop) sees no button and no menu, whatever state the values are in', () => {
    for (const recipe of [STALE, makeRecipe({ nutrition: AI }), makeRecipe({ ingredientGroups: GROUPS('קמח לבן', 'סומאק טחון') })]) {
      const c = mount(recipe);
      expect(q('nutrition-recompute')).toBeNull();
      expect(c.querySelector('button[aria-haspopup="menu"]')).toBeNull();
      expect(c.textContent).not.toContain('חשב מחדש');
      unmount();
    }
  });

  it('stale values: a visible button beside the "דורש חישוב מחדש" note; one click reports once', () => {
    const recompute = ui();
    mount(STALE, recompute);
    const button = q('nutrition-recompute') as HTMLButtonElement;
    expect(button.textContent).toContain('חשב מחדש');
    expect(button.disabled).toBe(false);
    expect(q('nutrition-stale')).not.toBeNull();
    click(button);
    expect(recompute.onRecompute).toHaveBeenCalledTimes(1);
  });

  it('local values that cover only some of the ingredients: the button is visible too', () => {
    mount(makeRecipe({ ingredientGroups: GROUPS('קמח לבן', 'סומאק טחון') }), ui());
    expect(q('nutrition-coverage')).not.toBeNull();
    expect(q('nutrition-recompute')).not.toBeNull();
  });

  it('values that are fine (AI, or a local estimate covering everything): no loud button, a small menu has it', () => {
    for (const recipe of [makeRecipe({ nutrition: AI }), makeRecipe({ ingredientGroups: GROUPS('קמח לבן', 'סוכר') })]) {
      const recompute = ui();
      const c = mount(recipe, recompute);
      expect(q('nutrition-recompute')).toBeNull();
      const trigger = c.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
      expect(trigger?.getAttribute('aria-label')).toBe('פעולות לערכים התזונתיים');
      click(trigger);
      const entry = c.querySelector<HTMLElement>('[role="menuitem"]');
      expect(entry?.textContent).toBe('חשב מחדש');
      click(entry);
      expect(recompute.onRecompute).toHaveBeenCalledTimes(1);
      unmount();
    }
  });
});

describe('NutritionCard: חשב מחדש offline, busy, failed, done', () => {
  it('offline: the button is disabled and says why; a click does nothing', () => {
    const recompute = ui({ online: false });
    mount(STALE, recompute);
    const button = q('nutrition-recompute') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(q('nutrition-recompute-offline')?.textContent).toBe('אין חיבור לרשת. חישוב מחדש צריך חיבור.');
    expect(button.getAttribute('aria-describedby')).toBe(q('nutrition-recompute-offline')?.id);
    click(button);
    expect(recompute.onRecompute).not.toHaveBeenCalled();
  });

  it('offline, from the menu: the entry says it needs a connection and does nothing', () => {
    const recompute = ui({ online: false });
    const c = mount(makeRecipe({ nutrition: AI }), recompute);
    click(c.querySelector('button[aria-haspopup="menu"]'));
    const entry = c.querySelector<HTMLElement>('[role="menuitem"]');
    expect(entry?.textContent).toBe('חשב מחדש (צריך חיבור לרשת)');
    expect(entry?.getAttribute('aria-disabled')).toBe('true');
    click(entry);
    expect(recompute.onRecompute).not.toHaveBeenCalled();
  });

  it('while it works: "מחשבים…", the button is disabled, and the progress is announced', () => {
    const recompute = ui({ busy: true });
    mount(STALE, recompute);
    const button = q('nutrition-recompute') as HTMLButtonElement;
    expect(button.textContent).toContain('מחשבים…');
    expect(button.disabled).toBe(true);
    expect(q('nutrition-recompute-busy')?.getAttribute('role')).toBe('status');
    expect(q('nutrition-recompute-busy')?.textContent).toBe('מחשבים…');
    click(button);
    expect(recompute.onRecompute).not.toHaveBeenCalled();
  });

  it('while it works from the menu, the progress still shows', () => {
    mount(makeRecipe({ nutrition: AI }), ui({ busy: true }));
    expect(q('nutrition-recompute-busy')?.textContent).toBe('מחשבים…');
  });

  it('shows the error of the last try as an alert and keeps the old values on screen', () => {
    mount(STALE, ui({ error: 'הגעתם למכסת ה-AI היומית למשתמש.' }));
    expect(q('nutrition-recompute-error')?.getAttribute('role')).toBe('alert');
    expect(q('nutrition-recompute-error')?.textContent).toBe('הגעתם למכסת ה-AI היומית למשתמש.');
    expect(q('nutrition-total')?.textContent).toContain('1000 קק"ל');
  });

  it('says the values were recomputed once they are fresh, and not while the stale note is still there', () => {
    mount(makeRecipe({ nutrition: { ...AI, calories: 2150 } }), ui({ done: true }));
    expect(q('nutrition-recomputed')?.textContent).toBe('הערכים חושבו מחדש');
    unmount();
    mount(STALE, ui({ done: true }));
    expect(q('nutrition-recomputed')).toBeNull();
  });
});

describe('NutritionCard: values typed in by hand (source manual)', () => {
  const MANUAL = makeRecipe({ nutrition: { calories: 420, proteinG: 31, carbsG: 12, fatG: 22, source: 'manual', stale: true } });

  it('asks first: "הערכים הוזנו ידנית. להחליף אותם בחישוב חדש?", and computes nothing yet', () => {
    const recompute = ui();
    mount(MANUAL, recompute);
    click(q('nutrition-recompute'));
    expect(dialog()?.textContent).toContain('הערכים הוזנו ידנית. להחליף אותם בחישוב חדש?');
    expect(recompute.onRecompute).not.toHaveBeenCalled();
  });

  it('cancel keeps the values and computes nothing', () => {
    const recompute = ui();
    mount(MANUAL, recompute);
    click(q('nutrition-recompute'));
    click(dialogButton('ביטול'));
    expect(dialog()).toBeNull();
    expect(recompute.onRecompute).not.toHaveBeenCalled();
    expect(q('nutrition-total')?.textContent).toContain('420 קק"ל');
  });

  it('confirm computes, once, and closes the question', () => {
    const recompute = ui();
    mount(MANUAL, recompute);
    click(q('nutrition-recompute'));
    click(dialogButton('להחליף'));
    expect(dialog()).toBeNull();
    expect(recompute.onRecompute).toHaveBeenCalledTimes(1);
  });

  it('asks from the menu too, when the manual values are not stale', () => {
    const recompute = ui();
    const c = mount(makeRecipe({ nutrition: { calories: 420, proteinG: 31, carbsG: 12, fatG: 22, source: 'manual' } }), recompute);
    click(c.querySelector('button[aria-haspopup="menu"]'));
    click(c.querySelector('[role="menuitem"]'));
    expect(dialog()?.textContent).toContain('הערכים הוזנו ידנית');
    expect(recompute.onRecompute).not.toHaveBeenCalled();
  });

  it('values from the AI or the local table are replaced without asking', () => {
    const recompute = ui();
    mount(STALE, recompute);
    click(q('nutrition-recompute'));
    expect(dialog()).toBeNull();
    expect(recompute.onRecompute).toHaveBeenCalledTimes(1);
  });
});
