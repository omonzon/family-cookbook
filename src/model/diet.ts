// Diet suggestion from ingredient names: vegan / vegetarian hints plus kashrut warnings.
// Pure TypeScript. The suggestion is advisory: unknown names yield 'unknown', never a guess.

import { INGREDIENTS } from './ingredients';
import type { AnimalClass, DictEntry } from './ingredients';
import { normalizeText } from './normalize';

interface Form {
  tokens: string[];
  len: number;
  entry: DictEntry;
}

// One-letter Hebrew prefixes: ו and, ה the, ב in, ל to, מ from, כ like/when, ש that.
const PREFIX_LETTERS = 'והבלמכש';
const MAX_PREFIX_STRIPS = 3; // e.g. "ו" + "ה" + "ב" in "והביצים" needs two
const ANIMAL_ORDER: readonly AnimalClass[] = ['dairy', 'egg', 'meat', 'fish', 'honey'];

// Index every normalised form by its first word. Built once at module load.
const BY_FIRST_WORD: ReadonlyMap<string, readonly Form[]> = (() => {
  const map = new Map<string, Form[]>();
  const seen = new Set<string>();
  for (const entry of INGREDIENTS) {
    for (const raw of [...entry.he, ...entry.en]) {
      const norm = normalizeText(raw);
      if (!norm) continue;
      const key = `${entry.id}|${norm}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const tokens = norm.split(' ');
      const first = tokens[0] ?? norm;
      const list = map.get(first) ?? [];
      list.push({ tokens, len: norm.length, entry });
      map.set(first, list);
    }
  }
  for (const list of map.values()) list.sort((a, b) => b.len - a.len); // stable: longest first
  return map;
})();

/** Longest form starting with `head` whose remaining words follow at tokens[i + 1...]. */
function bestFormAt(head: string, tokens: string[], i: number): Form | null {
  const forms = BY_FIRST_WORD.get(head);
  if (!forms) return null;
  for (const form of forms) {
    if (i + form.tokens.length > tokens.length) continue;
    let ok = true;
    for (let k = 1; k < form.tokens.length; k++) {
      if (tokens[i + k] !== form.tokens[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return form;
  }
  return null;
}

/** Match at a word position: the word itself first, then without 1..3 leading prefix letters. */
function matchAt(tokens: string[], i: number): Form | null {
  const word = tokens[i] ?? '';
  const direct = bestFormAt(word, tokens, i);
  if (direct) return direct;
  let head = word;
  for (let strips = 0; strips < MAX_PREFIX_STRIPS; strips++) {
    if (head.length < 3 || !PREFIX_LETTERS.includes(head.charAt(0))) return null; // keep >= 2 letters
    head = head.slice(1);
    const stripped = bestFormAt(head, tokens, i);
    if (stripped) return stripped;
  }
  return null;
}

/**
 * Finds the dictionary entry for an ingredient name such as "2 ביצים גדולות".
 * The longest matching form wins ("חלב קוקוס" is coconut milk, not milk). On equal length
 * an animal-derived entry beats a plant one (the cautious choice), then the earlier word wins.
 */
export function lookupIngredient(name: string): DictEntry | null {
  return lookupIngredientMatch(name)?.entry ?? null;
}

/** lookupIngredient plus the normalised dictionary form that matched ("קמח אורז" vs "קמח"). */
export function lookupIngredientMatch(name: string): { entry: DictEntry; form: string } | null {
  const norm = normalizeText(name);
  if (!norm) return null;
  const tokens = norm.split(' ');
  let best: Form | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const found = matchAt(tokens, i);
    if (!found) continue;
    if (
      !best ||
      found.len > best.len ||
      (found.len === best.len && best.entry.animal === 'none' && found.entry.animal !== 'none')
    ) {
      best = found;
    }
  }
  return best ? { entry: best.entry, form: best.tokens.join(' ') } : null;
}

export type Tri = true | false | 'unknown';

export interface DietSuggestion {
  vegan: Tri;
  vegetarian: Tri;
  /** Original (trimmed, deduplicated) names that matched nothing in the dictionary. */
  unknown: string[];
  /** Animal-derived classes present, without 'none', in a fixed order. */
  animals: AnimalClass[];
  hasMeat: boolean;
  hasDairy: boolean;
}

/**
 * Suggests vegan / vegetarian from ingredient names. A definite animal ingredient makes the
 * answer false even when other names are unknown; otherwise any unknown name (or an empty
 * list) makes it 'unknown'. Only a fully recognised, animal-free list gives true.
 */
export function suggestDiet(names: string[]): DietSuggestion {
  const found = new Set<AnimalClass>();
  const unknown: string[] = [];
  let knownCount = 0;
  for (const raw of names) {
    const trimmed = raw.trim();
    if (!normalizeText(trimmed)) continue; // blank or punctuation only: ignored
    const entry = lookupIngredient(trimmed);
    if (!entry) {
      if (!unknown.includes(trimmed)) unknown.push(trimmed);
      continue;
    }
    knownCount++;
    if (entry.animal !== 'none') found.add(entry.animal);
  }
  const animals = ANIMAL_ORDER.filter((a) => found.has(a));
  const hasMeat = found.has('meat');
  const hasDairy = found.has('dairy');
  const incomplete = unknown.length > 0 || knownCount === 0;
  const notVegan = animals.length > 0;
  const notVegetarian = hasMeat || found.has('fish');
  return {
    vegan: notVegan ? false : incomplete ? 'unknown' : true,
    vegetarian: notVegetarian ? false : incomplete ? 'unknown' : true,
    unknown,
    animals,
    hasMeat,
    hasDairy,
  };
}

export type Kashrut = 'meat' | 'dairy' | 'parve' | null;

export type KashrutWarning =
  | 'vegan-not-parve'
  | 'meat-and-dairy'
  | 'parve-with-meat'
  | 'parve-with-dairy'
  | 'dairy-with-meat'
  | 'meat-with-dairy';

/**
 * Kashrut sanity checks against the suggestion. Fish is parve, so it never triggers a warning.
 * `veganChosen` is the user's own vegan tick, which counts even when the suggestion disagrees.
 */
export function kashrutWarnings(kashrut: Kashrut, s: DietSuggestion, veganChosen: boolean): KashrutWarning[] {
  const out: KashrutWarning[] = [];
  if ((veganChosen || s.vegan === true) && (kashrut === 'meat' || kashrut === 'dairy')) {
    out.push('vegan-not-parve');
  }
  if (s.hasMeat && s.hasDairy) out.push('meat-and-dairy');
  if (kashrut === 'parve') {
    if (s.hasMeat) out.push('parve-with-meat');
    if (s.hasDairy) out.push('parve-with-dairy');
  } else if (kashrut === 'dairy' && s.hasMeat) {
    out.push('dairy-with-meat');
  } else if (kashrut === 'meat' && s.hasDairy) {
    out.push('meat-with-dairy');
  }
  return out;
}

export const KASHRUT_WARNING_TEXT: Record<KashrutWarning, string> = {
  'vegan-not-parve': 'מתכון טבעוני מסומן כבשרי או חלבי. כדאי לבדוק את הכשרות.',
  'meat-and-dairy': 'יש במתכון גם רכיב בשרי וגם רכיב חלבי.',
  'parve-with-meat': 'המתכון מסומן פרווה אבל יש בו רכיב בשרי.',
  'parve-with-dairy': 'המתכון מסומן פרווה אבל יש בו רכיב חלבי.',
  'dairy-with-meat': 'המתכון מסומן חלבי אבל יש בו רכיב בשרי.',
  'meat-with-dairy': 'המתכון מסומן בשרי אבל יש בו רכיב חלבי.',
};
