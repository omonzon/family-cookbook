import type { RecipeContent } from '../model/recipe';

// Phase 8a item 3 (PLAN.md §13ג): AI output may get temperatures wrong and never reliably flags
// allergens, so the review screens point at both before anything is saved. Hints only: the
// person checks; nothing is decided from these lists.

const TEMPERATURE = /(\d{2,3})\s*(?:°\s*[CF]?|מעלות(?:\s+צלזיוס)?)/gi;

/** Common allergens (the Israeli labelling list, simplified), matched by ingredient name. */
const ALLERGENS: [label: string, re: RegExp][] = [
  ['ביצים', /ביצ(?:ה|ים|י)|\begg/i],
  ['חלב', /חלב|חמאה|גבינ|שמנת|יוגורט|לבנה|butter|milk|cream|cheese/i],
  ['גלוטן', /קמח|חיטה|שעורה|שיפון|כוסמין|שיבולת|פירורי לחם|פתיתים|flour|wheat/i],
  ['בוטנים', /בוטנ|peanut/i],
  ['אגוזים', /אגוז|שקד|פקאן|קשיו|פיסטוק|לוז|מקדמיה|nut|almond/i],
  ['שומשום', /שומשום|טחינה|sesame|tahini/i],
  ['סויה', /סויה|טופו|soy|tofu/i],
  ['דגים', /דג |דגים|סלמון|טונה|אנשובי|fish|salmon|tuna/i],
  ['סלרי', /סלרי|celery/i],
  ['חרדל', /חרדל|mustard/i],
];

export interface SafetyHints {
  temperatures: string[];
  allergens: string[];
}

export function safetyHints(c: RecipeContent): SafetyHints {
  const temperatures: string[] = [];
  for (const s of c.steps) {
    for (const m of s.text.matchAll(TEMPERATURE)) {
      const t = m[0].trim();
      if (!temperatures.includes(t)) temperatures.push(t);
    }
  }
  const names = c.ingredientGroups.flatMap((g) => g.items.map((i) => `${i.name} ${i.note}`));
  const allergens = ALLERGENS.filter(([, re]) => names.some((n) => re.test(n))).map(([label]) => label);
  return { temperatures, allergens };
}
