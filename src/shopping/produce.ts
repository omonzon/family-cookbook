import { convertMass, convertVolume, isMassKey, isVolumeKey, type VolumeKey } from '../calc/units';
import { normalizeText } from '../model/normalize';

// Juice and zest of a fruit become the fruit itself on the shopping list: nobody buys "מיץ מלימון
// אחד", they buy a lemon. Pure and text-based (the dictionary only knows "lemon juice" as lemon).
// Juice per fruit: lemon 30 ml, lime 20 ml, orange 80 ml; zest about 15 ml. Rounded UP to a whole
// fruit, at least 1. Bottled / preserved / concentrated juice stays as written.

export type FruitId = 'lemon' | 'lime' | 'orange';

export interface FruitLine {
  fruit: FruitId;
  /** The shopping name: the fruit, singular. */
  name: string;
  /** Whole fruits to buy, at least 1. */
  qty: number;
}

const FRUITS: readonly { id: FruitId; name: string; forms: string[]; juiceMl: number }[] = [
  { id: 'lemon', name: 'לימון', forms: ['לימון', 'לימונים'], juiceMl: 30 },
  { id: 'lime', name: 'ליים', forms: ['ליים', 'ליימים'], juiceMl: 20 },
  { id: 'orange', name: 'תפוז', forms: ['תפוז', 'תפוזים'], juiceMl: 80 },
];
/** Typical weight of one whole fruit, in grams (the price comparison buys these by the kilo). */
export const FRUIT_PIECE_G: Record<FruitId, number> = { lemon: 100, lime: 70, orange: 200 };
const ZEST_ML = 15;
/** More than this much "juice" is a drink to buy (a litre of orange juice), not fruit to squeeze. */
const MAX_JUICE_ML = 500;
const MAX_FRUIT = 200;

const norm = (words: readonly string[]) => new Set(words.map((w) => normalizeText(w)));
const JUICE = norm(['מיץ']);
const ZEST = norm(['גרידה', 'גרידת', 'קליפת', 'קליפה', 'ציפת', 'ציפה']);
/** Words that say it is not freshly squeezed from a fruit on the list. */
const NOT_SQUEEZED = norm(['בקבוק', 'בקבוקים', 'משומר', 'משומרת', 'מרוכז', 'מרוכזת', 'ארוז', 'קנוי', 'מוכן', 'מסחרי', 'קרטון', 'פחית', 'כבוש', 'כבושים', 'מלוח', 'מלוחים']);
const WORD_COUNT = new Map<string, number>(
  (
    [
      ['אחד', 1],
      ['אחת', 1],
      ['שני', 2],
      ['שתי', 2],
      ['שניים', 2],
      ['שתיים', 2],
      ['שלושה', 3],
      ['שלוש', 3],
      ['ארבעה', 4],
      ['ארבע', 4],
      ['חמישה', 5],
      ['חמש', 5],
      ['שישה', 6],
      ['שש', 6],
      ['חצי', 0.5],
      ['רבע', 0.25],
    ] as const
  ).map(([w, n]) => [normalizeText(w), n]),
);

