import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, type RecipeContent } from '../model/recipe';
import { safetyHints } from './safety';

// Phase 8a item 3: on the AI review screens, a reminder next to temperatures and allergens.
const content = (names: string[], steps: string[]): RecipeContent => ({
  ...EMPTY_CONTENT,
  title: 'עוגת שקדים',
  ingredientGroups: [{ id: 'gA1b2C3d4E5f', title: '', items: names.map((name, i) => ({ id: `iQ${i}w2E4rT6y`, qty: 1, unitId: null, name, note: '' })) }],
  steps: steps.map((text, i) => ({ id: `sL${i}k8Jh6Gf4`, text, timerSec: null, imageId: null })),
});

describe('safety hints', () => {
  it('finds temperatures in Celsius, Fahrenheit and Hebrew wording', () => {
    const h = safetyHints(content(['קמח'], ['אופים 35 דקות ב-180 מעלות', 'Bake at 350°F until golden', 'מחממים תנור ל־200°']));
    expect(h.temperatures).toEqual(['180 מעלות', '350°F', '200°']);
  });
  it('names common allergens once each, by group', () => {
    const h = safetyHints(content(['2 ביצים', 'חמאה רכה', 'קמח לבן', 'שקדים טחונים', 'טחינה גולמית', 'מלח'], ['מערבבים']));
    expect(h.allergens).toEqual(['ביצים', 'חלב', 'גלוטן', 'אגוזים', 'שומשום']);
  });
  it('nothing to say for a plain salad', () => {
    expect(safetyHints(content(['עגבנייה', 'מלפפון', 'שמן זית'], ['קוצצים ומתבלים']))).toEqual({ temperatures: [], allergens: [] });
  });
  it('a number of minutes or a phone-like run is not a temperature', () => {
    expect(safetyHints(content(['קמח'], ['מבשלים 45 דקות', 'בשלב 3 מוסיפים 180 גרם סוכר'])).temperatures).toEqual([]);
  });
});
