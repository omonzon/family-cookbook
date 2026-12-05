import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '../import/api';
import { EMPTY_PROFILE, type AiProfile, type RecipeProfile } from '../model/profile';
import { ProfileEditorSection } from './ProfileEditorSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AI_PROFILE: RecipeProfile = {
  ...EMPTY_PROFILE,
  difficulty: 2,
  kidsCanHelp: false,
  waitMin: 45,
  spice: 1,
  freezable: true,
  allergens: ['gluten', 'eggs'],
  equipment: ['oven'],
  clarity: { score: 4, fixes: ['לא צוינה טמפרטורה.'] },
  basis: 'k3x9q2m7a1',
};

const { manual: _m, basis: _b, ...AI } = AI_PROFILE;
void [_m, _b];
const ESTIMATE = { ai: AI as AiProfile, basis: 'k3x9q2m7a1' };

let root: Root | null = null;
let host: HTMLElement | null = null;
let current: RecipeProfile | null | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

function mount(initial: RecipeProfile | null | undefined, props: { estimate?: () => Promise<{ ai: AiProfile; basis: string } | null>; online?: boolean } = {}): HTMLElement {
  current = initial;
  function Harness() {
    const [profile, setProfile] = useState(initial);
    current = profile;
    return <ProfileEditorSection profile={profile} onChange={setProfile} {...props} />;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Harness />));
  return host;
}

