import { labelKey, normalizeText } from '../model/normalize';
import { findBySystemKey, type OptionItem } from '../model/options';
import { LIMITS, newId } from '../model/recipe';
import { parseQty, qtyToText } from '../model/qty';
import type { FormItem } from './editorForm';

// UX C1: "paste an ingredient list". One line per ingredient → editor rows. Pure: no DOM, no state.
// Units are matched through the same normaliser the option lists use (labelKey), by label; a few
// abbreviations and English names are matched by the unit's systemKey, so they work whatever the
// family called the unit. A unit the family doesn't have stays in the name.

export interface ParsedGroup {
  /** null: the lines before any heading (they go into the group the text was pasted into). */
  title: string | null;
  items: FormItem[];
}
export interface ParsedLines {
  groups: ParsedGroup[];
  /** Lines that would have been rows, left out because of the room left in the recipe. */
  dropped: number;
}

const FRAC = '¼½¾⅓⅔⅛';
const NUM = `(?:\\d+(?:[.,]\\d+)?(?:\\s*[${FRAC}]|\\s+\\d+\\/\\d+)?|\\d+\\/\\d+|[${FRAC}])`;
/** A leading quantity, optionally a range ("1–2"); it must be followed by a space, a letter or "(". */
const LEADING_QTY = new RegExp(`^(${NUM})(?:\\s*[–—-]\\s*(${NUM}))?(?=$|[\\s\\p{L}(])`, 'u');
const BULLET = /^\s*[*•·▪●–—-]+\s*/u;
const NUMBERING = /^\s*\d+[.)](?:\s+|$)/;
const PARENS = /[(（]([^()（）]*)[)）]/g;

/** Abbreviations and English names, by unit systemKey, in the normalised form (see normalizeText). */
const ALIASES: Record<string, string[]> = {
  g: ['g', 'gr', 'gram', 'grams', 'גר', 'גרמ'],
  kg: ['kg', 'kgs', 'kilo', 'kilos', 'קג', 'קילו', 'קילוגרמ'],
  ml: ['ml', 'מל', 'מיליליטר'],
  l: ['l', 'liter', 'litre', 'liters', 'litres'],
  cup: ['cup', 'cups'],
  tbsp: ['tbsp', 'tbs', 'tablespoon', 'tablespoons'],
  tsp: ['tsp', 'teaspoon', 'teaspoons'],
  piece: ['unit', 'units', 'pcs', 'pc', 'יח'],
  clove: ['clove', 'cloves', 'שיני', 'שיניימ'],
  pinch: ['pinch'],
};
const ALIAS_KEY = new Map<string, string>(Object.entries(ALIASES).flatMap(([key, words]) => words.map((w) => [w, key] as const)));

interface UnitIndex {
  byKey: Map<string, OptionItem>;
  units: readonly OptionItem[];
}
function indexUnits(units: readonly OptionItem[]): UnitIndex {
  const live = units.filter((u) => !u.archived && u.label.trim());
  const byKey = new Map<string, OptionItem>();
  for (const u of live) {
    const k = labelKey(u.label);
    if (k && !byKey.has(k)) byKey.set(k, u);
  }
  return { byKey, units: live };
}

/** The family's unit a typed word stands for, or undefined. */
function unitFor(words: string[], idx: UnitIndex): OptionItem | undefined {
  const typed = words.join(' ');
  const key = labelKey(typed);
  if (!key) return undefined;
  const hit = idx.byKey.get(key);
  if (hit) return hit;
  if (words.length > 1) return undefined;
  // "כפיות" → "כפית" (the plural's stem is not the singular's)
  const plain = normalizeText(typed);
  if (plain.endsWith('יות')) {
    const singular = idx.byKey.get(labelKey(`${plain.slice(0, -3)}ית`));
    if (singular) return singular;
  }
  const sys = ALIAS_KEY.get(plain);
  return sys ? findBySystemKey(idx.units, sys) : undefined;
}

const LONGEST_UNIT = 3; // words ("לפי הטעם")

function readQty(rest: string): { qtyText: string; note: string; rest: string } | null {
  const m = LEADING_QTY.exec(rest);
  if (!m?.[1]) return null;
  // "1,250" is a thousand, "1,5" is one and a half.
  const thousands = (s: string) => (/^\d{1,3}(?:,\d{3})+$/.test(s) ? s.replaceAll(',', '') : s);
  const qty = parseQty(thousands(m[1]));
  if (qty === undefined || qty === null) return null;
  return { qtyText: qtyToText(qty), note: m[2] ? m[0].trim() : '', rest: rest.slice(m[0].length).trim() };
}

