import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '../ai/aiError';
import type { BulkRecipe, BulkResponse } from '../model/bulkSchema';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe, type RecipeContent } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { BulkUpdatePanel, type BulkPanelDeps } from './BulkUpdatePanel';
import { loadUndo } from './bulkUndo';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The whole screen of "עדכון כל המתכונים" with the AI and the saves faked: write an instruction, see
// "נבדקו N מתוך M", review, untick one recipe, apply, read "עודכנו X, דולגו Y", undo.

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const opt = (id: string, label: string, order: number): OptionItem => ({ id, label, normLabel: label, order, systemKey: null, archived: false });
const OPTIONS = { course: [opt('cShabbat7Kq2LmZ0aTq1', 'שבת', 0)], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [], aisle: [], meal: [] } as unknown as OptionLists;

const make = (n: number, name: string, over: Partial<Recipe> = {}): Recipe => ({
  ...EMPTY_CONTENT,
  id: `rPanel${String(n).padStart(2, '0')}Qx7Zm4Nb1Vc0`,
  title: name,
  ingredientGroups: [{ id: `gP${n}Lp2Qx7Z`, title: '', items: [{ id: `iP${n}Lp2Qx7Z`, qty: 1, unitId: null, name: n === 3 ? 'קמח' : 'עוף שלם', note: '' }] }],
  steps: [{ id: `sP${n}Lp2Qx7Z`, text: 'מבשלים שעה.', timerSec: null, imageId: null }],
  source: MANUAL_SOURCE,
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 2,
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
});

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

const meat = async (batch: BulkRecipe[]): Promise<BulkResponse> => ({
  results: batch.filter((r) => r.ingredients.some((i) => i.name.includes('עוף'))).map((r) => ({ recipeId: r.id, changes: { kashrut: 'meat' }, reason: 'יש בו עוף' })),
});

function render(recipes: Recipe[], deps: BulkPanelDeps, online = true) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const draw = (list: Recipe[]) => act(() => root?.render(<BulkUpdatePanel familyId={FAM} recipes={list} options={OPTIONS} online={online} deps={deps} />));
  draw(recipes);
  return { h: host, draw };
}
const button = (h: HTMLElement, name: string) => {
  const b = [...h.querySelectorAll('button')].find((x) => x.textContent?.includes(name));
  if (!b) throw new Error(`no button ${name}: ${h.textContent}`);
  return b;
};
const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
});
function type(h: HTMLElement, text: string) {
  const ta = h.querySelector('textarea') as HTMLTextAreaElement;
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  act(() => {
    set?.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('BulkUpdatePanel', () => {
  it('instruction → review → untick one → apply → report → undo', async () => {
    const book = [make(1, 'מרק עוף של סבתא'), make(2, 'עוף בתנור'), make(3, 'עוגת שמרים'), make(4, 'עוף בסיר', { deletedAt: new Date() })];
    const saved: { id: string; content: RecipeContent }[] = [];
    const deps: BulkPanelDeps = {
      call: vi.fn(async (batch: BulkRecipe[]) => meat(batch)),
      writeContent: vi.fn(async (r: Recipe, content: RecipeContent) => {
        saved.push({ id: r.id, content });
        const i = book.findIndex((x) => x.id === r.id);
        book[i] = { ...(book[i] as Recipe), ...content, version: r.version + 1 };
      }),
      writeProfile: vi.fn(async () => {}),
    };
    const { h, draw } = render(book, deps);
    expect(h.textContent).toContain('ייבדקו 3 מתכונים (בלי סל המחזור)');
    type(h, 'סמנו בשרי כל מתכון שיש בו עוף או בשר');
    act(() => button(h, 'בדיקת כל המתכונים').click());
    await flush();
    expect(deps.call).toHaveBeenCalledTimes(1);
    expect((deps.call as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toBe('סמנו בשרי כל מתכון שיש בו עוף או בשר');
    expect(h.querySelectorAll('[data-testid="bulk-proposal"]')).toHaveLength(2);
    expect(h.textContent).toContain('לא צוין ← בשרי');
    expect(saved).toHaveLength(0); // nothing is written before approval
    expect(button(h, 'החלה על').textContent).toContain('החלה על 2 מתכונים');

    const second = h.querySelector('input[aria-label="החלה על עוף בתנור"]') as HTMLInputElement;
    act(() => second.click());
    expect(button(h, 'החלה על').textContent).toContain('החלה על מתכון אחד');
    act(() => button(h, 'החלה על').click());
    await flush();
    draw([...book]);
    expect(saved.map((s) => s.id)).toEqual([make(1, '').id]);
    expect(saved[0]?.content.kashrut).toBe('meat');
    expect(h.querySelector('[data-testid="bulk-result"]')?.textContent).toContain('עודכנו 1, דולגו 0.');
    expect(loadUndo(FAM)).toHaveLength(1);

    act(() => button(h, 'ביטול השינויים האחרונים').click());
    await flush();
    expect(saved).toHaveLength(2);
    expect(saved[1]?.content.kashrut).toBeNull();
    expect(h.querySelector('[data-testid="bulk-result"]')?.textContent).toContain('שוחזרו 1, דולגו 0.');
    expect(loadUndo(FAM)).toEqual([]);
  });

  it('a busy AI service shows the wait; stop keeps what was found', async () => {
    let resolveSleep: () => void = () => {};
    const deps: BulkPanelDeps = {
      call: vi.fn(async () => {
        throw new ImportError('ai_busy', 503, 'busy', 20);
      }),
      writeContent: vi.fn(),
      writeProfile: vi.fn(),
      sleep: (_ms, signal) =>
        new Promise<void>((r) => {
          resolveSleep = r;
          signal.addEventListener('abort', () => r(), { once: true });
        }),
    };
    const { h } = render([make(1, 'מרק עוף')], deps);
    type(h, 'סמנו בשרי');
    act(() => button(h, 'בדיקת כל המתכונים').click());
    await flush();
    expect(h.querySelector('[data-testid="bulk-progress"]')?.textContent).toContain('נבדקו 0 מתוך 1');
    expect(h.querySelector('[data-testid="bulk-waiting"]')?.textContent).toContain('ממתינים 20 שניות');
    act(() => button(h, 'עצירה').click());
    await flush();
    void resolveSleep;
    expect(h.querySelector('[data-testid="bulk-review-summary"]')?.textContent).toContain('עצרתם את הבדיקה');
    expect(deps.writeContent).not.toHaveBeenCalled();
  });

  it('offline: nothing can start', () => {
    const deps: BulkPanelDeps = { call: vi.fn(), writeContent: vi.fn(), writeProfile: vi.fn() };
    const { h } = render([make(1, 'מרק עוף')], deps, false);
    expect(button(h, 'בדיקת כל המתכונים').disabled).toBe(true);
    expect(h.textContent).toContain('אין חיבור לרשת');
  });

  it('a refused owner check is said in plain Hebrew', async () => {
    const deps: BulkPanelDeps = {
      call: vi.fn(async () => {
        throw new ImportError('forbidden', 403, 'owner only');
      }),
      writeContent: vi.fn(),
      writeProfile: vi.fn(),
    };
    const { h } = render([make(1, 'מרק עוף')], deps);
    type(h, 'סמנו בשרי');
    act(() => button(h, 'בדיקת כל המתכונים').click());
    await flush();
    expect(h.textContent).toContain('רק מנהלי הספר יכולים לעדכן את כל המתכונים.');
  });
});
