// Hebrew text normalisation for matching (search, duplicate labels, ingredient lookup).
// Display text is never changed: these keys are only compared.

const NIQQUD = /[֑-ֽֿ-ׇ]/g; // cantillation + vowel points (keeps maqaf U+05BE)
const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
const QUOTES = /['"`׳״‘’“”]/g; // ' " ` ׳ ״ and curly quotes

/** Strips niqqud and quotes, maps final letters, lowercases Latin, collapses punctuation and spaces. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFC')
    .replace(NIQQUD, '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c] ?? c)
    .replace(QUOTES, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Drops a Hebrew plural or feminine ending so "מרקים", "מרק" and "מָרָק" collide. */
function stem(word: string): string {
  if (!/^[א-ת]+$/.test(word)) return word;
  if (word.length >= 4 && (word.endsWith('ימ') || word.endsWith('ות'))) return word.slice(0, -2);
  if (word.length >= 3 && word.endsWith('ה')) return word.slice(0, -1);
  return word;
}

/** Key for duplicate detection of option labels (categories, units...). Empty for blank input. */
export function labelKey(label: string): string {
  return normalizeText(label).split(' ').filter(Boolean).map(stem).join(' ');
}
