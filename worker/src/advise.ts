import type { Env } from './env';
import { HttpError } from './errors';
import { generateJson, type GeminiDeps } from './gemini';
import { ADVISE_PROMPT, adviceParts, adviceResponseSchema, photoPartsOf, type AdviceData } from './prompt';
import { NO_RECIPE_IN_PHOTO, adviseContextOf, adviseResultSchema, type AdviseRequestParsed, type AdviseResult } from '../../src/model/adviseSchema';
import { stripPersonalData } from '../../src/model/privacy';

// The AI advisor (Phase 6, PLAN.md §4 item 9): search the family's recipes by meaning, "what can
// I cook with this", and adapting a recipe. Read-only: nothing is written anywhere; an adapted
// recipe is a draft the person reviews and saves as a NEW version in the app.

/** Ids are never text: a generated id can hold a run of digits that looks like a phone number. */
const ID_KEYS = new Set(['id', 'unitId', 'familyId', 'options', 'mode', 'adaptation']);

/** Every text string in the request loses emails and phone numbers before it can reach the AI (§5). */
export function stripStrings<T>(v: T): T {
  if (typeof v === 'string') return stripPersonalData(v) as T;
  if (Array.isArray(v)) return v.map((x: unknown) => stripStrings(x)) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = ID_KEYS.has(k) ? x : stripStrings(x);
    return out as T;
  }
  return v;
}

function dataOf(req: AdviseRequestParsed): AdviceData {
  if (req.mode === 'check-plan') return stripStrings({ mode: 'check-plan', diets: req.diets, proteinTargetG: req.proteinTargetG, dishes: req.dishes });
  if (req.mode === 'ask')return stripStrings({ mode: 'ask', question: req.question, recipe: req.recipe });
  if (req.mode === 'adapt') {
    // The photos stay out of stripStrings: base64 can hold a digit run that looks like a phone number.
    const text = stripStrings({ mode: 'adapt' as const, question: req.question, adaptation: req.adaptation, missing: req.missing, recipe: req.recipe, options: req.options });
    return { ...text, ...photoPartsOf(req.images) };
  }
  if (req.mode === 'search') return stripStrings({ mode: 'search', question: req.question, recipes: req.recipes });
  if (req.mode === 'generate') {
    const text = stripStrings({ question: req.question, ingredients: req.ingredients });
    return {
      mode: 'generate',
      ...text,
      options: req.options,
      ...(req.image ? { image: { inline_data: { mime_type: req.image.mimeType, data: req.image.data } } } : {}),
    };
  }
  const text = stripStrings({ question: req.question, ingredients: req.ingredients, recipes: req.recipes });
  return {
    mode: 'ingredients',
    ...text,
    ...(req.image ? { image: { inline_data: { mime_type: req.image.mimeType, data: req.image.data } } } : {}),
  };
}

export async function advise(req: AdviseRequestParsed, env: Env, deps: GeminiDeps): Promise<AdviseResult> {
  const data = dataOf(req);
  const raw = await generateJson(env, deps, { system: ADVISE_PROMPT, parts: adviceParts(data), schema: adviceResponseSchema(data) });
  // The last gate on the Worker: the same schema the client runs again.
  const parsed = adviseResultSchema(adviseContextOf(req)).safeParse(raw);
  if (!parsed.success) throw new HttpError(502, 'ai_bad_output', 'The AI returned something unexpected');
  // Batch 2 item 2: photos with no recipe in them are an answer (our fixed words), not a failure.
  if (req.mode === 'adapt' && req.images && parsed.data.status === 'ok' && !parsed.data.recipe) return { ...parsed.data, answer: NO_RECIPE_IN_PHOTO };
  if ((req.mode === 'adapt' || req.mode === 'generate') && parsed.data.status === 'ok' && !parsed.data.recipe) {
    throw new HttpError(502, 'ai_bad_output', req.mode === 'adapt' ? 'The AI did not return an adapted recipe' : 'The AI did not return a recipe');
  }
  return parsed.data;
}
