import { buildIngredientsFingerprint, estimateLocalNutrition } from '../calc/nutrition';
import { fToC, ovenRound } from '../calc/temperature';
import type { AiRecipe, ImportOptions, OptionListId } from '../model/importSchema';
import { IMPORT_LIMITS, OPTION_LIST_IDS } from '../model/importSchema';
import { findMeatIngredients, kashrutAfterMeat, kashrutAutoNote } from '../model/kashrutDetect';
import { labelKey } from '../model/normalize';
import { findBySystemKey, type OptionItem } from '../model/options';
import { mergeAiProfile, profileBasis } from '../model/profile';
import { EMPTY_CONTENT, LIMITS, newId, type IngredientGroup, type RecipeContent, type Step } from '../model/recipe';

// AI result → an editable draft for the review screen (PLAN.md §4 item 8, §13ב). Pure.

export type Lists = Record<OptionListId, OptionItem[]>;

/** The family's active option items as id + label for the Worker (archived ones are left out). */
export function importOptionsOf(lists: Lists): ImportOptions {
  const out = {} as ImportOptions;
  for (const id of OPTION_LIST_IDS) {
    out[id] = (lists[id] ?? [])
      .filter((i) => !i.archived && i.label.trim())
      .slice(0, IMPORT_LIMITS.optionItems)
      .map((i) => ({ id: i.id, label: i.label.trim().slice(0, IMPORT_LIMITS.optionLabel) }));
  }
  return out;
}

export interface Suggestion {
  list: Exclude<OptionListId, 'unit'>;
  id: string;
  label: string;
  /** The hashtag it came from, without '#'. */
  tag: string;
}

export interface Draft {
  content: RecipeContent;
  /** Field keys to highlight: title, servings, prepMin, cookMin, kashrut, item:{id}, step:{id}. */
  uncertain: Set<string>;
  /** The source wording per ingredient/step id (shown next to a translated line). */
  originals: Record<string, string>;
  titleOriginal: string;
  /** Unit conversions done here, per ingredient id ("במקור: 8 oz"). */
  converted: Record<string, string>;
  suggestions: Suggestion[];
  language: string;
  /**
   * Set when a meat or poultry ingredient turned the AI's kashrut (parve or none) into meat: "סומן בשרי כי יש: פרגיות".
   * The review screen shows it beside the kashrut choice until the person picks one themselves.
   */
  kashrutNote: string | null;
}

// ---- US units (PLAN.md §13ב: convert, and show the original) ----

type Conv = { to: 'g' | 'ml' | 'l'; factor: number } | { to: 'cup' | 'tbsp' | 'tsp'; factor: 1 };
const US_UNITS: [RegExp, Conv][] = [
  [/^(?:fl\.?\s*oz\.?|fluid\s+ounces?)$/i, { to: 'ml', factor: 29.5735 }],
  [/^(?:oz\.?|ounces?)$/i, { to: 'g', factor: 28.3495 }],
  [/^(?:lbs?\.?|pounds?)$/i, { to: 'g', factor: 453.592 }],
  [/^(?:sticks?)$/i, { to: 'g', factor: 113 }],
  [/^(?:pints?|pt\.?)$/i, { to: 'ml', factor: 473.176 }],
  [/^(?:quarts?|qt\.?)$/i, { to: 'ml', factor: 946.353 }],
  [/^(?:gallons?|gal\.?)$/i, { to: 'l', factor: 3.78541 }],
  [/^(?:cups?|c\.)$/i, { to: 'cup', factor: 1 }],
  [/^(?:tablespoons?|tbsp\.?|tbs\.?|T)$/, { to: 'tbsp', factor: 1 }],
  [/^(?:teaspoons?|tsp\.?|t)$/, { to: 'tsp', factor: 1 }],
];