const changeSelect = (el: HTMLElement, label: string, value: string) => {
  const select = [...el.querySelectorAll('label')].find((l) => l.textContent === label)?.htmlFor;
  const node = select ? (el.querySelector(`#${CSS.escape(select)}`) as HTMLSelectElement) : null;
  if (!node) throw new Error(`no select ${label}`);
  act(() => {
    node.value = value;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const chip = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
const flush = () => act(async () => void (await Promise.resolve()));

describe('ProfileEditorSection', () => {
  it('shows every stored value', () => {
    const el = mount(AI_PROFILE);
    expect((el.querySelector('select') as HTMLSelectElement).value).toBe('2');
    expect((el.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('45');
    expect(chip(el, 'גלוטן').getAttribute('aria-pressed')).toBe('true');
    expect(chip(el, 'סויה').getAttribute('aria-pressed')).toBe('false');
    expect(chip(el, 'תנור').getAttribute('aria-pressed')).toBe('true');
    expect((el.querySelector('input[type="checkbox"]:checked') as HTMLInputElement | null)?.parentElement?.textContent).toContain('מתאים להקפאה');
    expect(el.querySelector('[data-testid="profile-clarity"]')?.textContent).toContain('4/5');
    expect(el.querySelector('[data-testid^="manual-"]')).toBeNull();
  });

  it('a recipe added by hand starts empty and unknown, with no manual marks', () => {
    const el = mount(null);
    expect((el.querySelector('select') as HTMLSelectElement).value).toBe('');
    expect((el.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('');
    expect(el.querySelectorAll('[aria-pressed="true"]').length).toBe(0);
    expect(current).toBeNull();
  });

  it('changing a field records it as manual, keeps the rest, and marks it in words', () => {
    const el = mount(AI_PROFILE);
    changeSelect(el, 'רמת קושי', '3');
    expect(current).toMatchObject({ difficulty: 3, manual: ['difficulty'], basis: 'k3x9q2m7a1', waitMin: 45 });
    expect(el.querySelector('[data-testid="manual-difficulty"]')?.textContent).toBe('עודכן ידנית');
    // A second change adds to the list, never repeats a field.
    changeSelect(el, 'רמת קושי', '1');
    changeSelect(el, 'חריפות', '3');
    expect(current?.manual).toEqual(['difficulty', 'spice']);
    expect(current).toMatchObject({ difficulty: 1, spice: 3 });
  });

  it('every hand-set field has "חזרה לערך של ה-AI"; it frees that field only, keeps the value and says it is recomputed next time', () => {
    const el = mount(AI_PROFILE);
    expect(el.querySelector('[data-testid^="reset-"]')).toBeNull();
    changeSelect(el, 'רמת קושי', '3');
    changeSelect(el, 'חריפות', '3');
    act(() => chip(el, 'שומשום').click());
    act(() => el.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click());
    expect(current?.manual).toEqual(['difficulty', 'spice', 'allergens', 'kidsCanHelp']);
    const resets = [...el.querySelectorAll<HTMLButtonElement>('[data-testid^="reset-"]')];
    expect(resets.map((b) => b.dataset.testid)).toEqual(['reset-difficulty', 'reset-spice', 'reset-kidsCanHelp', 'reset-allergens']);
    for (const b of resets) expect(b.textContent).toBe('חזרה לערך של ה-AI');

    act(() => el.querySelector<HTMLButtonElement>('[data-testid="reset-spice"]')?.click());
    expect(current?.manual).toEqual(['difficulty', 'allergens', 'kidsCanHelp']);
    // The value stays until the next AI estimate; the editor says so.
    expect(current?.spice).toBe(3);
    expect(el.querySelector('[data-testid="manual-spice"]')).toBeNull();
    expect(el.querySelector('[data-testid="reset-spice"]')).toBeNull();
    expect(el.querySelector('[data-testid="manual-difficulty"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="profile-reset-message"]')?.textContent).toContain('חריפות');
    expect(el.querySelector('[data-testid="profile-reset-message"]')?.textContent).toContain('יחושב מחדש בעדכון הבא');

    // Every other kind of field resets the same way.
    for (const f of ['difficulty', 'allergens', 'kidsCanHelp']) act(() => el.querySelector<HTMLButtonElement>(`[data-testid="reset-${f}"]`)?.click());
    expect(current?.manual).toEqual([]);
    expect(el.querySelector('[data-testid^="manual-"]')).toBeNull();
    expect(current).toMatchObject({ difficulty: 3, spice: 3, basis: 'k3x9q2m7a1' });
    expect(current?.allergens).toEqual(['gluten', 'eggs', 'sesame']);
  });

  it('after the reset the next AI estimate sets the field again, and a field still set by hand is kept', async () => {
    const estimate = vi.fn(async () => ({ ai: { ...AI, difficulty: 1 as const, spice: 0 as const }, basis: 'p9r2t7w4c6' }));
    const el = mount(AI_PROFILE, { estimate });
    changeSelect(el, 'רמת קושי', '3');
    changeSelect(el, 'חריפות', '3');
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="reset-difficulty"]')?.click());
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="profile-estimate"]')?.click());
    await flush();
    expect(current).toMatchObject({ difficulty: 1, spice: 3, manual: ['spice'], basis: 'p9r2t7w4c6' });
  });

  it('allergens and tools toggle in the fixed order, whatever order they are pressed in', () => {
    const el = mount(AI_PROFILE);
    act(() => chip(el, 'חלב').click());
    expect(current?.allergens).toEqual(['gluten', 'eggs', 'dairy']);
    act(() => chip(el, 'ביצים').click());
    expect(current?.allergens).toEqual(['gluten', 'dairy']);
    act(() => chip(el, 'שומשום').click());
    act(() => chip(el, 'גלוטן').click());
    expect(current?.allergens).toEqual(['dairy', 'sesame']);
    act(() => chip(el, 'מדחום מזון').click());
    act(() => chip(el, 'בלנדר').click());
    expect(current?.equipment).toEqual(['oven', 'blender', 'thermometer']);
    expect(current?.manual).toEqual(['allergens', 'equipment']);
  });

  it('every allergen can be switched on and off (a long list)', () => {
    const el = mount(null);
    for (const a of el.querySelectorAll<HTMLButtonElement>('[data-testid="profile-allergens"] button')) act(() => a.click());
    expect(current?.allergens).toHaveLength(11);
    for (const a of el.querySelectorAll<HTMLButtonElement>('[data-testid="profile-allergens"] button')) act(() => a.click());
    expect(current?.allergens).toEqual([]);
  });

  it('waiting minutes: digits only, empty is unknown, capped at a week', () => {
    const el = mount(AI_PROFILE);
    const input = el.querySelector('input[type="text"]') as HTMLInputElement;
    const type = (v: string) =>
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    type('600');
    expect(current?.waitMin).toBe(600);
    type('abc');
    expect(current?.waitMin).toBe(600);
    type('999999');
    expect(current?.waitMin).toBe(10_080);
    type('');
    expect(current?.waitMin).toBeNull();
    expect(current?.manual).toEqual(['waitMin']);
  });

  it('the checkboxes set yes or no by hand (a no is a value, not "unknown")', () => {
    const el = mount(AI_PROFILE);
    const kids = [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((i) => i.parentElement?.textContent?.includes('ילדים'));
    act(() => kids?.click());
    expect(current?.kidsCanHelp).toBe(true);
    act(() => kids?.click());
    expect(current?.kidsCanHelp).toBe(false);
    expect(current?.manual).toEqual(['kidsCanHelp']);
  });

  it('no AI button when there is no Worker', () => {
    expect(mount(null).querySelector('[data-testid="profile-estimate"]')).toBeNull();
  });

  it('the AI button fills the form from the estimate and says it is saved with the recipe', async () => {
    const estimate = vi.fn(async () => ESTIMATE);
    const el = mount(null, { estimate });
    await act(async () => (el.querySelector('[data-testid="profile-estimate"]') as HTMLButtonElement).click());
    await flush();
    expect(estimate).toHaveBeenCalledTimes(1);
    expect(current).toEqual(AI_PROFILE);
    expect(el.querySelector('[data-testid="profile-estimate-message"]')?.textContent).toContain('יישמרו כשתשמרו את המתכון');
  });

  it('the estimate never overwrites what was set by hand, even while the AI was working', async () => {
    let answer: (v: typeof ESTIMATE) => void = () => {};
    const estimate = vi.fn(() => new Promise<typeof ESTIMATE>((r) => (answer = r)));
    const el = mount(null, { estimate });
    act(() => (el.querySelector('[data-testid="profile-estimate"]') as HTMLButtonElement).click());
    changeSelect(el, 'רמת קושי', '3');
    await act(async () => answer(ESTIMATE));
    await flush();
    expect(current).toMatchObject({ difficulty: 3, manual: ['difficulty'], waitMin: 45, allergens: ['gluten', 'eggs'], basis: 'k3x9q2m7a1' });
  });

  it('a refused estimate shows the Worker\'s reason and changes nothing', async () => {
    const estimate = vi.fn(async () => Promise.reject(new ImportError('daily_limit_exceeded', 429, 'x')));
    const el = mount(AI_PROFILE, { estimate });
    await act(async () => (el.querySelector('[data-testid="profile-estimate"]') as HTMLButtonElement).click());
    await flush();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('מכסת ה-AI היומית');
    expect(current).toEqual(AI_PROFILE);
  });

  it('nothing to rate says so; offline disables the button', async () => {
    const el = mount(null, { estimate: async () => null });
    await act(async () => (el.querySelector('[data-testid="profile-estimate"]') as HTMLButtonElement).click());
    await flush();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('אין ממה לחשב');
    const off = mount(null, { estimate: async () => ESTIMATE, online: false });
    expect((off.querySelector('[data-testid="profile-estimate"]') as HTMLButtonElement).disabled).toBe(true);
    expect(off.textContent).toContain('אין חיבור לרשת');
  });
});
