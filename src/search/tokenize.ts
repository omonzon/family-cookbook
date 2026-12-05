import { normalizeText } from '../model/normalize';

// Term variants shared by indexing and querying (PLAN.md §4 item 4). Every word of a text
// becomes a few normalised forms; a query word matches a recipe word when their forms meet.
//
// Known limitation: the Hebrew construct form ("עוגת") is not folded into "עוגה". A query for
// "עוגה" still finds it, because its stem "עוג" is a prefix of "עוגת" (prefix search), but
// the reverse does not hold. A light stemmer cannot do better without a dictionary.

const HEBREW_WORD = /^[א-ת]+$/;
const ENGLISH_WORD = /^[a-z]+$/;
/** Single prefix letters: ו ה ב ל מ ש כ (and, the, in, to, from, that, like). */
const ONE_PREFIX = ['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ'];
const TWO_PREFIXES = ['וה', 'שה', 'וב', 'ול', 'ומ', 'מה', 'בה', 'לה'];
const MIN_REST = 3;

/** Same rule as labelKey: normalised text has "ימ" for "ים" (final mem is folded to mem). */
function hebrewStem(word: string): string {
  if (word.length >= 4 && (word.endsWith('ימ') || word.endsWith('ות'))) return word.slice(0, -2);
  if (word.length >= 3 && word.endsWith('ה')) return word.slice(0, -1);
  return word;
}

function englishStem(word: string): string {
  if (word.length < 4) return word;
  let stem = word;
  if (word.length >= 5 && word.endsWith('ies')) stem = `${word.slice(0, -3)}y`; // berries -> berry
  else if (/(oes|sses|xes|ches|shes)$/.test(word)) stem = word.slice(0, -2); // tomatoes, glasses, boxes
  else if (word.endsWith('s') && !word.endsWith('ss')) stem = word.slice(0, -1); // eggs -> egg
  return stem.length >= 3 ? stem : word;
}

/** A word without its prefix, plus that rest's stem when the stem keeps 3+ letters ("רק" from "רקים" would match too much). */
function addRest(rest: string, out: Set<string>): void {
  out.add(rest);
  const stem = hebrewStem(rest);
  if (stem.length >= MIN_REST) out.add(stem);
}

function addWordVariants(word: string, out: Set<string>): void {
  if (HEBREW_WORD.test(word)) {
    out.add(word);
    out.add(hebrewStem(word));
    for (const p of ONE_PREFIX) {
      if (word.startsWith(p) && word.length - 1 >= MIN_REST) {
        const rest = word.slice(1);
        addRest(rest, out);
      }
    }
    for (const p of TWO_PREFIXES) {
      if (word.startsWith(p) && word.length - 2 >= MIN_REST) {
        const rest = word.slice(2);
        addRest(rest, out);
      }
    }
    return;
  }
  out.add(word);
  if (ENGLISH_WORD.test(word)) out.add(englishStem(word));
}

/** The forms of every word in `text` used for both indexing and querying. Deduplicated, never empty strings. */
export function searchTerms(text: string): string[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  const out = new Set<string>();
  for (const word of norm.split(' ')) {
    if (word) addWordVariants(word, out);
  }
  out.delete('');
  return [...out];
}
