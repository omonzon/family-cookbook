import { describe, expect, it } from 'vitest';
import { searchTerms } from './tokenize';

describe('searchTerms', () => {
  it('normalises niqqud and final letters, so pointed and plain forms collide', () => {
    expect(searchTerms('מָרָק')).toEqual(searchTerms('מרק'));
    expect(searchTerms('מרק')).toEqual(['מרק']);
  });

  it('adds the stem of Hebrew plurals and feminine words', () => {
    // normalised "ים" is "ימ" (final mem folded)
    expect(searchTerms('מרקים')).toEqual(['מרקימ', 'מרק', 'רקימ']); // "רקימ" is the prefix-less form; its stem "רק" is too short to keep
    expect(searchTerms('עוגות')).toContain('עוג');
    expect(searchTerms('עוגה')).toEqual(['עוגה', 'עוג']);
    expect(searchTerms('סלטים')).toContain('סלט');
  });

  it('keeps short words whole', () => {
    expect(searchTerms('דג')).toEqual(['דג']);
    expect(searchTerms('בצל')).toEqual(['בצל']);
    expect(searchTerms('ים')).toEqual(['ימ']);
  });

  it('adds the word without one leading prefix letter when 3+ letters remain', () => {
    expect(searchTerms('ובצל')).toContain('בצל');
    expect(searchTerms('ושמן')).toContain('שמנ');
    // "בצל" would leave 2 letters, so it is not stripped
    expect(searchTerms('בצל')).not.toContain('צל');
  });

  it('adds the word without two leading prefix letters', () => {
    const t = searchTerms('והעוגה');
    expect(t).toContain('עוגה');
    expect(t).toContain('עוג');
    expect(t).toContain('העוגה');
    expect(searchTerms('העוגות')).toContain('עוג');
    expect(searchTerms('שהמרק')).toContain('מרק');
  });

  it('stems English plurals', () => {
    expect(searchTerms('Eggs')).toEqual(['eggs', 'egg']);
    expect(searchTerms('TOMATOES')).toContain('tomato');
    expect(searchTerms('potatoes')).toContain('potato');
    expect(searchTerms('cakes')).toContain('cake');
    expect(searchTerms('dishes')).toContain('dish');
    expect(searchTerms('glasses')).toContain('glass');
    expect(searchTerms('cherries')).toContain('cherry');
  });

  it('does not stem short or non-plural English words', () => {
    expect(searchTerms('gas')).toEqual(['gas']);
    expect(searchTerms('moss')).toEqual(['moss']);
    expect(searchTerms('pie')).toEqual(['pie']);
  });

  it('splits on spaces and punctuation, and handles several words', () => {
    const t = searchTerms('מרק, עדשים! eggs');
    expect(t).toEqual(expect.arrayContaining(['מרק', 'עדשימ', 'עדש', 'eggs', 'egg']));
  });

  it('never returns empty strings or duplicates', () => {
    for (const input of ['', '   ', '!!!', 'מרק מרק', 'ה', 'ים', 'וה', "צ'יפס ציפס", 'abc abc']) {
      const t = searchTerms(input);
      expect(t.every((x) => x.length > 0)).toBe(true);
      expect(new Set(t).size).toBe(t.length);
    }
    expect(searchTerms('')).toEqual([]);
    expect(searchTerms('  ')).toEqual([]);
  });

  it('leaves mixed and numeric words alone', () => {
    expect(searchTerms('500')).toEqual(['500']);
    expect(searchTerms('3s')).toEqual(['3s']);
  });

  it('stays fast on a 5,000 character input', () => {
    const long = 'וקצת מרקים עוגות Tomatoes בצל '.repeat(200).slice(0, 5000);
    const t0 = performance.now();
    const t = searchTerms(long);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(t.length).toBeGreaterThan(5);
    expect(searchTerms('א'.repeat(5000)).length).toBeGreaterThan(0);
  });
});
