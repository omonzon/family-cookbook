import { describe, expect, it } from 'vitest';
import { COMMUNITY_LIMITS, authorLabel, formatEntryDate, isIsoDate, latestFirst, readComment, readMadeIt, toggleId, todayIso } from './model';

const ts = (iso: string) => ({ toDate: () => new Date(iso) });

describe('"הכנתי את זה" and comments: readers', () => {
  it('reads a stored madeIt entry, and drops a malformed photo id', () => {
    expect(
      readMadeIt('mA1', { uid: 'uCarol7hNc4Ye2Ub', displayName: 'סבתא רחל', date: '2026-11-06', note: 'יצא נהדר', imageId: 'families/fA/madeit/uCarol7hNc4Ye2Ub/p1', createdAt: ts('2026-11-06T18:00:00Z') }),
    ).toEqual({ id: 'mA1', uid: 'uCarol7hNc4Ye2Ub', displayName: 'סבתא רחל', date: '2026-11-06', note: 'יצא נהדר', imageId: 'families/fA/madeit/uCarol7hNc4Ye2Ub/p1', createdAt: new Date('2026-11-06T18:00:00Z') });
    expect(readMadeIt('mA2', { uid: 'u1', date: 'yesterday', imageId: 'https://evil.example/x.jpg' })).toMatchObject({ date: '', imageId: null, note: '', displayName: '', createdAt: null });
  });
  it('reads a comment, edited or not', () => {
    expect(readComment('c1', { uid: 'u1', displayName: 'דוד', text: 'מעולה!', createdAt: ts('2026-11-01T10:00:00Z'), editedAt: null })).toMatchObject({ text: 'מעולה!', editedAt: null });
    expect(readComment('c2', { uid: 'u1', text: 'שונה', editedAt: ts('2026-11-02T10:00:00Z') }).editedAt).toEqual(new Date('2026-11-02T10:00:00Z'));
  });
});

describe('who wrote it (the stored name is never trusted)', () => {
  const names = new Map([
    ['uAlice8f2LmZ0aTq', 'אמא'],
    ['uCarol7hNc4Ye2Ub', 'סבא משה'],
    ['uNoName00000000001', ''],
  ]);
  it('shows the current member name for the author’s uid, whatever name the entry carries', () => {
    expect(authorLabel('uCarol7hNc4Ye2Ub', 'אמא', names)).toBe('סבא משה');
    expect(authorLabel('uAlice8f2LmZ0aTq', 'משהו אחר', names)).toBe('אמא');
    expect(authorLabel('uNoName00000000001', 'אמא', names)).toBe('בן/בת משפחה');
  });
  it('a former member keeps the stored name, marked as former', () => {
    expect(authorLabel('uGone000000000000001', 'דודה רחל', names)).toBe('דודה רחל (לשעבר)');
    expect(authorLabel('uGone000000000000001', '', names)).toBe('בן/בת משפחה (לשעבר)');
  });
  it('while the members are still loading, nothing is marked', () => {
    expect(authorLabel('uGone000000000000001', 'דודה רחל', null)).toBe('דודה רחל');
  });
});

describe('dates', () => {
  it('today in local time as YYYY-MM-DD', () => {
    expect(todayIso(new Date(2026, 10, 7, 23, 30))).toBe('2026-11-07');
    expect(todayIso(new Date(2026, 0, 3, 0, 5))).toBe('2026-01-03');
  });
  it('validates the stored date shape (the rules use the same pattern)', () => {
    expect(isIsoDate('2026-11-06')).toBe(true);
    expect(isIsoDate('6.11.2026')).toBe(false);
    expect(isIsoDate('1999-01-01')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
  });
  it('shows an entry date in Hebrew', () => {
    expect(formatEntryDate('2026-11-06')).toMatch(/6/);
    expect(formatEntryDate('2026-11-06')).toMatch(/נוב|11/);
    expect(formatEntryDate('')).toBe('');
  });
});

describe('ordering and favourites', () => {
  it('newest first; entries still waiting for the server time go on top', () => {
    const a = { id: 'a', createdAt: new Date('2026-11-01') };
    const b = { id: 'b', createdAt: new Date('2026-11-05') };
    const pending = { id: 'p', createdAt: null };
    expect(latestFirst([a, pending, b]).map((x) => x.id)).toEqual(['p', 'b', 'a']);
  });
  it('toggles a recipe in the favourites list, capped at the limit', () => {
    expect(toggleId(['r1', 'r2'], 'r3')).toEqual(['r1', 'r2', 'r3']);
    expect(toggleId(['r1', 'r2'], 'r1')).toEqual(['r2']);
    const full = Array.from({ length: COMMUNITY_LIMITS.favorites }, (_, i) => `r${i}`);
    expect(toggleId(full, 'rNew')).toHaveLength(COMMUNITY_LIMITS.favorites);
    expect(toggleId(full, 'rNew').at(-1)).toBe('rNew');
  });
  it('limits match the rules', () => {
    expect(COMMUNITY_LIMITS).toMatchObject({ note: 500, comment: 1000, favorites: 500, displayName: 80 });
  });
});
