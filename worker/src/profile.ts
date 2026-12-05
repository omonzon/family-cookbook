import type { Env } from './env';
import { HttpError } from './errors';
import { stripStrings } from './advise';
import { generateJson, type GeminiDeps } from './gemini';
import { PROFILE_PROMPT, profileJsonSchema, profileParts } from './prompt';
import { cleanAiProfile } from '../../src/model/importSchema';
import type { ProfileRequest, ProfileResponse } from '../../src/model/profileSchema';

// POST /ai/profile: the ratings (difficulty, spice, waiting, allergens, equipment, clarity) of a recipe
// that is already saved. Read-only like "חשב מחדש": nothing is written here (the app merges the answer
// over the fields a person set by hand, mergeAiProfile, and saves it as an editor). The caller has already
// been checked as an owner or editor, rate limited and counted against the daily AI quota (app.ts).

export async function profile(req: ProfileRequest, env: Env, deps: GeminiDeps): Promise<ProfileResponse> {
  // Every text string loses emails and phone numbers before it can reach the AI (PLAN.md §5).
  const data = stripStrings({ title: req.title, servings: req.servings, prepMin: req.prepMin, cookMin: req.cookMin, ingredients: req.ingredients, steps: req.steps });
  const raw = await generateJson(env, deps, { system: PROFILE_PROMPT, parts: profileParts(data), schema: profileJsonSchema(false) });
  // The last gate on the Worker: the same cleaning as the import's (enums, ranges, no links). The client checks again.
  const cleaned = cleanAiProfile(raw);
  if (!cleaned) throw new HttpError(502, 'ai_bad_output', 'The AI returned something unexpected');
  return { profile: cleaned };
}
