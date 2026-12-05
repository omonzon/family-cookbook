import { normalizeText } from '../model/normalize';
import { searchTerms } from './tokenize';

export interface Segment {
  text: string;
  hit: boolean;
}

// Whole words of the ORIGINAL text are marked when any form of the word equals, or (for forms of
// 2+ letters) starts with, a form of a term: the same rule the index uses (prefix search), so what
// is marked is what matched. Positions are mapped back from the normalised word to the original
// string, so niqqud (zero-width in the normalised text), final letters and case do not matter.
// Output is plain strings; nothing here produces HTML.

const NIQQUD = /^[֑-ֽֿ-ׇ]$/;
const QUOTE = /^['"`׳״‘’“”]$/;

interface WordSpan {
  start: number;
  end: number;
  norm: string;
}

/** Splits text into words with their [start, end) range in the original string. */
function wordSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const cache = new Map<string, string>();
  let start = -1;
  let end = -1;
  let norm = '';
  const close = () => {
    if (start >= 0 && norm) spans.push({ start, end, norm });
    start = -1;
    end = -1;
    norm = '';
  };
  let i = 0;
  for (const ch of text) {
    const next = i + ch.length;
    if (NIQQUD.test(ch)) {
      if (start >= 0) end = next; // trailing vowel marks belong to the word
    } else if (!QUOTE.test(ch)) {
      let n = cache.get(ch);
      if (n === undefined) {
        n = normalizeText(ch);
        cache.set(ch, n);
      }
      if (n === '') {
        close();
      } else {
        if (start < 0) start = i;
        norm += n;
        end = next;
      }
    }
    i = next;
  }
  close();
  return spans;
}

/** Splits `text` into consecutive segments, marking the words that match any of `terms`. Empty text gives []. */
export function highlightSegments(text: string, terms: string[]): Segment[] {
  if (text === '') return [];
  const wanted = new Set<string>();
  for (const t of terms) for (const v of searchTerms(t)) wanted.add(v);
  if (wanted.size === 0) return [{ text, hit: false }];
  const prefixes = [...wanted].filter((v) => v.length >= 2);

  const ranges: [number, number][] = [];
  for (const span of wordSpans(text)) {
    const forms = searchTerms(span.norm);
    const hit = forms.some((f) => wanted.has(f) || prefixes.some((p) => f.startsWith(p)));
    if (!hit) continue;
    const last = ranges[ranges.length - 1];
    if (last && span.start <= last[1]) last[1] = Math.max(last[1], span.end);
    else ranges.push([span.start, span.end]);
  }
  if (ranges.length === 0) return [{ text, hit: false }];

  const out: Segment[] = [];
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s > pos) out.push({ text: text.slice(pos, s), hit: false });
    out.push({ text: text.slice(s, e), hit: true });
    pos = e;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out;
}
