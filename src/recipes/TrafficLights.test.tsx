import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecipeNutrition } from '../model/recipe';
import { TrafficLights } from './TrafficLights';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A whole kugel: 2 kg cooked, 8 servings. Per 100 g: fat 20 (red), saturated 1 (green), sugars 10 (amber),
// salt 0.5 (amber); per serving 50 / 2.5 / 25 / 1.25 g.
const WHOLE: RecipeNutrition = {
  calories: 3600,
  proteinG: 90,
  carbsG: 300,
  fatG: 400,
  sugarG: 200,
  satFatG: 20,
  sodiumMg: 4000,
  weightG: 2000,
  ingredientsFingerprint: 'תפוחי אדמה:-:6',
  source: 'ai',
};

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
const row = (el: HTMLElement, k: string) => el.querySelector(`[data-testid="light-${k}"]`);

describe('TrafficLights', () => {
  it('shows each nutrient per serving with a colour dot and a word', () => {
    const el = render(<TrafficLights nutrition={WHOLE} servings={8} />);
    expect(row(el, 'fat')?.getAttribute('data-light')).toBe('red');
    expect(row(el, 'fat')?.textContent).toBe('שומן50 ג׳ למנה· גבוה');
    expect(row(el, 'satFat')?.getAttribute('data-light')).toBe('green');
    expect(row(el, 'satFat')?.textContent).toContain('שומן רווי');
    expect(row(el, 'satFat')?.textContent).toContain('· נמוך');
    expect(row(el, 'sugar')?.getAttribute('data-light')).toBe('amber');
    expect(row(el, 'sugar')?.textContent).toContain('סוכרים');
    expect(row(el, 'sugar')?.textContent).toContain('· בינוני');
    expect(row(el, 'salt')?.textContent).toContain('1.25 ג׳ למנה');
    expect(el.querySelector('[data-testid="lights-basis"]')?.textContent).toContain('100 גרם');
    // Colour is never the only signal: the dots are decoration, the word is in the text.
    expect(el.querySelectorAll('li [aria-hidden="true"]').length).toBe(4);
  });

  it('is hidden when none of the extras is known (a local estimate, an older save)', () => {
    const { sugarG: _s, satFatG: _f, sodiumMg: _n, weightG: _w, ...plain } = WHOLE;
    void [_s, _f, _n, _w];
    expect(render(<TrafficLights nutrition={plain} servings={8} />).innerHTML).toBe('');
  });

  it('without the cooked weight there is an amount per serving but no colour or basis note', () => {
    const { weightG: _w, ...noWeight } = WHOLE;
    void _w;
    const el = render(<TrafficLights nutrition={noWeight} servings={8} />);
    expect(row(el, 'fat')?.getAttribute('data-light')).toBe('unknown');
    expect(row(el, 'fat')?.textContent).toContain('50 ג׳ למנה');
    expect(row(el, 'fat')?.textContent).not.toContain('גבוה');
    expect(el.querySelector('[data-testid="lights-basis"]')).toBeNull();
  });

  it('without servings it shows the colours and the per 100 g amount, not a per-serving amount', () => {
    const el = render(<TrafficLights nutrition={WHOLE} servings={null} />);
    expect(row(el, 'fat')?.textContent).toContain('20 ג׳ ל-100 ג׳');
    expect(row(el, 'fat')?.textContent).toContain('· גבוה');
  });

  it('one missing nutrient leaves only its own row out', () => {
    const { sodiumMg: _n, ...noSalt } = WHOLE;
    void _n;
    const el = render(<TrafficLights nutrition={noSalt} servings={8} />);
    expect(row(el, 'salt')).toBeNull();
    expect(row(el, 'fat')).not.toBeNull();
  });
});
