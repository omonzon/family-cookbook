import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_PROFILE, profileBasis, type RecipeProfile } from '../model/profile';
import { EMPTY_CONTENT, type RecipeContent } from '../model/recipe';
import { RecipeBadges } from './RecipeBadges';
import type { RecomputeUi } from './recompute';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: RecipeContent = {
  ...EMPTY_CONTENT,
  title: 'מג׳דרה של סבתא זהבה',
  servings: 6,
  prepMin: 15,
  cookMin: 45,
  ingredientGroups: [{ id: 'gZ4m9Qx2Lp7Z', title: '', items: [{ id: 'iZ4m9Qx2Lp7Z', qty: 2, unitId: null, name: 'עדשים', note: '' }] }],
  steps: [{ id: 'sZ4m9Qx2Lp7Z', text: 'מבשלים את העדשים.', timerSec: null, imageId: null }],
};
const rated = (over: Partial<RecipeProfile> = {}): RecipeContent => ({
  ...base,
  profile: { ...EMPTY_PROFILE, difficulty: 1, kidsCanHelp: true, waitMin: 120, spice: 2, freezable: true, allergens: ['eggs', 'gluten'], equipment: ['oven'], basis: profileBasis(base), ...over },
});
const ui = (over: Partial<RecomputeUi> = {}): RecomputeUi => ({ online: true, busy: false, error: null, done: false, onRecompute: vi.fn(), ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});
function render(node: React.ReactNode): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}
const text = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

