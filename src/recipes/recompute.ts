import { buildIngredientsFingerprint } from '../calc/nutrition';
import { dataErrorMessage } from '../auth/errors';
import { looksLikeGeminiKey } from '../ai/aiKeyFormat';
import { getAiKeyConfig } from '../ai/keyStore';
import { ImportError, call, type ImportDeps } from '../import/api';
import { NUTRITION_LIMITS, NutritionRequestSchema, NutritionResponseSchema, type NutritionRequest, type NutritionValues } from '../model/nutritionSchema';
import type { OptionItem } from '../model/options';
import { LIMITS, type Recipe, type RecipeNutrition } from '../model/recipe';
import { stripPersonalData } from '../model/privacy';

// "חשב מחדש": the AI works out the whole dish's nutrition from the recipe's ingredient list, and
// the values are saved as a normal recipe save (an editor's, version + 1). The pieces are kept
// apart so each can be tested: the request that leaves the device, the value that is saved, and the
// run that ties them together (including what happens when the recipe changes while the AI works).

/** The control is for people who can save (editors and owners), on a live recipe, where the Worker exists. */
export function canRecompute(o: { canEdit: boolean; inTrash: boolean; workerConfigured: boolean }): boolean {
  return o.canEdit && !o.inTrash && o.workerConfigured;
}

const clip = (s: string, max: number) => stripPersonalData(s.trim()).trim().slice(0, max).trim();

/**
 * The request: the named, non-optional ingredients as name, quantity and unit LABEL (a unit id means
 * nothing outside this book), plus the number of servings. No notes, group titles, story or person.
 * Null when there is nothing to compute from.
 */
export function buildNutritionRequest(familyId: string, recipe: Pick<Recipe, 'ingredientGroups' | 'servings'>, units: readonly OptionItem[]): NutritionRequest | null {
  const ingredients: NutritionRequest['ingredients'] = [];
  for (const g of recipe.ingredientGroups) {
    for (const it of g.items) {
      if (it.optional) continue;
      const name = clip(it.name, NUTRITION_LIMITS.name);
      if (!name) continue;
      const label = it.unitId ? (units.find((u) => u.id === it.unitId)?.label ?? '') : '';
      ingredients.push({ name, qty: it.qty, unit: clip(label, NUTRITION_LIMITS.unit) });
    }
  }
  if (ingredients.length === 0) return null;
  const servings = recipe.servings !== null && Number.isInteger(recipe.servings) && recipe.servings >= 1 && recipe.servings <= LIMITS.servings ? recipe.servings : null;
  return { familyId, servings, ingredients: ingredients.slice(0, NUTRITION_LIMITS.ingredients), extras: true };
}

/**
 * What is saved: an AI estimate for the ingredients as they are now. `stale` is simply not there, and
 * fiber and the extras (sugar, saturated fat, sodium, cooked weight) only when the AI gave them.
 */
export function recomputedNutrition(recipe: Pick<Recipe, 'ingredientGroups'>, values: NutritionValues): RecipeNutrition {
  const opt = (key: 'fiberG' | 'sugarG' | 'satFatG' | 'sodiumMg' | 'weightG') => {
    const v = values[key];
    return v !== null && v !== undefined ? { [key]: v } : {};
  };
  return {
    calories: values.calories,
    proteinG: values.proteinG,
    carbsG: values.carbsG,
    fatG: values.fatG,
    ...opt('fiberG'),
    ...opt('sugarG'),
    ...opt('satFatG'),
    ...opt('sodiumMg'),
    ...opt('weightG'),
    ingredientsFingerprint: buildIngredientsFingerprint(recipe.ingredientGroups),
    source: 'ai',
  };
}