function cut(s: string, max: number): string {
  return s.length > max ? s.slice(0, max).trimEnd() : s;
}

function parseLine(raw: string, idx: UnitIndex): Omit<FormItem, 'id'> | null {
  let line = raw.replace(BULLET, '').replace(NUMBERING, '').trim();
  const q = readQty(line);
  let qtyText = '';
  const notes: string[] = [];
  if (q) {
    qtyText = q.qtyText;
    if (q.note) notes.push(q.note);
    line = q.rest;
  }
  // Text in parentheses is a note, wherever it stands; the rest of the line is unit and name.
  line = line.replace(PARENS, (_, inner: string) => {
    if (inner.trim()) notes.push(inner.trim());
    return ' ';
  });
  const comma = line.indexOf(',');
  if (comma >= 0) {
    const after = line.slice(comma + 1).trim();
    if (after) notes.push(after);
    line = line.slice(0, comma);
  }
  line = line.replace(/\s+/g, ' ').trim();

  let unitId: string | null = null;
  let name = line;
  const words = line.split(' ').filter(Boolean);
  for (let n = Math.min(LONGEST_UNIT, words.length - 1); n >= 1; n--) {
    const u = unitFor(words.slice(0, n), idx);
    if (u) {
      unitId = u.id;
      name = words.slice(n).join(' ');
      break;
    }
  }
  // At least one word is left for the name, so "2 כוסות" is a name ("כוסות"), not a unit with nothing in it.
  name = cut(name, LIMITS.ingredientName);
  if (!/\p{L}/u.test(name)) return null;
  return { qtyText, unitId, name, note: cut(notes.join(', '), LIMITS.ingredientNote) };
}

/** Most of a pasted text that is read, and of one line (a ruined paste must not stall the page). */
export const MAX_TEXT_CHARS = 20_000;
export const MAX_LINE_CHARS = 400;

// Direction marks and a byte-order mark come along with text copied from a phone or a page; built from code points.
const cp = (n: number) => String.fromCodePoint(n);
const BIDI_MARKS = new RegExp(`[${cp(0x200e)}${cp(0x200f)}${cp(0x202a)}-${cp(0x202e)}${cp(0x2066)}-${cp(0x2069)}${cp(0xfeff)}]`, 'g');

/** A heading: it ends with ":" (or the full-width one), has no other colon and has a letter. String operations only. */
function isHeading(line: string): boolean {
  const last = line.at(-1);
  if (last !== ':' && last !== '：') return false;
  const body = line.slice(0, -1);
  return !body.includes(':') && !body.includes('：') && /\p{L}/u.test(body);
}

/**
 * `text` → groups of rows. A line ending with ":" is a group heading. At most `maxItems` rows come
 * back (default: the recipe limit); the rest is counted in `dropped`. Empty groups are left out.
 */
export function parseIngredientLines(text: string, units: readonly OptionItem[], maxItems: number = LIMITS.ingredients): ParsedLines {
  const idx = indexUnits(units);
  const groups: ParsedGroup[] = [];
  let current: ParsedGroup = { title: null, items: [] };
  const flush = () => {
    if (current.items.length > 0) groups.push(current);
  };
  let kept = 0;
  let dropped = 0;
  for (const rawLine of text.slice(0, MAX_TEXT_CHARS).split(/\r\n|\r|\n/)) {
    const raw = rawLine.slice(0, MAX_LINE_CHARS).replace(BIDI_MARKS, '');
    const line = raw.replace(BULLET, '').replace(NUMBERING, '').trim();
    if (!line) continue;
    if (isHeading(line)) {
      flush();
      current = { title: cut(line.slice(0, -1).replace(/\s+/g, ' ').trim(), LIMITS.groupTitle), items: [] };
      continue;
    }
    const item = parseLine(raw, idx);
    if (!item) continue;
    if (kept >= Math.max(0, maxItems)) {
      dropped += 1;
      continue;
    }
    kept += 1;
    current.items.push({ id: newId(), ...item });
  }
  flush();
  return { groups, dropped };
}
