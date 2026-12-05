import { describe, expect, it } from 'vitest';
import { highlightSegments } from './segments';

const joined = (segs: { text: string }[]) => segs.map((s) => s.text).join('');
const hits = (segs: { text: string; hit: boolean }[]) => segs.filter((s) => s.hit).map((s) => s.text);

describe('highlightSegments', () => {
  it('highlights the original pointed word exactly', () => {
    const text = 'עוּגַת שְׁמָרִים';
    const segs = highlightSegments(text, ['שמרים']);
    expect(hits(segs)).toEqual(['שְׁמָרִים']);
    expect(joined(segs)).toBe(text);
    expect(segs.map((s) => s.hit)).toEqual([false, true]);
  });

  it('ignores final letters, niqqud and case differences', () => {
    expect(hits(highlightSegments('מָרָק עוֹף', ['מרק']))).toEqual(['מָרָק']);
    expect(hits(highlightSegments('Olive OIL, fresh', ['oil']))).toEqual(['OIL']);
    expect(hits(highlightSegments('סלט שומשום', ['שומשום']))).toEqual(['שומשום']);
  });

  it('matches stems, plurals and prefixed forms of a term', () => {
    expect(hits(highlightSegments('מרק עוף', ['מרקים']))).toEqual(['מרק']);
    expect(hits(highlightSegments('המרק של סבתא', ['מרק']))).toEqual(['המרק']);
    expect(hits(highlightSegments('2 Eggs and egg', ['egg']))).toEqual(['Eggs', 'egg']);
    expect(hits(highlightSegments('ובצל קצוץ', ['בצל']))).toEqual(['ובצל']);
  });

  it('merges overlapping terms into one segment', () => {
    const segs = highlightSegments('עוגת שמרים', ['שמרים', 'שמר', 'מרים']);
    expect(hits(segs)).toEqual(['שמרים']);
    expect(segs).toHaveLength(2);
  });

  it('highlights several separate words and keeps the order', () => {
    const text = 'מרק עוף של סבתא, מרק עדשים';
    const segs = highlightSegments(text, ['מרק', 'עדשים']);
    expect(joined(segs)).toBe(text);
    expect(hits(segs)).toEqual(['מרק', 'מרק', 'עדשים']);
  });

  it('returns one plain segment when there are no terms or no match', () => {
    expect(highlightSegments('מרק עוף', [])).toEqual([{ text: 'מרק עוף', hit: false }]);
    expect(highlightSegments('מרק עוף', ['', '  '])).toEqual([{ text: 'מרק עוף', hit: false }]);
    expect(highlightSegments('מרק עוף', ['דג'])).toEqual([{ text: 'מרק עוף', hit: false }]);
    expect(highlightSegments('', ['מרק'])).toEqual([]);
  });

  it('keeps markup as plain text', () => {
    const text = 'x <script>alert("מרק")</script> y';
    const segs = highlightSegments(text, ['מרק', 'script']);
    expect(joined(segs)).toBe(text);
    expect(hits(segs)).toEqual(['script', 'מרק', 'script']);
    expect(segs.every((s) => typeof s.text === 'string')).toBe(true);
  });

  it('does not treat a quote inside a word as a break', () => {
    expect(hits(highlightSegments("צ'יפס חם", ['ציפס']))).toEqual(["צ'יפס"]);
  });

  it('handles very long text quickly', () => {
    const text = 'מָרָק עוף בצל '.repeat(400);
    const t0 = performance.now();
    const segs = highlightSegments(text, ['מרק', 'בצל']);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(joined(segs)).toBe(text);
    expect(hits(segs)).toHaveLength(800);
  });
});