const GLYPHS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
// "1 1/2", "1/4", "2.5", "3", "½": never a percentage ("100%").
const NUMBER = String.raw`\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛]`;
const VOLUME_UNITS: readonly [RegExp, VolumeKey][] = [
  [/^כוס/, 'cup'],
  [/^כפות|^כף$/, 'tbsp'],
  [/^כפי/, 'tsp'],
  [/^ליטר/, 'l'],
  [/^מ["״]?ל$/, 'ml'],
];
const VOLUME_IN_NAME = new RegExp(String.raw`(${NUMBER})\s*(כוסות|כוס|כפות|כף|כפיות|כפית|מ["״]ל|מל|ליטרים|ליטר)(?![א-ת])`, 'u');
const NUMBER_RE = new RegExp(String.raw`(?:${NUMBER})(?!\s*%)(?![\d/])`, 'gu');

function numberOf(text: string): number | null {
  const t = text.trim();
  const glyph = GLYPHS[t];
  if (glyph !== undefined) return glyph;
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / (Number(mixed[3]) || 1);
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) return Number(frac[1]) / (Number(frac[2]) || 1);
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Replaces each number with one token ("q2p5" = 2.5) so that "1/4" survives the normalisation. */
function tokenizeNumbers(raw: string): string {
  return raw.replace(NUMBER_RE, (m) => {
    const n = numberOf(m);
    return n === null ? m : ` q${String(Math.round(n * 1000)).replace('-', 'm')} `;
  });
}

function countOfToken(t: string): number | null {
  const q = /^q(\d+)$/.exec(t);
  if (q) return Number(q[1]) / 1000;
  const bare = WORD_COUNT.get(t) ?? (t.length > 2 && t.startsWith('מ') ? WORD_COUNT.get(t.slice(1)) : undefined);
  return bare ?? null;
}

function fruitOfToken(t: string) {
  const forms = (word: string) => FRUITS.find((f) => f.forms.some((x) => normalizeText(x) === word));
  return forms(t) ?? (t.length > 3 && 'מושבלכה'.includes(t.charAt(0)) ? forms(t.slice(1)) : undefined);
}

const wholeFruit = (n: number) => Math.min(MAX_FRUIT, Math.max(1, Math.ceil(n - 1e-9)));

/** Volume written inside the name ("1/4 כוס מיץ תפוזים"), in ml; null when there is none. */
function volumeInName(raw: string): number | null {
  const m = VOLUME_IN_NAME.exec(raw);
  if (!m) return null;
  const n = numberOf(m[1] ?? '');
  const unit = VOLUME_UNITS.find(([re]) => re.test(m[2] ?? ''))?.[1];
  return n === null || !unit ? null : convertVolume(n, unit, 'ml');
}

/**
 * "מיץ מלימון אחד", "מיץ מ-2 לימונים", "2 כפות מיץ לימון טרי", "1/4 כוס מיץ תפוזים", "גרידה מלימון
 * אחד" as whole fruits. `qty` / `unitKey` are the ingredient's own amount (unit systemKey, or null);
 * `nameFactor` scales a count written inside the name when the recipe is scaled to more servings.
 * Null when it is not juice or zest of one of the fruits, or when it is bottled / preserved.
 */
export function juiceToFruit(name: string, qty: number | null, unitKey: string | null, nameFactor = 1): FruitLine | null {
  const tokens = normalizeText(tokenizeNumbers(name)).split(' ').filter(Boolean);
  const at = tokens.findIndex((t) => fruitOfToken(t));
  const fruit = at >= 0 ? fruitOfToken(tokens[at] ?? '') : undefined;
  if (!fruit) return null;
  const isJuice = tokens.some((t) => JUICE.has(t));
  const isZest = tokens.some((t) => ZEST.has(t));
  if (!isJuice && !isZest) return null;
  if (tokens.some((t) => NOT_SQUEEZED.has(t) || NOT_SQUEEZED.has(t.slice(1)))) return null;
  const perFruitMl = isZest && !isJuice ? ZEST_ML : fruit.juiceMl;
  const line = (n: number): FruitLine => ({ fruit: fruit.id, name: fruit.name, qty: wholeFruit(n) });

  // 1. A measured amount: the ingredient's own, else one written in the name.
  let ml: number | null = null;
  if (qty !== null && Number.isFinite(qty) && unitKey) {
    if (isVolumeKey(unitKey)) ml = convertVolume(Math.max(0, qty), unitKey, 'ml');
    else if (isMassKey(unitKey)) ml = convertMass(Math.max(0, qty), unitKey, 'g'); // 1 g of juice ~ 1 ml
  } else if (qty === null) {
    ml = volumeInName(name);
  }
  if (ml !== null) return isJuice && ml > MAX_JUICE_ML ? null : line(ml / perFruitMl);

  // 2. A fruit count: written in the name (scaled with the servings) and/or the ingredient's own count.
  let written: number | null = null;
  for (const d of [-1, 1, -2, 2]) {
    const found = countOfToken(tokens[at + d] ?? '');
    if (found !== null) {
      written = found;
      break;
    }
  }
  const own = qty !== null && Number.isFinite(qty) && (unitKey === null || unitKey === 'piece') ? Math.max(0, qty) : null;
  if (own !== null && own > 0) return line((written ?? 1) * own);
  return line((written ?? 1) * (Number.isFinite(nameFactor) && nameFactor > 0 ? nameFactor : 1));
}