/** One call to the Worker. The answer is checked with the shared schema; anything else is `ai_bad_output`. */
export async function requestNutrition(deps: ImportDeps, req: NutritionRequest): Promise<NutritionValues> {
  const parsed = NutritionRequestSchema.safeParse(req);
  if (!parsed.success) throw new ImportError('bad_request', 400, 'invalid request');
  const body = await call(deps, '/ai/nutrition', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
  const res = NutritionResponseSchema.safeParse(body);
  if (!res.success) throw new ImportError('ai_bad_output', 502, 'bad response');
  return res.data.nutrition;
}

export interface RecomputeDeps {
  call: (req: NutritionRequest) => Promise<NutritionValues>;
  /** The freshest copy of the recipe (the AI takes seconds; someone may have saved meanwhile). */
  latest: () => Recipe;
  save: (recipe: Recipe, nutrition: RecipeNutrition) => Promise<void>;
}

/**
 * Ask, then save on the newest copy. 'changed': the ingredients (or the trash state) changed while
 * the AI worked, so its numbers may not fit any more and nothing was saved. 'nothing': no named
 * ingredients, nothing was asked. Failures reject with the Worker's or Firestore's error.
 */
export async function runRecompute(deps: RecomputeDeps, familyId: string, recipe: Recipe, units: readonly OptionItem[]): Promise<'saved' | 'changed' | 'nothing'> {
  const req = buildNutritionRequest(familyId, recipe, units);
  if (!req) return 'nothing';
  const asked = buildIngredientsFingerprint(recipe.ingredientGroups);
  const values = await deps.call(req);
  const now = deps.latest();
  if (now.id !== recipe.id || now.deletedAt !== null || buildIngredientsFingerprint(now.ingredientGroups) !== asked) return 'changed';
  await deps.save(now, recomputedNutrition(now, values));
  return 'saved';
}

/** What the card needs to show the control; absent for people who cannot save. */
export interface RecomputeUi {
  online: boolean;
  busy: boolean;
  /** A message to show (Hebrew), from the last try. */
  error: string | null;
  /** The last try saved new values. */
  done: boolean;
  onRecompute: () => void;
}

export const RECOMPUTE_CHANGED_MESSAGE = 'המרכיבים השתנו בזמן החישוב, אז הערכים לא נשמרו. אפשר ללחוץ שוב על ״חשב מחדש״.';
export const NOTHING_TO_COMPUTE_MESSAGE = 'אין במתכון מרכיבים עם שם, אז אין ממה לחשב.';
export const DAILY_LIMIT_MESSAGE = 'הגעתם למכסת ה-AI היומית למשתמש. נסו שוב מחר או הגדירו מפתח Gemini אישי בהגדרות החשבון.';

/** Hebrew for a failed try: the Worker's codes first, then a failed save (the app's data errors). */
export function nutritionErrorMessage(e: unknown): string {
  if (!(e instanceof ImportError)) return dataErrorMessage(e);
  const wait = e.retryAfterSec;
  const inSec = wait ? ` בעוד ${wait} שניות` : ' בעוד כמה דקות';
  const personalKey = getAiKeyConfig().geminiKey.trim();
  const personal = personalKey.length > 0 && looksLikeGeminiKey(personalKey);
  let text: string;
  switch (e.code) {
    case 'daily_limit_exceeded':
      text = DAILY_LIMIT_MESSAGE;
      break;
    case 'ai_quota':
      text = personal
        ? `המכסה של מפתח ה-Gemini האישי שלכם נגמרה לעכשיו. אפשר לנסות שוב${inSec}.`
        : `המכסה החינמית של ה-AI נגמרה לעכשיו. אפשר לנסות שוב${inSec}.`;
      break;
    case 'ai_busy':
      text = `שירות ה-AI של Google עמוס כרגע. זה בדרך כלל עובר תוך כמה דקות, אפשר לנסות שוב${inSec}.`;
      break;
    case 'rate_limited':
      text = `יותר מדי בקשות ל-AI ברצף. אפשר לנסות שוב${inSec}.`;
      break;
    case 'ai_key_rejected':
      text = 'Google דחתה את מפתח ה-Gemini האישי שלכם. כדאי לבדוק את המפתח בהגדרות (או להסיר אותו ולהשתמש במפתח של המשפחה).';
      break;
    case 'ai_model_unavailable':
      text = 'המודל שנבחר למפתח האישי לא זמין יותר בחשבון הזה. אפשר להריץ שוב את בדיקת המפתח בהגדרות.';
      break;
    case 'upstream_timeout':
      text = 'ה-AI לא הספיק לענות בזמן. אפשר לנסות שוב בעוד רגע.';
      break;
    case 'ai_unavailable':
      text = 'חישוב בעזרת AI לא זמין כרגע. אפשר לנסות שוב מאוחר יותר.';
      break;
    case 'ai_bad_output':
    case 'ai_blocked':
      text = 'לא הצלחנו לקבל חישוב מסודר מה-AI. אפשר לנסות שוב.';
      break;
    case 'forbidden':
      text = 'רק מי שעורך את הספר יכול לחשב מחדש את הערכים התזונתיים.';
      break;
    case 'unauthenticated':
    case 'email_unverified':
      text = 'צריך להתחבר מחדש כדי לחשב.';
      break;
    case 'network':
      text = 'אין חיבור לרשת. חישוב מחדש צריך חיבור.';
      break;
    case 'bad_request':
    case 'payload_too_large':
      text = 'לא ניתן לחשב מהמרכיבים שבמתכון. אפשר לקצר את רשימת המרכיבים ולנסות שוב.';
      break;
    case 'upstream':
      text = 'שירות ה-AI החזיר שגיאה זמנית. אפשר לנסות שוב בעוד רגע.';
      break;
    default:
      return dataErrorMessage(e);
  }
  return e.requestId ? `${text} (מזהה לבירור: ${e.requestId})` : text;
}