function roundMetric(v: number): number {
  if (v >= 500) return Math.round(v / 5) * 5;
  if (v >= 10) return Math.round(v);
  return Math.round(v * 10) / 10;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

export interface ConvertedItem {
  qty: number | null;
  unitId: string | null;
  note: string | null;
}

/** An ounce/pound/stick/pint/... becomes grams or millilitres, keeping the original in a note. */
export function convertUsUnit(qty: number | null, unitText: string, unitId: string | null, units: OptionItem[]): ConvertedItem | null {
  const t = unitText.trim();
  if (!t) return null;
  const hit = US_UNITS.find(([re]) => re.test(t));
  if (!hit) return null;
  const conv = hit[1];
  const target = findBySystemKey(units, conv.to);
  if (!target) return null;
  const original = `במקור: ${qty === null ? '' : `${fmt(qty)} `}${t}`;
  if (conv.to === 'cup' || conv.to === 'tbsp' || conv.to === 'tsp') {
    // A US cup is 237 ml against the Israeli 240: the same within a kitchen's accuracy.
    if (unitId) return null;
    return { qty, unitId: target.id, note: original };
  }
  return { qty: qty === null ? null : Math.min(LIMITS.qty, roundMetric(qty * conv.factor)), unitId: target.id, note: original };
}

const F_TEMP = /(\d{3})\s*(?:°\s*F\b|°F|º\s*F\b|degrees?\s+F(?:ahrenheit)?\b|F\b(?=[\s.,;)]|$)|מעלות\s+פרנהייט)/g;

/** "350°F" in a step → "175°C (350°F)" (oven range only). */
export function convertFahrenheit(text: string): string {
  return text.replace(F_TEMP, (m, n: string) => {
    const f = Number(n);
    if (f < 200 || f > 550) return m;
    return `${ovenRound(fToC(f))}°C (${f}°F)`;
  });
}

// ---- hashtags → axis suggestions ----

const TAG_ALIASES: Record<string, { list: Suggestion['list']; key: string }> = {
  vegan: { list: 'diet', key: 'vegan' },
  plantbased: { list: 'diet', key: 'vegan' },
  vegetarian: { list: 'diet', key: 'vegetarian' },
  glutenfree: { list: 'diet', key: 'gluten-free' },
  lactosefree: { list: 'diet', key: 'lactose-free' },
  dairyfree: { list: 'diet', key: 'lactose-free' },
  sugarfree: { list: 'diet', key: 'low-sugar' },
  lowsugar: { list: 'diet', key: 'low-sugar' },
  lowcarb: { list: 'diet', key: 'low-carb' },
  keto: { list: 'diet', key: 'low-carb' },
  shabbat: { list: 'occasion', key: 'shabbat-eve' },
  passover: { list: 'occasion', key: 'passover' },
  pesach: { list: 'occasion', key: 'passover' },
  hanukkah: { list: 'occasion', key: 'hanukkah' },
  chanukah: { list: 'occasion', key: 'hanukkah' },
  roshhashanah: { list: 'occasion', key: 'rosh-hashana' },
  roshhashana: { list: 'occasion', key: 'rosh-hashana' },
  purim: { list: 'occasion', key: 'purim' },
  shavuot: { list: 'occasion', key: 'shavuot' },
  sukkot: { list: 'occasion', key: 'sukkot' },
  mimouna: { list: 'occasion', key: 'mimouna' },
};

const TAG_LISTS: Suggestion['list'][] = ['diet', 'occasion', 'course', 'cuisine', 'mainIngredient'];