describe('RecipeBadges', () => {
  it('shows nothing for a recipe without ratings to a viewer (no button, no note)', () => {
    expect(render(<RecipeBadges recipe={base} />).innerHTML).toBe('');
  });

  it('an editor of a recipe without ratings gets "חשב דירוג", with no badges and no origin line', () => {
    const recompute = ui();
    const el = render(<RecipeBadges recipe={base} recompute={recompute} />);
    const button = el.querySelector<HTMLButtonElement>('[data-testid="ratings-recompute"]');
    expect(button?.textContent).toBe('חשב דירוג');
    expect(text(el, 'ratings-missing')).toContain('אין עדיין מדדים');
    expect(el.querySelector('[data-testid="badge-origin"]')).toBeNull();
    expect(el.querySelector('[data-testid="ratings-stale"]')).toBeNull();
    act(() => button?.click());
    expect(recompute.onRecompute).toHaveBeenCalledTimes(1);
  });

  it('a stored profile with nothing worth showing also offers "חשב דירוג"; out-of-date ratings offer "עדכן דירוג"', () => {
    const empty = render(<RecipeBadges recipe={rated({ difficulty: null, kidsCanHelp: false, waitMin: 0, spice: 0, freezable: null, allergens: [], equipment: [] })} recompute={ui()} />);
    expect(text(empty, 'ratings-recompute')).toBe('חשב דירוג');
    const stale = render(<RecipeBadges recipe={{ ...rated(), servings: 12 }} recompute={ui()} />);
    expect(text(stale, 'ratings-recompute')).toBe('עדכן דירוג');
    // Fresh ratings: no button at all.
    expect(render(<RecipeBadges recipe={rated()} recompute={ui()} />).querySelector('[data-testid="ratings-recompute"]')).toBeNull();
  });

  it('a recipe without ratings: busy, offline, AI-busy / quota / rate-limit errors and the done note', () => {
    const busy = render(<RecipeBadges recipe={base} recompute={ui({ busy: true })} />);
    expect(busy.querySelector<HTMLButtonElement>('[data-testid="ratings-recompute"]')?.disabled).toBe(true);
    expect(text(busy, 'ratings-recompute-busy')).toBe('מחשבים…');
    const offline = render(<RecipeBadges recipe={base} recompute={ui({ online: false })} />);
    expect(offline.querySelector<HTMLButtonElement>('[data-testid="ratings-recompute"]')?.disabled).toBe(true);
    expect(text(offline, 'ratings-recompute-offline')).toContain('אין חיבור לרשת');
    for (const message of ['שירות ה-AI של Google עמוס כרגע. אפשר לנסות שוב בעוד כמה דקות.', 'המכסה החינמית של ה-AI נגמרה לעכשיו.', 'יותר מדי בקשות ל-AI ברצף.']) {
      expect(render(<RecipeBadges recipe={base} recompute={ui({ error: message })} />).querySelector('[role="alert"]')?.textContent).toBe(message);
    }
  });

  it('shows every known badge in words: difficulty with its hint, times, kids, spice, freezer, allergens, tools', () => {
    const el = render(<RecipeBadges recipe={rated()} />);
    expect(text(el, 'badge-difficulty')).toContain('רמת קושי: קל');
    expect(text(el, 'badge-difficulty')).toContain('מתאים לילדים בליווי מבוגר');
    expect(text(el, 'badge-total')).toBe('סה״כ שעה');
    expect(text(el, 'badge-wait')).toBe('המתנה 2 שע׳');
    expect(text(el, 'badge-kids')).toBe('ילדים יכולים לעזור');
    expect(text(el, 'badge-spice')).toBe('חריפות: חריף');
    expect(text(el, 'badge-freezable')).toBe('מתאים להקפאה');
    expect(text(el, 'badge-allergens')).toContain('מכיל: גלוטן, ביצים');
    expect(text(el, 'badge-allergens')).toContain('ה-AI עלול לטעות, בדקו אלרגנים בעצמכם');
    expect(text(el, 'badge-equipment')).toContain('תנור');
    expect(text(el, 'badge-origin')).toBe('חושב ע״י AI');
    expect(el.querySelector('[data-testid="ratings-stale"]')).toBeNull();
    // A viewer gets no button.
    expect(el.querySelector('button')).toBeNull();
  });

  it('hides unknown values and a no: only what is known appears', () => {
    const el = render(<RecipeBadges recipe={rated({ difficulty: null, kidsCanHelp: false, waitMin: 0, spice: 0, freezable: null, allergens: [], equipment: [] })} recompute={undefined} />);
    expect(el.innerHTML).toBe('');
    const some = render(<RecipeBadges recipe={rated({ difficulty: null, kidsCanHelp: false, waitMin: 0, spice: 0, freezable: null, allergens: ['sesame'], equipment: [] })} />);
    expect(some.querySelector('[data-testid="badge-difficulty"]')).toBeNull();
    expect(some.querySelector('[data-testid="badge-kids"]')).toBeNull();
    expect(some.querySelector('[data-testid="badge-wait"]')).toBeNull();
    expect(some.querySelector('[data-testid="badge-spice"]')).toBeNull();
    expect(text(some, 'badge-allergens')).toContain('שומשום');
  });

  it('waiting is shown apart from the total time', () => {
    const el = render(<RecipeBadges recipe={rated({ waitMin: 600 })} />);
    expect(text(el, 'badge-total')).toBe('סה״כ שעה');
    expect(text(el, 'badge-wait')).toBe('המתנה 10 שע׳');
  });

  it('scales the total time with the servings factor', () => {
    const el = render(<RecipeBadges recipe={rated()} factor={2} />);
    // prep 15 × 2 + cook 45 × 1.5 (rounded) = 30 + 68
    expect(text(el, 'badge-total')).toBe('סה״כ שעה ו-38 דק׳');
  });

  it('marks ratings that may be out of date, and an editor can recompute', () => {
    const recompute = ui();
    const edited = { ...rated(), servings: 12 };
    const el = render(<RecipeBadges recipe={edited} recompute={recompute} />);
    expect(text(el, 'ratings-stale')).toBe('המדדים לא מעודכנים אחרי שינוי במתכון');
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="ratings-recompute"]')?.click());
    expect(recompute.onRecompute).toHaveBeenCalledTimes(1);
    // A viewer sees the marker but no button.
    const v = render(<RecipeBadges recipe={edited} />);
    expect(text(v, 'ratings-stale')).toBe('המדדים לא מעודכנים אחרי שינוי במתכון');
    expect(v.querySelector('button')).toBeNull();
  });

  it('says when some values were set by hand, or all of them', () => {
    expect(text(render(<RecipeBadges recipe={rated({ manual: ['difficulty'] })} />), 'badge-origin')).toBe('חושב ע״י AI, חלק מהשדות עודכנו ידנית');
    expect(text(render(<RecipeBadges recipe={rated({ manual: ['difficulty'], basis: null })} />), 'badge-origin')).toBe('הוזן ידנית');
  });

  it('busy, offline and error states of the recompute', () => {
    const edited = { ...rated(), servings: 12 };
    const busy = render(<RecipeBadges recipe={edited} recompute={ui({ busy: true })} />);
    expect(busy.querySelector<HTMLButtonElement>('[data-testid="ratings-recompute"]')?.disabled).toBe(true);
    expect(busy.querySelector('[data-testid="ratings-recompute-busy"]')).not.toBeNull();
    const offline = render(<RecipeBadges recipe={edited} recompute={ui({ online: false })} />);
    expect(offline.querySelector<HTMLButtonElement>('[data-testid="ratings-recompute"]')?.disabled).toBe(true);
    expect(text(offline, 'ratings-recompute-offline')).toContain('אין חיבור לרשת');
    const failed = render(<RecipeBadges recipe={edited} recompute={ui({ error: 'שירות ה-AI עמוס' })} />);
    expect(failed.querySelector('[role="alert"]')?.textContent).toBe('שירות ה-AI עמוס');
  });
});
