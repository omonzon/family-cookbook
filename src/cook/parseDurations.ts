/**
 * Finds cooking durations ("40 דקות", "שעה וחצי", "1 hour 20 minutes") in free
 * text and returns their spans in the ORIGINAL string (niqqud and bidi marks
 * included), the length in seconds and a short Hebrew label for a timer chip.
 *
 * Deliberate choices:
 *  - ranges use the upper bound ("40-45 דקות" -> 45 min);
 *  - "לילה" / "overnight" is not a timer (ambiguous), nor is a bare "שנייה";
 *  - temperatures, quantities and years never match because a time unit is required.
 */

export interface DurationMatch {
  /** Index of the first character in the original text. */
  start: number;
  /** Index just after the last character in the original text. */
  end: number;
  seconds: number;
  label: string;
}

/** Hard cap: anything longer than this is almost certainly not a kitchen timer. */
const MAX_SECONDS = 100 * 3600;

// ---------------------------------------------------------------------------
// Normalisation: strip niqqud / bidi marks, unify dashes and apostrophes,
// lowercase. `map[i]` is the index in the original text of normalised char i.
// ---------------------------------------------------------------------------

function isNiqqud(code: number): boolean {
  return (
    (code >= 0x0591 && code <= 0x05bd) ||
    code === 0x05bf ||
    code === 0x05c1 ||
    code === 0x05c2 ||
    code === 0x05c4 ||
    code === 0x05c5 ||
    code === 0x05c7
  );
}

function isBidiMark(code: number): boolean {
  return code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0x061c;
}

function isDash(code: number): boolean {
  return code === 0x05be || (code >= 0x2010 && code <= 0x2015) || code === 0x2212 || code === 0xfe58 || code === 0xff0d;
}

function isApostrophe(code: number): boolean {
  return code === 0x05f3 || code === 0x2018 || code === 0x2019 || code === 0x02bc || code === 0x0060 || code === 0x00b4;
}

interface Normalised {
  norm: string;
  map: number[];
}

function normalise(text: string): Normalised {
  const out: string[] = [];
  const map: number[] = [];
  const push = (ch: string, i: number) => {
    out.push(ch);
    map.push(i);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    const code = ch.charCodeAt(0);
    if (code < 0x80) {
      const lower = ch.toLowerCase();
      push(lower.length === 1 ? lower : ch, i);
      continue;
    }
    if (isBidiMark(code)) continue;
    if (isNiqqud(code)) continue;
    if (isDash(code)) {
      push('-', i);
      continue;
    }
    if (isApostrophe(code)) {
      push("'", i);
      continue;
    }
    if (code === 0xa0 || code === 0x2009 || code === 0x202f || code === 0x2007 || code === 0x2008 || code === 0x200a) {
      push(' ', i);
      continue;
    }
    // Presentation forms (precomposed dagesh etc.) decompose into base + niqqud.
    if (code >= 0xfb1d && code <= 0xfb4f) {
      for (const part of ch.normalize('NFD')) {
        const pc = part.charCodeAt(0);
        if (!isNiqqud(pc)) push(part, i);
      }
      continue;
    }
    push(ch, i);
  }
  return { norm: out.join(''), map };
}

// ---------------------------------------------------------------------------
// Number words
// ---------------------------------------------------------------------------

const HE_UNITS: Record<string, number> = {
  אחד: 1,
  אחת: 1,
  שתיים: 2,
  שתים: 2,
  שניים: 2,
  שנים: 2,
  שלוש: 3,
  שלושה: 3,
  ארבע: 4,
  ארבעה: 4,
  חמש: 5,
  חמישה: 5,
  שש: 6,
  שישה: 6,
  שבע: 7,
  שבעה: 7,
  שמונה: 8,
  תשע: 9,
  תשעה: 9,
};

const HE_TENS: Record<string, number> = {
  עשרים: 20,
  שלושים: 30,
  ארבעים: 40,
  חמישים: 50,
  שישים: 60,
  שבעים: 70,
  שמונים: 80,
  תשעים: 90,
};

