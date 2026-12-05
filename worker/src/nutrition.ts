import type { Env } from './env';
import { HttpError } from './errors';
import { stripStrings } from './advise';
import { generateJson, type GeminiDeps } from './gemini';
import { NUTRITION_PROMPT, nutritionParts, nutritionResponseSchema } from './prompt';
import { cleanNutrition, withoutExtras, type NutritionRequest, type NutritionResponse } from '../../src/model/nutritionSchema';

// "חשב מחדש": the whole dish's nutrition from the ingredient list. Read-only like the advisor:
// nothing is written here (the app saves the values, as an editor). The caller has already been
// checked as an owner or editor, rate limited and counted against the daily AI quota (app.ts).

export async function nutrition(req: NutritionRequest, env: Env, deps: GeminiDeps): Promise<NutritionResponse> {
  // Every text string loses emails and phone numbers before it can reach the AI (PLAN.md §5).
  const data = stripStrings({ servings: req.servings, ingredients: req.ingredients });
  const raw = await generateJson(env, deps, { system: NUTRITION_PROMPT, parts: nutritionParts(data), schema: nutritionResponseSchema() });
  // The last gate on the Worker: numbers only, clamped into what the Rules accept. The client checks again.
  const values = cleanNutrition(raw);
  if (!values) throw new HttpError(502, 'ai_bad_output', 'The AI returned something unexpected');
  // The extras go only to an app that asked for them: an older app's response schema is strict.
  return { nutrition: req.extras ? values : withoutExtras(values) };
}
