import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '../import/api';
import type { OptionItem } from '../model/options';
import type { AiProfile, RecipeProfile } from '../model/profile';
import type { ProfileRequest } from '../model/profileSchema';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import { DAILY_LIMIT_MESSAGE, type RecomputeUi } from './recompute';
import { PROFILE_CHANGED_MESSAGE, PROFILE_NOTHING_MESSAGE, useRecomputeProfile } from './useRecomputeProfile';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAMILY = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const UNITS: OptionItem[] = [{ id: 'uG7hJ5kL3mN1xQ2wE8', label: 'גרם', normLabel: 'גרם', order: 1, systemKey: 'g', archived: false }];
const AI: AiProfile = { difficulty: 2, kidsCanHelp: false, waitMin: 45, spice: 0, freezable: true, allergens: ['gluten'], equipment: ['oven'], clarity: { score: 4, fixes: [] } };

function recipe(over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id: 'rCake8mWq2Lp5Zx1Vb7N',
    title: 'עוגת שמרים',
    servings: 8,
    ingredientGroups: [{ id: 'gA1b2C3d4E5f', title: '', items: [{ id: 'iA1b2C3d4E5f', qty: 300, unitId: 'uG7hJ5kL3mN1xQ2wE8', name: 'קמח לבן', note: '' }] }],
    steps: [{ id: 'sA1b2C3d4E5f', text: 'לשים ולהתפיח שעה.', timerSec: null, imageId: null }],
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
function mount(deps: { call: (r: ProfileRequest) => Promise<AiProfile>; save: (r: Recipe, p: RecipeProfile) => Promise<void> }, initial: { recipe?: Recipe; online?: boolean; enabled?: boolean } = {}): Probe {
  let current: RecomputeUi | undefined;
  let props = { recipe: initial.recipe ?? recipe(), online: initial.online ?? true, enabled: initial.enabled ?? true };
  function Test() {
    current = useRecomputeProfile({ familyId: FAMILY, units: UNITS, deps, ...props });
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

describe('useRecomputeProfile', () => {
  it('gives nothing to a person who cannot save', () => {
    expect(mount({ call: vi.fn(), save: vi.fn() }, { enabled: false }).ui()).toBeUndefined();
  });

  it('runs once: busy while the AI works, then saves the merged profile with the basis of what was asked', async () => {
    let answer: (v: AiProfile) => void = () => {};
    const call = vi.fn(() => new Promise<AiProfile>((r) => (answer = r)));
    const save = vi.fn(async () => {});
    const p = mount({ call, save });
    act(() => p.ui()?.onRecompute());
    act(() => p.ui()?.onRecompute());
    expect(call).toHaveBeenCalledTimes(1);
    expect(p.ui()?.busy).toBe(true);
    await act(async () => answer(AI));
    await flush();
    const saved = save.mock.calls[0] as unknown as [Recipe, RecipeProfile];
    expect(saved[1]).toMatchObject({ difficulty: 2, waitMin: 45, allergens: ['gluten'], manual: [] });
    expect(saved[1].basis).toMatch(/^[a-z0-9]+$/);
    expect(p.ui()).toMatchObject({ busy: false, error: null, done: true });
  });

  it('offline: a press does nothing', () => {
    const call = vi.fn();
    const p = mount({ call, save: vi.fn() }, { online: false });
    act(() => p.ui()?.onRecompute());
    expect(call).not.toHaveBeenCalled();
  });

  it('the Worker\'s daily limit shows its Hebrew message and saves nothing', async () => {
    const save = vi.fn(async () => {});
    const p = mount({ call: () => Promise.reject(new ImportError('daily_limit_exceeded', 429, 'x')), save });
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(p.ui()).toMatchObject({ error: DAILY_LIMIT_MESSAGE, done: false });
    expect(save).not.toHaveBeenCalled();
  });

  it('steps edited while the AI worked: not saved, and it says so', async () => {
    let answer: (v: AiProfile) => void = () => {};
    const save = vi.fn(async () => {});
    const p = mount({ call: () => new Promise((r) => (answer = r)), save });
    act(() => p.ui()?.onRecompute());
    p.rerender({ recipe: recipe({ version: 3, steps: [{ id: 'sZ9y8X7w6V5u', text: 'לשים ולהתפיח שלוש שעות.', timerSec: null, imageId: null }] }) });
    await act(async () => answer(AI));
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(p.ui()).toMatchObject({ error: PROFILE_CHANGED_MESSAGE, done: false });
  });

  it('a recipe with no ingredient names and no steps asks nothing and says so', async () => {
    const call = vi.fn();
    const p = mount({ call, save: vi.fn() }, { recipe: recipe({ ingredientGroups: [], steps: [] }) });
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(call).not.toHaveBeenCalled();
    expect(p.ui()?.error).toBe(PROFILE_NOTHING_MESSAGE);
  });

  it('opening another recipe clears the last message', async () => {
    const p = mount({ call: () => Promise.reject(new ImportError('network', 0, 'x')), save: vi.fn() });
    await act(async () => p.ui()?.onRecompute());
    await flush();
    expect(p.ui()?.error).toContain('אין חיבור לרשת');
    p.rerender({ recipe: recipe({ id: 'rOther7Qx2Lm9Rt8Wv1N' }) });
    expect(p.ui()).toMatchObject({ error: null, done: false, busy: false });
  });
});
