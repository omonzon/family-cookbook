import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '../import/api';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe, type RecipeNutrition } from '../model/recipe';
import type { NutritionRequest, NutritionValues } from '../model/nutritionSchema';
import { DAILY_LIMIT_MESSAGE, RECOMPUTE_CHANGED_MESSAGE, type RecomputeUi } from './recompute';
import { useRecomputeNutrition } from './useRecomputeNutrition';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAMILY = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const UNITS: OptionItem[] = [{ id: 'uG7hJ5kL3mN1xQ2wE8', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false }];
const VALUES: NutritionValues = { calories: 2150, proteinG: 48.3, carbsG: 262, fatG: 92, fiberG: null };

function recipe(over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id: 'rCake8mWq2Lp5Zx1Vb7N',
    title: 'עוגת שמרים',
    servings: 8,
    ingredientGroups: [{ id: 'gA1b2C3d4E5f', title: '', items: [{ id: 'iA1b2C3d4E5f', qty: 300, unitId: 'uG7hJ5kL3mN1xQ2wE8', name: 'קמח לבן', note: '' }] }],
    nutrition: { calories: 900, proteinG: 20, carbsG: 100, fatG: 10, source: 'ai', stale: true },
    source: MANUAL_SOURCE,
    createdBy: 'u1',
    updatedBy: 'u1',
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
  };
}

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

interface Probe {
  ui: () => RecomputeUi | undefined;
  rerender: (next: Partial<{ recipe: Recipe; online: boolean; enabled: boolean }>) => void;
}
function mount(
  deps: { call: (r: NutritionRequest) => Promise<NutritionValues>; save: (r: Recipe, n: RecipeNutrition) => Promise<void> },
  initial: { recipe?: Recipe; online?: boolean; enabled?: boolean } = {},
): Probe {
  let current: RecomputeUi | undefined;
  let props = { recipe: initial.recipe ?? recipe(), online: initial.online ?? true, enabled: initial.enabled ?? true };
  function Test() {
    current = useRecomputeNutrition({ familyId: FAMILY, units: UNITS, deps, ...props });
    return null;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const render = () => act(() => root?.render(<Test />));
  render();
  return {
    ui: () => current,
    rerender: (next) => {
      props = { ...props, ...next };
      render();
    },
  };
}
const flush = () => act(async () => void (await Promise.resolve()));

describe('useRecomputeNutrition', () => {
  it('gives nothing to a person who cannot save (disabled)', () => {
    const p = mount({ call: vi.fn(), save: vi.fn() }, { enabled: false });
    expect(p.ui()).toBeUndefined();
  });

  it('runs: busy while the AI works, then saved once, with the new values on the newest copy', async () => {
    let answer: (v: NutritionValues) => void = () => {};
    const call = vi.fn(() => new Promise<NutritionValues>((r) => (answer = r)));
    const save = vi.fn(async () => {});
    const p = mount({ call, save });
    expect(p.ui()).toMatchObject({ online: true, busy: false, error: null, done: false });
    act(() => p.ui()?.onRecompute());
    expect(p.ui()?.busy).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await act(async () => answer(VALUES));
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0] as unknown as [Recipe, RecipeNutrition];
    expect(saved[1]).toMatchObject({ calories: 2150, proteinG: 48.3, carbsG: 262, fatG: 92, source: 'ai' });
    expect('fiberG' in saved[1]).toBe(false);
    expect(saved[1].stale).toBeUndefined();
    expect(p.ui()).toMatchObject({ busy: false, error: null, done: true });
  });

  it('a second press while it works does nothing', async () => {
    const call = vi.fn(() => new Promise<NutritionValues>(() => {}));
    const p = mount({ call, save: vi.fn() });
    act(() => p.ui()?.onRecompute());
    act(() => p.ui()?.onRecompute());
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('offline: a press does nothing', () => {
    const call = vi.fn();
    const p = mount({ call, save: vi.fn() }, { online: false });
    act(() => p.ui()?.onRecompute());
    expect(call).not.toHaveBeenCalled();
    expect(p.ui()?.online).toBe(false);
  });

  it('a refused request shows the Worker\'s reason, saves nothing, and can be tried again', async () => {
    const save = vi.fn(async () => {});
    const call = vi.fn().mockRejectedValueOnce(new ImportError('daily_limit_exceeded', 429, 'x')).mockResolvedValueOnce(VALUES);
    const p = mount({ call, save });
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(p.ui()).toMatchObject({ busy: false, error: DAILY_LIMIT_MESSAGE, done: false });
    expect(save).not.toHaveBeenCalled();
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(p.ui()).toMatchObject({ error: null, done: true });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a refused save shows the data error', async () => {
    const save = vi.fn().mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    const p = mount({ call: async () => VALUES, save });
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(p.ui()).toMatchObject({ error: 'אין לכם הרשאה לפעולה הזאת.', done: false });
  });

  it('ingredients edited while the AI worked: not saved, and it says so', async () => {
    let answer: (v: NutritionValues) => void = () => {};
    const save = vi.fn(async () => {});
    const p = mount({ call: () => new Promise((r) => (answer = r)), save });
    act(() => p.ui()?.onRecompute());
    p.rerender({
      recipe: recipe({ version: 3, ingredientGroups: [{ id: 'gA1b2C3d4E5f', title: '', items: [{ id: 'iZ9y8X7w6V5u', qty: 3, unitId: null, name: 'ביצים', note: '' }] }] }),
    });
    await act(async () => answer(VALUES));
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(p.ui()).toMatchObject({ error: RECOMPUTE_CHANGED_MESSAGE, done: false });
  });

  it('a title edit while it worked still saves, on the newer version', async () => {
    let answer: (v: NutritionValues) => void = () => {};
    const save = vi.fn(async () => {});
    const p = mount({ call: () => new Promise((r) => (answer = r)), save });
    act(() => p.ui()?.onRecompute());
    p.rerender({ recipe: recipe({ version: 3, title: 'עוגת שמרים (מתוקנת)' }) });
    await act(async () => answer(VALUES));
    await flush();
    expect((save.mock.calls[0] as unknown as [Recipe])[0].version).toBe(3);
  });

  it('opening another recipe clears the last message', async () => {
    const p = mount({ call: async () => Promise.reject(new ImportError('network', 0, 'x')), save: vi.fn() });
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(p.ui()?.error).toContain('אין חיבור לרשת');
    p.rerender({ recipe: recipe({ id: 'rOther7Qx2Lm9Rt8Wv1N' }) });
    expect(p.ui()).toMatchObject({ error: null, done: false, busy: false });
  });
});
