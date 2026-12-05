import { ADVISE_MODES, ADAPTATIONS, adviseResultSchema, type Adaptation, type AdviseMode, type AdviseResult } from '../model/adviseSchema';
import type { AllowedIds } from '../model/importSchema';
import { z } from '../model/z';

// The advisor conversation is kept only in this tab's sessionStorage (no Firestore writes, gone
// when the tab closes). It is read back through the same cleaning schema, and matches for recipes
// that no longer exist are dropped.

export interface Turn {
  id: string;
  mode: AdviseMode;
  /** What the person asked, as shown in the conversation (their own words). */
  asked: string;
  adaptation?: Adaptation;
  /** The recipe an "adapt" turn was about. */
  recipeId?: string;
  /** 1113b: a "generate" turn sent a photo (the saved source says so). */
  withImage?: boolean;
  result: AdviseResult | null;
  error: string | null;
}

const MAX_TURNS = 20;
const key = (familyId: string) => `cookbook.advisor.${familyId}`;

const TurnShape = z.object({
  id: z.string().max(40),
  mode: z.enum(ADVISE_MODES),
  asked: z.string().max(3000),
  adaptation: z.enum(ADAPTATIONS).optional(),
  recipeId: z.string().max(128).optional(),
  withImage: z.boolean().optional(),
  result: z.unknown(),
  error: z.string().max(500).nullable(),
});

const NO_IDS: AllowedIds = { course: new Set(), mainIngredient: new Set(), cuisine: new Set(), diet: new Set(), occasion: new Set(), unit: new Set() };

/** `allowed`: the family's current option ids (an adapted draft keeps only those). */
export function loadTurns(familyId: string, recipeIds: ReadonlySet<string>, allowed: AllowedIds = NO_IDS): Turn[] {
  let raw: unknown;
  try {
    raw = JSON.parse(sessionStorage.getItem(key(familyId)) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: Turn[] = [];
  for (const t of raw.slice(-MAX_TURNS)) {
    const p = TurnShape.safeParse(t);
    if (!p.success) continue;
    let result: AdviseResult | null = null;
    if (p.data.result) {
      const r =adviseResultSchema({ mode: p.data.mode, recipeIds, allowed }).safeParse(p.data.result);
      if (!r.success) continue;
      result = r.data;
    }
    out.push({ ...p.data, result });
  }
  return out;
}

export function saveTurns(familyId: string, turns: readonly Turn[]): void {
  try {
    sessionStorage.setItem(key(familyId), JSON.stringify(turns.slice(-MAX_TURNS)));
  } catch {
    /* private mode or full: the conversation just isn't kept */
  }
}

export function clearTurns(familyId: string): void {
  try {
    sessionStorage.removeItem(key(familyId));
  } catch {
    /* nothing kept */
  }
}
