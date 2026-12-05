import type { Env } from './env';
import { HttpError } from './errors';
import { generateJson, type GeminiDeps } from './gemini';
import { BULK_PROMPT, bulkParts, bulkResponseSchema } from './bulkPrompt';
import { bulkContextOf, bulkResultSchema, type BulkRequestParsed, type BulkResponse } from '../../src/model/bulkSchema';
import { stripPersonalData } from '../../src/model/privacy';

// POST /ai/bulk ("עדכון כל המתכונים"): proposes changes to whitelisted fields of up to 15 recipes. Read-only:
// nothing is written here; the owner reviews every change in the app, which saves the approved ones. The
// caller has already been checked as the family's OWNER (a fresh Firestore read), rate limited and counted
// against the daily AI quota (app.ts).

/**
 * Emails and phone numbers leave every TEXT string (the instruction, titles, ingredient names and units, steps)
 * before anything reaches the AI (PLAN.md §5). Ids and the current values are never run through the phone
 * stripper: a generated id can hold a run of digits that looks like a phone number.
 */
function strippedData(req: BulkRequestParsed) {
  return {
    instruction: stripPersonalData(req.instruction),
    options: req.options,
    recipes: req.recipes.map((r) => ({
      id: r.id,
      title: stripPersonalData(r.title),
      ingredients: r.ingredients.map((i) => ({ name: stripPersonalData(i.name), qty: i.qty, unit: stripPersonalData(i.unit) })),
      steps: r.steps.map((s) => stripPersonalData(s)),
      current: r.current,
    })),
  };
}

export async function bulk(req: BulkRequestParsed, env: Env, deps: GeminiDeps): Promise<BulkResponse> {
  const data = strippedData(req);
  const raw = await generateJson(env, deps, {
    system: BULK_PROMPT,
    parts: bulkParts(data),
    schema: bulkResponseSchema(req.options, req.recipes.map((r) => r.id)),
  });
  // The last gate on the Worker: the same schema the client runs again (whitelist, family ids, no no-ops).
  const parsed = bulkResultSchema(bulkContextOf(req)).safeParse(raw);
  if (!parsed.success) throw new HttpError(502, 'ai_bad_output', 'The AI returned something unexpected');
  return parsed.data;
}