/** Standalone words that may stand before a unit ("אחת" is left out: "דקה אחת" has its own rule). */
const HE_STANDALONE: Record<string, number> = {
  שתי: 2,
  שני: 2,
  שתיים: 2,
  שתים: 2,
  שלוש: 3,
  שלושה: 3,
  ארבע: 4,
  ארבעה: 4,
  חמש: 5,
  חמישה: 5,
  שש: 6,
  שישה: 6,
  שבע: 7,
  שבעה: 7,
  שמונה: 8,
  תשע: 9,
  תשעה: 9,
  עשר: 10,
  עשרה: 10,
};

const EN_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  'forty-five': 45,
  forty: 40,
  fifty: 50,
  sixty: 60,
  ninety: 90,
};

/** Every phrase accepted as a number word, normalised to single spaces, mapped to its value. */
const WORD_VALUES = new Map<string, number>();
for (const [w, v] of Object.entries(HE_STANDALONE)) WORD_VALUES.set(w, v);
for (const [w, v] of Object.entries(EN_WORDS)) WORD_VALUES.set(w, v);
for (const [t, tv] of Object.entries(HE_TENS)) {
  WORD_VALUES.set(t, tv);
  for (const [u, uv] of Object.entries(HE_UNITS)) {
    WORD_VALUES.set(`${t} ו${u}`, tv + uv);
    WORD_VALUES.set(`${t} ו-${u}`, tv + uv);
  }
}
for (const [u, uv] of Object.entries(HE_UNITS)) {
  for (const ten of ['עשרה', 'עשר']) WORD_VALUES.set(`${u} ${ten}`, 10 + uv);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SP = '[ \\t]';
const WORD_RE = [...WORD_VALUES.keys()]
  .sort((a, b) => b.length - a.length)
  .map((w) => escapeRe(w).replace(/ /g, `${SP}+`))
  .join('|');

const DEC = '(?:[.,]\\d{1,2}(?!\\d))?';
const DIGITS = `\\d+${SP}+\\d{1,2}/\\d{1,2}|\\d{1,2}/\\d{1,2}|\\d+${DEC}${SP}?½|\\d+${DEC}|½`;
const AND_HALF = `(?:\\d+|one|two|three)${SP}+and${SP}+a${SP}+half`;
const NUM = `(?:${AND_HALF}|${DIGITS}|${WORD_RE})`;
const SEP = `(?:${SP}*-${SP}*|${SP}+to${SP}+|${SP}+עד${SP}+)`;
/** Either a range (a, b) or a single number (n). */
const QTY = `(?:(?<a>${NUM})${SEP}(?<b>${NUM})|(?<n>${NUM}))`;

function parseNumber(raw: string): number {
  const s = raw.trim().replace(/[ \t]+/g, ' ');
  const known = WORD_VALUES.get(s);
  if (known !== undefined) return known;
  let m = /^(\d+) (\d{1,2})\/(\d{1,2})$/.exec(s);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (m) return Number(m[1]) / Number(m[2]);
  m = /^(\d+(?:[.,]\d{1,2})?) ?½$/.exec(s);
  if (m) return Number((m[1] ?? '0').replace(',', '.')) + 0.5;
  if (s === '½') return 0.5;
  m = /^(\d+|one|two|three) and a half$/.exec(s);
  if (m) {
    const base = /^\d+$/.test(m[1] ?? '') ? Number(m[1]) : (WORD_VALUES.get(m[1] ?? '') ?? 0);
    return base + 0.5;
  }
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------------------
// Atoms: one "quantity + unit" occurrence, found by regexes per unit class
// ---------------------------------------------------------------------------

type UnitClass = 'h' | 'm' | 's';
const RANK: Record<UnitClass, number> = { s: 0, m: 1, h: 2 };
const UNIT_SECONDS: Record<UnitClass, number> = { s: 1, m: 60, h: 3600 };
const UNIT_ABBR: Record<UnitClass, string> = { s: 'שנ׳', m: 'דק׳', h: 'שע׳' };

interface Atom {
  /** Normalised indices; `start` includes a leading conjunction "ו". */
  start: number;
  end: number;
  connLen: number;
  seconds: number;
  cls: UnitClass;
  range: { lo: number; hi: number } | null;
  /** Plain integer amount of one unit with no tail ("40 דקות"), for a faithful label. */
  single: number | null;
  /** Ends with "וחצי" / "ורבע" / "and a half": never merged with a following part. */
  closed: boolean;
}

const LB = '(?<![\\p{L}\\p{N}.,/:])';
const RB = '(?![\\p{L}\\p{N}])';
const CONN = '(?<conn>ו-?)?';
const APPROX_NUM = `(?<kh>כ-?${SP}?)?`;
const APPROX_WORD = '(?<kh>כ-?)?';
const QUANTITY_NOUNS = 'כוס|כוסות|כף|כפות|כפית|כפיות|ליטר|קילו|גרם|שעה|דקה';
const TAIL_BLOCK = `(?!${SP}+(?:${QUANTITY_NOUNS})${RB})`;
const TAIL_HE_H = `(?:${SP}+ו(?<t>חצי|רבע)${RB}${TAIL_BLOCK})?`;
const TAIL_HE_M = `(?:${SP}+ו(?<t>חצי)${RB}${TAIL_BLOCK})?`;
const TAIL_EN = `(?<te>${SP}+and${SP}+a${SP}+half${RB})?`;

const UNITS = {
  h: { he: "שעות|שעה|שע'?", en: 'hours?|hrs?' },
  m: { he: "דקות|דקה|דק'?", en: 'minutes?|mins?' },
  s: { he: "שניות|שנייה|שניה|שנ'", en: 'seconds?|secs?' },
} as const;

function qtyRegex(cls: UnitClass): RegExp {
  const u = UNITS[cls];
  const tail = cls === 'h' ? TAIL_HE_H : cls === 'm' ? TAIL_HE_M : '';
  const tailEn = cls === 's' ? '' : TAIL_EN;
  // Hebrew units may touch the number ("40דקות"); English ones may be hyphenated ("40-minute").
  const body =
    `(?:${SP}*(?:${u.he})${RB}${tail}|${SP}*-?${SP}*(?:${u.en})${RB}${tailEn})`;
  return new RegExp(`${LB}${CONN}${APPROX_NUM}${QTY}${body}`, 'gu');
}

const QTY_RE: Record<UnitClass, RegExp> = { h: qtyRegex('h'), m: qtyRegex('m'), s: qtyRegex('s') };

/** חצי שעה / רבע שעה / חצי דקה / שלושת רבעי שעה */
const HE_FRACTION_RE = new RegExp(
  `${LB}${CONN}${APPROX_WORD}(?<w>חצי|רבע|שלושת${SP}+רבעי)${SP}+(?<u>שעה|דקה)${RB}`,
  'gu',
);

/** שעה / שעתיים (alone), with optional "אחת" and "וחצי"/"ורבע" tails. */
const HE_BARE_H_RE = new RegExp(
  `${LB}${CONN}${APPROX_WORD}(?<w>שעתיים|שעה)${RB}(?:${SP}+אחת${RB})?${TAIL_HE_H}`,
  'gu',
);

/** דקה (alone), with optional "אחת" and "וחצי" tail. */
const HE_BARE_M_RE = new RegExp(`${LB}${CONN}${APPROX_WORD}(?<w>דקה)${RB}(?:${SP}+אחת${RB})?${TAIL_HE_M}`, 'gu');

/** half an hour / half a minute / a quarter of an hour */
const EN_FRACTION_RE = new RegExp(
  `${LB}(?:(?<half>half${SP}+(?:an?${SP}+)?(?<hu>hour|minute))|(?<quarter>(?:a${SP}+)?quarter${SP}+(?:of${SP}+an?${SP}+)?hour))${RB}`,
  'gu',
);

/** an hour / a minute (with "and a half") */
const EN_BARE_RE = new RegExp(`${LB}an?${SP}+(?<u>hour|minute)${RB}${TAIL_EN}`, 'gu');

function connLength(g: Record<string, string | undefined>): number {
  return g['conn']?.length ?? 0;
}

function tailSeconds(cls: UnitClass, g: Record<string, string | undefined>): number {
  const half = cls === 'h' ? 1800 : 30;
  const quarter = cls === 'h' ? 900 : 0;
  if (g['t'] === 'חצי') return half;
  if (g['t'] === 'רבע') return quarter;
  if (g['te'] !== undefined) return half;
  return 0;
}

function collectQuantityAtoms(norm: string, cls: UnitClass, out: Atom[]): void {
  for (const m of norm.matchAll(QTY_RE[cls])) {
    const g = m.groups ?? {};
    const start = m.index;
    const end = start + m[0].length;
    let value: number;
    let range: Atom['range'] = null;
    if (g['a'] !== undefined && g['b'] !== undefined) {
      const lo = parseNumber(g['a']);
      const hi = parseNumber(g['b']);
      value = Math.max(lo, hi);
      if (lo !== hi) range = { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
    } else {
      value = parseNumber(g['n'] ?? '');
    }
    const tail = tailSeconds(cls, g);
    const seconds = Math.round(value * UNIT_SECONDS[cls]) + tail;
    out.push({
      start,
      end,
      connLen: connLength(g),
      seconds,
      cls,
      range,
      single: !range && tail === 0 && Number.isInteger(value) ? value : null,
      closed: tail > 0,
    });
  }
}

function collectNamedAtoms(norm: string, out: Atom[]): void {
  for (const m of norm.matchAll(HE_FRACTION_RE)) {
    const g = m.groups ?? {};
    const cls: UnitClass = g['u'] === 'שעה' ? 'h' : 'm';
    const unit = UNIT_SECONDS[cls];
    const factor = g['w'] === 'חצי' ? 0.5 : g['w'] === 'רבע' ? 0.25 : 0.75;
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      connLen: connLength(g),
      seconds: Math.round(unit * factor),
      cls,
      range: null,
      single: null,
      closed: true,
    });
  }
  for (const [re, cls] of [
    [HE_BARE_H_RE, 'h'],
    [HE_BARE_M_RE, 'm'],
  ] as const) {
    for (const m of norm.matchAll(re)) {
      const g = m.groups ?? {};
      const base = g['w'] === 'שעתיים' ? 7200 : UNIT_SECONDS[cls];
      const tail = tailSeconds(cls, g);
      out.push({
        start: m.index,
        end: m.index + m[0].length,
        connLen: connLength(g),
        seconds: base + tail,
        cls,
        range: null,
        single: tail === 0 ? base / UNIT_SECONDS[cls] : null,
        closed: tail > 0,
      });
    }
  }
  for (const m of norm.matchAll(EN_FRACTION_RE)) {
    const g = m.groups ?? {};
    const cls: UnitClass = g['quarter'] !== undefined || g['hu'] === 'hour' ? 'h' : 'm';
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      connLen: 0,
      seconds: g['quarter'] !== undefined ? 900 : cls === 'h' ? 1800 : 30,
      cls,
      range: null,
      single: null,
      closed: true,
    });
  }
  for (const m of norm.matchAll(EN_BARE_RE)) {
    const g = m.groups ?? {};
    const cls: UnitClass = g['u'] === 'hour' ? 'h' : 'm';
    const tail = tailSeconds(cls, g);
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      connLen: 0,
      seconds: UNIT_SECONDS[cls] + tail,
      cls,
      range: null,
      single: tail === 0 ? 1 : null,
      closed: tail > 0,
    });
  }
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function fmtNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function labelFromSeconds(total: number): string {
  if (total < 60) return `${total} ${UNIT_ABBR.s}`;
  if (total === 90) return 'דקה וחצי';
  if (total % 60 !== 0) {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    if (mins < 60) return `${mins}:${pad2(secs)} ${UNIT_ABBR.m}`;
    return `${Math.floor(mins / 60)}:${pad2(mins % 60)}:${pad2(secs)} ${UNIT_ABBR.h}`;
  }
  const mins = total / 60;
  if (mins < 60) {
    if (mins === 1) return 'דקה';
    if (mins === 15) return 'רבע שעה';
    if (mins === 30) return 'חצי שעה';
    return `${mins} ${UNIT_ABBR.m}`;
  }
  const h = Math.floor(mins / 60);
  const mm = mins % 60;
  if (mm === 0) return h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} ${UNIT_ABBR.h}`;
  if (mm === 30 && h === 1) return 'שעה וחצי';
  if (mm === 30 && h === 2) return 'שעתיים וחצי';
  if (mm === 15 && h === 1) return 'שעה ורבע';
  return `${h}:${pad2(mm)} ${UNIT_ABBR.h}`;
}

function labelFor(parts: Atom[], seconds: number): string {
  const a = parts[0];
  if (parts.length === 1 && a) {
    if (a.range) return `${fmtNumber(a.range.lo)}–${fmtNumber(a.range.hi)} ${UNIT_ABBR[a.cls]}`;
    if (a.single !== null) {
      if (a.single === 1) return a.cls === 'h' ? 'שעה' : a.cls === 'm' ? 'דקה' : 'שנייה';
      if (a.single === 2 && a.cls === 'h') return 'שעתיים';
      return `${a.single} ${UNIT_ABBR[a.cls]}`;
    }
  }
  return labelFromSeconds(seconds);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function resolveOverlaps(atoms: Atom[]): Atom[] {
  atoms.sort((x, y) => x.start - y.start || y.end - x.end);
  const kept: Atom[] = [];
  let lastEnd = -1;
  for (const a of atoms) {
    if (a.start < lastEnd) continue;
    kept.push(a);
    lastEnd = a.end;
  }
  return kept;
}

const MERGE_GAP = new RegExp(`^${SP}*$`);
const MERGE_GAP_AND = new RegExp(`^${SP}+and${SP}+$`);

function canMerge(norm: string, prev: Atom, cur: Atom): boolean {
  if (prev.closed || prev.range || cur.range) return false;
  if (RANK[prev.cls] <= RANK[cur.cls]) return false;
  const gap = norm.slice(prev.end, cur.start);
  if (cur.connLen > 0) return MERGE_GAP.test(gap);
  return MERGE_GAP.test(gap) || MERGE_GAP_AND.test(gap);
}

export function parseDurations(text: string): DurationMatch[] {
  if (typeof text !== 'string' || text.length === 0) return [];
  const { norm, map } = normalise(text);
  if (norm.length === 0) return [];

  const atoms: Atom[] = [];
  collectQuantityAtoms(norm, 'h', atoms);
  collectQuantityAtoms(norm, 'm', atoms);
  collectQuantityAtoms(norm, 's', atoms);
  collectNamedAtoms(norm, atoms);
  const kept = resolveOverlaps(atoms.filter((a) => a.seconds > 0));

  const groups: Atom[][] = [];
  for (const atom of kept) {
    const group = groups[groups.length - 1];
    const prev = group?.[group.length - 1];
    if (group && prev && canMerge(norm, prev, atom)) group.push(atom);
    else groups.push([atom]);
  }

  const result: DurationMatch[] = [];
  for (const group of groups) {
    const first = group[0];
    const last = group[group.length - 1];
    if (!first || !last) continue;
    const seconds = group.reduce((sum, a) => sum + a.seconds, 0);
    if (seconds <= 0 || seconds > MAX_SECONDS) continue;
    // A conjunction "ו" is part of the span only when it joins two parts.
    const normStart = first.start + first.connLen;
    const start = map[normStart];
    const lastIdx = map[last.end - 1];
    if (start === undefined || lastIdx === undefined) continue;
    let end = lastIdx + 1;
    while (end < text.length && isNiqqud(text.charCodeAt(end))) end++;
    result.push({ start, end, seconds, label: labelFor(group, seconds) });
  }
  return result;
}
