import { describe, expect, it } from 'vitest';
import { NUTRITION_TARGET_EXAMPLE, NUTRITION_TARGET_HINT, isNutritionQuestion } from './nutritionTargets';

describe('the advisor nutrition-target example (N3)', () => {
  it('is a reasonable daily target, not the old extreme one', () => {
    expect(NUTRITION_TARGET_EXAMPLE).toContain('120 גר׳ חלבון, עד 1800 קלוריות');
    expect(NUTRITION_TARGET_EXAMPLE).not.toContain('250');
    expect(NUTRITION_TARGET_EXAMPLE).not.toContain('1500');
    expect(NUTRITION_TARGET_HINT).toContain(NUTRITION_TARGET_EXAMPLE);
    expect(NUTRITION_TARGET_HINT).not.toContain('250');
    expect(NUTRITION_TARGET_HINT).not.toContain('1500');
  });
});

describe('isNutritionQuestion', () => {
  it('recognises nutrition words, including those ending in a final letter (חלבון, שומן)', () => {
    for (const q of ['הרכב לי תפריט יומי: 120 גר׳ חלבון, עד 1800 קלוריות', 'מה עם חלבון?', 'מנה דלת שומן', 'פחמימות בארוחת ערב', 'דיאטה לקיץ', 'תפריט שבועי']) {
      expect(isNutritionQuestion(q)).toBe(true);
    }
  });
  it('is false for a cooking idea, an empty question and a very long unrelated one', () => {
    expect(isNutritionQuestion('משהו חם לשבת בחורף')).toBe(false);
    expect(isNutritionQuestion('')).toBe(false);
    expect(isNutritionQuestion('א'.repeat(4000))).toBe(false);
  });
});
