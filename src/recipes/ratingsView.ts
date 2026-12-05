import { scaleMinutes } from '../calc';
import {
  ALLERGEN_LABELS,
  ALLERGENS,
  DIFFICULTY_LABELS,
  EQUIPMENT,
  EQUIPMENT_LABELS,
  SPICE_LABELS,
  isProfileStale,
  type RecipeProfile,
} from '../model/profile';
import type { RecipeContent } from '../model/recipe';

// What the recipe page shows of a recipe's ratings (src/model/profile.ts): the badge row near the times.
// Pure, so the rules of "what is shown and what is hidden" are testable apart from the markup. Unknown
// (null) values are never shown, and "no allergens listed" is never shown as "safe": an empty list means
// the AI found none, not that there are none.

type Viewed = Pick<RecipeContent, 'prepMin' | 'cookMin' | 'profile' | 'ingredientGroups' | 'steps' | 'servings'>;

export interface ProfileBadges {
  difficulty: { level: 1 | 2 | 3; label: string; hint: string } | null;
  /** prep + cook (scaled like the times beside it), or null when neither is known. */
  totalMin: number | null;
  /** Passive waiting (marinating, rising, chilling), shown apart from the total; null when 0 or unknown. */
  waitMin: number | null;
  kidsCanHelp: boolean;
  spice: { level: 0 | 1 | 2 | 3; label: string } | null;
  freezable: boolean;
  /** Hebrew labels, in the app's fixed order. */
  allergens: string[];
  equipment: string[];
}

/** The badges of a recipe, or null when it has no profile or the profile has nothing worth showing. */
export function profileBadges(recipe: Viewed, factor = 1): ProfileBadges | null {
  const p = recipe.profile;
  if (!p) return null;
  const prep = scaleMinutes(recipe.prepMin, factor, 'prep');
  const cook = scaleMinutes(recipe.cookMin, factor, 'cook');
  const badges: ProfileBadges = {
    difficulty: p.difficulty === null ? null : { level: p.difficulty, ...DIFFICULTY_LABELS[p.difficulty] },
    totalMin: prep === null && cook === null ? null : (prep ?? 0) + (cook ?? 0),
    waitMin: p.waitMin !== null && p.waitMin > 0 ? p.waitMin : null,
    kidsCanHelp: p.kidsCanHelp === true,
    spice: p.spice !== null && p.spice > 0 ? { level: p.spice, label: SPICE_LABELS[p.spice] } : null,
    freezable: p.freezable === true,
    allergens: ALLERGENS.filter((a) => p.allergens.includes(a)).map((a) => ALLERGEN_LABELS[a]),
    equipment: EQUIPMENT.filter((e) => p.equipment.includes(e)).map((e) => EQUIPMENT_LABELS[e]),
  };
  const any = badges.difficulty || badges.waitMin !== null || badges.kidsCanHelp || badges.spice || badges.freezable || badges.allergens.length > 0 || badges.equipment.length > 0;
  return any ? badges : null;
}

/** Where the numbers came from, in words: all by the AI, partly by hand, or all by hand. */
export function profileOrigin(p: RecipeProfile): 'ai' | 'mixed' | 'manual' {
  if (p.basis === null) return 'manual';
  return p.manual.length > 0 ? 'mixed' : 'ai';
}

export const PROFILE_ORIGIN_TEXT = {
  ai: 'חושב ע״י AI',
  mixed: 'חושב ע״י AI, חלק מהשדות עודכנו ידנית',
  manual: 'הוזן ידנית',
} as const;

export const PROFILE_STALE_TEXT = 'המדדים לא מעודכנים אחרי שינוי במתכון';

/** Whether the ratings may be out of date for the recipe as it is now. */
export const profileIsStale = (recipe: Viewed): boolean => isProfileStale(recipe);