export function hashtagSuggestions(hashtags: readonly string[], lists: Lists, chosen: Partial<Record<Suggestion['list'], readonly string[]>>): Suggestion[] {
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const add = (list: Suggestion['list'], item: OptionItem, tag: string) => {
    if (item.archived || seen.has(item.id) || chosen[list]?.includes(item.id)) return;
    seen.add(item.id);
    out.push({ list, id: item.id, label: item.label, tag });
  };
  for (const raw of hashtags) {
    const tag = raw.replace(/^[#＃]+/, '');
    // "#ללא_גלוטן" / "#עוגת_שוקולד": underscores are spaces.
    const key = labelKey(tag.replace(/_/g, ' '));
    if (!key) continue;
    for (const list of TAG_LISTS) {
      for (const item of lists[list] ?? []) if (labelKey(item.label) === key) add(list, item, tag);
    }
    const alias = TAG_ALIASES[tag.toLowerCase().replace(/[^a-z]/g, '')];
    if (alias) {
      const item = findBySystemKey(lists[alias.list] ?? [], alias.key);
      if (item) add(alias.list, item, tag);
    }
  }
  return out.slice(0, 12);
}

// ---- the draft ----

/** What `toDraft` reads of a recipe: an AI recipe, or one of a book (its cover and pages were turned into book pages). */
export type DraftInput = Omit<AiRecipe, 'cover' | 'pages' | 'continuesFromPrevious' | 'continuesOnNext'>;

export function toDraft(r: DraftInput, lists: Lists): Draft {
  const uncertain = new Set<string>();
  const originals: Record<string, string> = {};
  const converted: Record<string, string> = {};
  const paths = new Set(r.uncertain);
  for (const k of ['title', 'servings', 'prepMin', 'cookMin', 'kashrut']) if (paths.has(k)) uncertain.add(k);

  const groups: IngredientGroup[] = r.groups.map((g, gi) => ({
    id: newId(),
    title: g.title,
    items: g.items.map((it, ii) => {
      const id = newId();
      if (paths.has(`groups.${gi}.items.${ii}`)) uncertain.add(`item:${id}`);
      if (it.original && it.original !== it.name) originals[id] = it.original;
      const conv = convertUsUnit(it.qty, it.unitText, it.unitId, lists.unit ?? []);
      let note = it.note;
      if (conv?.note) {
        converted[id] = conv.note;
        note = [it.note, conv.note].filter(Boolean).join(' · ').slice(0, LIMITS.ingredientNote);
      }
      return {
        id,
        qty: conv ? conv.qty : it.qty,
        unitId: conv ? conv.unitId : it.unitId,
        name: it.name,
        note,
        ...(it.optional ? { optional: true } : {}),
      };
    }),
  }));

  const steps: Step[] = r.steps.map((s, si) => {
    const id = newId();
    if (paths.has(`steps.${si}`)) uncertain.add(`step:${id}`);
    if (s.original && s.original !== s.text) originals[id] = s.original;
    return { id, text: convertFahrenheit(s.text).slice(0, LIMITS.stepText), timerSec: null, imageId: null };
  });

  const title = r.title || r.titleOriginal || 'מתכון מיובא';
  if (!r.title) uncertain.add('title');

  const n = r.nutrition;
  /** A value the AI gave, rounded; left out when it could not estimate it (null or absent). */
  const opt = (key: 'fiberG' | 'sugarG' | 'satFatG' | 'sodiumMg' | 'weightG', decimals: 0 | 1) => {
    const v = n?.[key];
    if (v === null || v === undefined) return {};
    return { [key]: decimals === 0 ? Math.round(v) : Math.round(v * 10) / 10 };
  };
  const nutrition = n
    ? {
        calories: Math.round(n.calories),
        proteinG: Math.round(n.proteinG * 10) / 10,
        carbsG: Math.round(n.carbsG * 10) / 10,
        fatG: Math.round(n.fatG * 10) / 10,
        ...opt('fiberG', 1),
        ...opt('sugarG', 1),
        ...opt('satFatG', 1),
        ...opt('sodiumMg', 0),
        ...opt('weightG', 0),
        ingredientsFingerprint: buildIngredientsFingerprint(groups),
        source: 'ai' as const,
      }
    : estimateLocalNutrition(groups, lists.unit ?? []);

  // A recipe with meat or poultry is meat, whatever the AI answered (a model often says "parve" for "פרגיות").
  // Dairy is left as it is: the editor warns about meat and dairy together.
  const meat = findMeatIngredients(groups);
  const kashrut = kashrutAfterMeat(r.kashrut, meat);
  const kashrutNote = kashrut !== r.kashrut ? kashrutAutoNote(meat) : null;

  const content: RecipeContent = {
    ...EMPTY_CONTENT,
    title: title.slice(0, LIMITS.title),
    story: r.story,
    servings: r.servings,
    prepMin: r.prepMin,
    cookMin: r.cookMin,
    kashrut,
    ingredientGroups: groups,
    steps,
    courseIds: r.courseIds,
    mainIngredientIds: r.mainIngredientIds,
    cuisineIds: r.cuisineIds,
    dietIds: r.dietIds,
    occasionIds: r.occasionIds,
    ...(nutrition ? { nutrition } : {}),
  };
  // The ratings came with the same AI answer: nothing set by hand yet, and the basis of what the AI saw, so
  // a later change to the ingredients, steps or servings marks them as possibly out of date (isProfileStale).
  if (r.profile) content.profile = mergeAiProfile(null, r.profile, profileBasis(content));

  return {
    content,
    uncertain,
    originals,
    titleOriginal: r.titleOriginal && r.titleOriginal !== content.title ? r.titleOriginal : '',
    converted,
    suggestions: hashtagSuggestions(r.hashtags, lists, {
      diet: content.dietIds,
      occasion: content.occasionIds,
      course: content.courseIds,
      cuisine: content.cuisineIds,
      mainIngredient: content.mainIngredientIds,
    }),
    language: r.sourceLanguage,
    kashrutNote,
  };
}
