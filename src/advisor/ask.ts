import { ADVISE_LIMITS, type AdviseRequest } from '../model/adviseSchema';
import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { toAdaptRecipe } from './summaries';

// "שאל על המתכון": a question about the recipe that is open. The suggested prompts turn into a
// plain question; the request carries the recipe's content only (toAdaptRecipe: no person, no
// story), exactly the privacy scope of "adapt". Nothing is kept beyond the open sheet.

export type AskSuggestion = 'missing' | 'lighter' | 'simpler' | 'whatIs';

export const ASK_SUGGESTIONS: readonly { id: AskSuggestion; label: string }[] = [
  { id: 'missing', label: 'אין לי ___, במה להחליף?' },
  { id: 'lighter', label: 'גרסה קלה יותר' },
  { id: 'simpler', label: 'פשט את השלבים' },
  { id: 'whatIs', label: 'מה זה ___?' },
];

const clip = (s: string) => s.trim().slice(0, ADVISE_LIMITS.askQuestion);

/** The question a suggestion stands for. `fill` is the ingredient (missing) or the term (whatIs). */
export function askQuestionOf(kind: AskSuggestion, fill = ''): string {
  const f = fill.trim();
  switch (kind) {
    case 'missing':
      return f ? clip(`אין לי ${f}, במה להחליף?`) : '';
    case 'whatIs':
      return f ? clip(`מה זה ${f}?`) : '';
    case 'lighter':
      return 'איך מכינים גרסה קלה יותר של המתכון הזה?';
    case 'simpler':
      return 'אפשר לפשט את השלבים של המתכון הזה?';
  }
}

/** The recipe's ingredient names, once each, in the recipe's order (for "אין לי ___"). */
export function ingredientNames(r: Recipe): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of r.ingredientGroups) {
    for (const i of g.items) {
      const name = i.name.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
  }
  return out;
}

/** A tag id's label from the family's lists (the same lookup as the advisor's; unknown ids give nothing). */
export function tagLabelFrom(options: Pick<OptionLists, 'course' | 'mainIngredient' | 'cuisine' | 'diet' | 'occasion'>): (id: string) => string | null {
  const lists: readonly (readonly OptionItem[])[] = [options.course, options.mainIngredient, options.cuisine, options.diet, options.occasion];
  return (id) => {
    for (const l of lists) {
      const hit = l.find((i) => i.id === id);
      if (hit) return hit.label;
    }
    return null;
  };
}

export function buildAskRequest(familyId: string, recipe: Recipe, question: string, options: OptionLists): AdviseRequest {
  return { familyId, mode: 'ask', question: clip(question), recipe: toAdaptRecipe(recipe, options.unit, tagLabelFrom(options)) };
}
