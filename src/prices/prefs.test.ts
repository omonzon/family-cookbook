import { afterEach, describe, expect, it } from 'vitest';
import { formatUpdated, oldestUpdated } from './format';
import { PRICES_PREFS_KEY, readPrefs, writePrefs } from './prefs';

afterEach(() => window.localStorage.clear());

describe('prefs', () => {
  it('start empty, keep a city and the branch picked per chain, forget nothing else', () => {
    expect(readPrefs()).toEqual({ city: null, stores: {} });
    writePrefs({ city: 'תל אביב', stores: { shufersal: '412', victory: '17' } });
    expect(readPrefs()).toEqual({ city: 'תל אביב', stores: { shufersal: '412', victory: '17' } });
  });
  it('ignore junk: bad JSON, a wrong shape, ids that are not plain ids, an oversize or non-text city', () => {
    window.localStorage.setItem(PRICES_PREFS_KEY, '{oops');
    expect(readPrefs()).toEqual({ city: null, stores: {} });
    for (const bad of ['null', '[]', '"x"', '5']) {
      window.localStorage.setItem(PRICES_PREFS_KEY, bad);
      expect(readPrefs()).toEqual({ city: null, stores: {} });
    }
    window.localStorage.setItem(PRICES_PREFS_KEY, JSON.stringify({ city: 7, stores: { '../x': '1', shufersal: '../1', victory: '17', ramilevi: 5 } }));
    expect(readPrefs()).toEqual({ city: null, stores: { victory: '17' } });
    window.localStorage.setItem(PRICES_PREFS_KEY, JSON.stringify({ city: 'ח'.repeat(300), stores: [] }));
    expect(readPrefs().city).toHaveLength(60);
  });
  it('work when storage throws', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(readPrefs()).toEqual({ city: null, stores: {} });
      expect(() => writePrefs({ city: 'חיפה', stores: {} })).not.toThrow();
    } finally {
      if (real) Object.defineProperty(window, 'localStorage', real);
    }
  });
  it('never hold a position: only a city and branch ids', () => {
    writePrefs({ city: 'חיפה', stores: {} });
    expect(Object.keys(JSON.parse(window.localStorage.getItem(PRICES_PREFS_KEY) ?? '{}') as object).sort()).toEqual(['city', 'stores']);
  });
});

describe('dates', () => {
  it('formats the file date in Israel time, day first', () => {
    expect(formatUpdated('2026-12-06T03:00:00Z')).toMatch(/^6\.12\.2026$/);
    expect(formatUpdated('2026-12-06T23:30:00Z')).toMatch(/^7\.12\.2026$/); // already the 7th in Israel
    expect(formatUpdated('כבר מזמן')).toBe('');
  });
  it('the note uses the oldest date', () => {
    expect(oldestUpdated(['2026-12-06T03:00:00Z', '2026-12-04T03:00:00Z', 'x'])).toBe('2026-12-04T03:00:00Z');
    expect(oldestUpdated([])).toBeNull();
  });
});
