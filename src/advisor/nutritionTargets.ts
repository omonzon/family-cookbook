import { NUTRITION_DISCLAIMER } from '../calc/nutrition';
import { normalizeText } from '../model/normalize';

/** The example shown in the advisor's "what do you feel like" box: a reasonable daily target (N3). */
export const NUTRITION_TARGET_EXAMPLE = 'הרכב לי תפריט יומי: 120 גר׳ חלבון, עד 1800 קלוריות';

export const NUTRITION_TARGET_HINT = `אפשר לחפש לפי רעיון (למשל: משהו חם לשבת בחורף) או לבקש הרכבת תפריט לפי יעד תזונתי, למשל: ${NUTRITION_TARGET_EXAMPLE}`;

/** The line shown under that box and under answers to nutrition questions. */
export const NUTRITION_TARGET_DISCLAIMER = NUTRITION_DISCLAIMER;

// Written like the text it is matched against: normalizeText maps final letters (חלבון -> חלבונ).
const NUTRITION_QUERY_RE = new RegExp(['קלוריות', 'חלבון', 'פחמימות', 'שומן', 'תפריט', 'דיאט'].map((w) => normalizeText(w)).join('|'));

/** Does the question ask about calories, macros, a menu or a diet? */
export function isNutritionQuestion(question: string): boolean {
  return NUTRITION_QUERY_RE.test(normalizeText(question));
}
