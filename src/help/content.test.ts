import { describe, expect, it } from 'vitest';
import { HELP_LINKS, HELP_SECTIONS, MAX_BULLET_CHARS } from './content';
import { parseRoute } from '../router';

// The help page's text lives in one data module, so a new section is one more entry. These checks
// keep every entry in the same shape: a title, short one-line bullets, nothing empty or repeated.

describe('help content', () => {
  it('has the sections the book really has, in a sensible order', () => {
    const ids = HELP_SECTIONS.map((s) => s.id);
    for (const id of ['start', 'add-manual', 'import', 'import-iphone', 'search', 'cook', 'shopping', 'planner', 'advisor', 'family', 'install-updates', 'ratings', 'privacy']) {
      expect(ids).toContain(id);
    }
    expect(ids.indexOf('start')).toBe(0);
    expect(ids.indexOf('privacy')).toBe(ids.length - 1);
  });

  it('explains the ratings (difficulty, times, lights, allergens, clarity, editing, recompute, backfill, filters) just before privacy', () => {
    const ids = HELP_SECTIONS.map((s) => s.id);
    expect(ids.indexOf('ratings')).toBe(ids.indexOf('privacy') - 1);
    const text = HELP_SECTIONS.find((s) => s.id === 'ratings')?.bullets.join('\n') ?? '';
    for (const word of ['קושי', 'המתנה', 'אורות', 'ה-AI עלול לטעות, בדקו אלרגנים בעצמכם', 'ציון בהירות', 'חישוב מדדים ב-AI', 'חישוב מדדים לכל המתכונים', 'ללא אלרגן', 'חשב דירוג', 'עדכן דירוג', 'חזרה לערך של ה-AI']) {
      expect(text, word).toContain(word);
    }
  });

  it('explains "עדכון כל המתכונים" right after the advisor: owners only, nothing saved before approval, undo, AI may err', () => {
    const ids = HELP_SECTIONS.map((s) => s.id);
    expect(ids.indexOf('advisor-bulk')).toBe(ids.indexOf('advisor') + 1);
    const text = HELP_SECTIONS.find((s) => s.id === 'advisor-bulk')?.bullets.join('\n') ?? '';
    for (const words of ['עדכון כל המתכונים', 'רק מנהלי הספר', 'שום דבר לא נשמר', '״ביטול השינויים האחרונים״', 'ה-AI עלול לטעות']) expect(text, words).toContain(words);
  });

  it('says that the app updates by itself when it is opened', () => {
    const updates = HELP_SECTIONS.find((s) => s.id === 'install-updates');
    expect(updates?.bullets).toContain('האפליקציה מתעדכנת לבד כשנכנסים אליה.');
  });

  it('explains the family star ratings on the recipe page', () => {
    const page = HELP_SECTIONS.find((s) => s.id === 'recipe-page');
    expect(page?.bullets.some((b) => b.includes('״כמה טעים?״') && b.includes('כוכבים') && b.includes('הממוצע'))).toBe(true);
  });

  it('gives every section a unique id, a title and at least one bullet', () => {
    const ids = new Set<string>();
    for (const s of HELP_SECTIONS) {
      expect(s.id, 'id').toMatch(/^[a-z][a-z0-9-]*$/);
      expect(ids.has(s.id), `duplicate id ${s.id}`).toBe(false);
      ids.add(s.id);
      expect(s.title.trim().length, `title of ${s.id}`).toBeGreaterThan(0);
      expect(s.title, `title of ${s.id}`).toBe(s.title.trim());
      expect(s.bullets.length, `bullets of ${s.id}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps every bullet short (one line), trimmed and not repeated', () => {
    const seen = new Set<string>();
    for (const s of HELP_SECTIONS) {
      for (const b of s.bullets) {
        expect(b.length, `"${b}" in ${s.id}`).toBeGreaterThan(0);
        expect(b.length, `"${b}" in ${s.id} is too long`).toBeLessThanOrEqual(MAX_BULLET_CHARS);
        expect(b, `"${b}" in ${s.id}`).toBe(b.trim());
        expect(b, `"${b}" in ${s.id} has a line break`).not.toMatch(/\n/);
        expect(seen.has(b), `repeated bullet: ${b}`).toBe(false);
        seen.add(b);
      }
    }
  });

  it('is written in Hebrew (every bullet has a Hebrew letter)', () => {
    for (const s of HELP_SECTIONS) {
      expect(s.title, s.id).toMatch(/[א-ת]/);
      for (const b of s.bullets) expect(b, `${b} in ${s.id}`).toMatch(/[א-ת]/);
    }
  });

  it('links only to pages the router knows', () => {
    expect(HELP_LINKS.length).toBeGreaterThanOrEqual(4);
    for (const l of HELP_LINKS) {
      expect(l.label.trim().length).toBeGreaterThan(0);
      expect(parseRoute(l.href).name, l.href).not.toBe('notFound');
    }
  });
});
