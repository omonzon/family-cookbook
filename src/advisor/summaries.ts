import { estimateLocalNutrition, nutritionPerServing } from '../calc/nutrition';
import { ADVISE_LIMITS, type AdaptRecipe, type RecipeSummary } from '../model/adviseSchema';
import { normalizeText } from '../model/normalize';
import { stripPersonalData } from '../model/privacy';
import { LIMITS, type Recipe } from '../model/recipe';
import type { OptionItem } from '../model/options';
import { buildIndex, toSearchDoc } from '../search';
import { isNutritionQuestion } from './nutritionTargets';

// What the advisor sends about the family's recipes (PLAN.md §5 privacy): recipe content only.
// Never fromPerson, never the story (it may name people), never photos or who created it.
// Emails and phone numbers are stripped here too, so they never leave the device.

const AXES = ['courseIds', 'mainIngredientIds', 'cuisineIds', 'dietIds', 'occasionIds'] as const;
const clean = (s: string, max: number) => stripPersonalData(s).replace(/\s+/g, ' ').trim().slice(0, max);

function tagsOf(r: Recipe, labelFor: (id: string) => string | null): string[] {
  const out: string[] = [];
  for (const axis of AXES) for (const id of r[axis]) {
    const l = labelFor(id);
    if (l) out.push(clean(l, ADVISE_LIMITS.tagLabel));
  }
  if (r.shabbatKeepWarm) out.push('נשמר חם לשבת');
  if (r.makeAhead) out.push('אפשר להכין מראש');
  if (r.servedCold) out.push('מוגש קר');
  return [...new Set(out)].slice(0, ADVISE_LIMITS.summaryTags);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function toSummary(r: Recipe, labelFor: (id: string) => string | null, units: readonly OptionItem[] = []): RecipeSummary {
  const minutes = (r.prepMin ?? 0) + (r.cookMin ?? 0);
  const baseNut = r.nutrition ?? estimateLocalNutrition(r.ingredientGroups, units);
  const per = nutritionPerServing(baseNut, r.servings);
  return {
    id: r.id,
    title: clean(r.title, LIMITS.title),
    ingredients: r.ingredientGroups
      .flatMap((g) => g.items.map((i) => clean(i.name, LIMITS.ingredientName)))
      .filter(Boolean)
      .slice(0, ADVISE_LIMITS.summaryIngredients),
    tags: tagsOf(r, labelFor),
    kashrut: r.kashrut,
    minutes: r.prepMin === null && r.cookMin === null ? null : Math.min(minutes, LIMITS.minutes * 2),
    steps: clean(r.steps.map((s) => s.text).join(' '), ADVISE_LIMITS.summarySteps),
    ...(per
      ? {
          nutritionPerServing: {
            calories: Math.round(per.calories),
            proteinG: round1(per.proteinG),
            carbsG: round1(per.carbsG),
            fatG: round1(per.fatG),
          },
        }
      : {}),
  };
}

/**
 * At most 60 recipes per call (free-tier budget): the ones local search finds for the words of
 * the question first (any word counts), then the most recently updated. Trash is never sent.
 */
export function pickRecipes(
  recipes: readonly Recipe[],
  query: string,
  labelFor: (id: string) => string | null,
  limit: number = ADVISE_LIMITS.recipes,
  units: readonly OptionItem[] = [],
): Recipe[] {
  const live = recipes.filter((r) => !r.deletedAt && r.title.trim());
  if (live.length <= limit) return [...live];
  // The index never sees who a recipe is from or its story: ranking uses recipe content only.
  const index = buildIndex(live.map((r) => ({ ...toSearchDoc(r, labelFor), story: '', fromPerson: '' })));
  const score = new Map<string, number>();
  const normQuery = normalizeText(query);
  for (const word of normQuery.split(' ').filter((w) => w.length >= 2).slice(0, 12)) {
    for (const hit of index.search(word)) score.set(hit.id, (score.get(hit.id) ?? 0) + hit.score);
  }
  if (isNutritionQuestion(query)) {
    for (const r of live) {
      const baseNut = r.nutrition ?? estimateLocalNutrition(r.ingredientGroups, units);
      const per = nutritionPerServing(baseNut, r.servings);
      if (per) {
        score.set(r.id, (score.get(r.id) ?? 0) + 2 + Math.min(per.proteinG / 10, 5));
      }
    }
  }
  const recent = (r: Recipe) => r.updatedAt?.getTime() ?? 0;
  return [...live].sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || recent(b) - recent(a)).slice(0, limit);
}

/** The recipe to adapt: content only, units as the family's labels (and ids, to map back). */
export function toAdaptRecipe(r: Recipe, units: readonly OptionItem[], labelFor: (id: string) => string | null): AdaptRecipe {
  const unitLabel = (id: string | null) => (id ? (units.find((u) => u.id === id)?.label ?? '') : '');
  return {
    id: r.id,
    title: clean(r.title, LIMITS.title),
    servings: r.servings,
    kashrut: r.kashrut,
    groups: r.ingredientGroups.map((g) => ({
      title: clean(g.title, LIMITS.groupTitle),
      items: g.items.map((i) => ({
        qty: i.qty,
        unitId: i.unitId,
        unit: clean(unitLabel(i.unitId), ADVISE_LIMITS.unitLabel),
        name: clean(i.name, LIMITS.ingredientName),
        note: clean(i.note, LIMITS.ingredientNote),
      })),
    })),
    steps: r.steps.map((s) => stripPersonalData(s.text).slice(0, LIMITS.stepText)),
    tags: tagsOf(r, labelFor),
  };
}
