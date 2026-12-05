import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkField, BulkValues } from '../model/bulkSchema';
import type { OptionItem } from '../model/options';
import { EMPTY_PROFILE } from '../model/profile';
import { BulkReviewList } from './BulkReviewList';
import { allSelected, selectedCount, type BulkSelection } from './bulkSelection';
import { formatBulkValue } from './bulkLabels';
import type { BulkProposalItem } from './bulkRunner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The review screen of "עדכון כל המתכונים": every proposed change as "ישן ← חדש" in Hebrew, the AI's reason as
// text, a box per recipe (ticked by default) and per field, "בחירת הכל" and "ניקוי". Nothing here writes.

const opt = (id: string, label: string, order: number): OptionItem => ({ id, label, normLabel: label, order, systemKey: null, archived: false });
const C = { shabbat: 'cShabbat7Kq2LmZ0aTq1', soups: 'cSoups9kX93pWv1RdS2' };
const LISTS = { course: [opt(C.shabbat, 'שבת', 0), opt(C.soups, 'מרקים', 1)], mainIngredient: [], cuisine: [], diet: [], occasion: [] };

const EMPTY: BulkValues = {
  kashrut: null,
  courseIds: [],
  mainIngredientIds: [],
  cuisineIds: [],
  dietIds: [],
  occasionIds: [],
  shabbatKeepWarm: false,
  makeAhead: false,
  servedCold: false,
  passover: null,
  servings: null,
  prepMin: null,
  cookMin: null,
  difficulty: null,
  kidsCanHelp: null,
  waitMin: null,
  spice: null,
  freezable: null,
  allergens: [],
  equipment: [],
};

const PROPOSALS: BulkProposalItem[] = [
  {
    recipeId: 'rChamin7Kq2LmZ0aTq01',
    title: 'חמין של סבתא שושנה',
    baseVersion: 4,
    changes: { kashrut: 'meat', courseIds: [C.soups, C.shabbat], shabbatKeepWarm: true },
    reason: 'יש בו כתף בקר <b>ונשאר חם</b>',
    before: { ...EMPTY, courseIds: [C.soups] },
  },
  {
    recipeId: 'rSoup9kX93pWv1RdSz02',
    title: 'מרק עוף צח',
    baseVersion: 2,
    changes: { prepMin: 20, difficulty: 1, allergens: ['celery'] },
    reason: 'זמן הכנה חסר',
    before: { ...EMPTY, difficulty: 2 },
  },
];

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

let latest: BulkSelection = {};
function Harness({ initial }: { initial: BulkSelection }) {
  const [sel, setSel] = useState(initial);
  const change = (next: BulkSelection) => {
    latest = next;
    setSel(next);
  };
  return <BulkReviewList proposals={PROPOSALS} selected={sel} onChange={change} lists={LISTS} />;
}

function mount(initial: BulkSelection = allSelected(PROPOSALS)) {
  latest = initial;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<Harness initial={initial} />));
  return host;
}
const box = (h: HTMLElement, name: string) => {
  const el = [...h.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find((i) => (i.getAttribute('aria-label') ?? i.closest('label')?.textContent ?? '').includes(name));
  if (!el) throw new Error(`no checkbox ${name}`);
  return el;
};
const button = (h: HTMLElement, name: string) => {
  const el = [...h.querySelectorAll('button')].find((b) => b.textContent?.includes(name));
  if (!el) throw new Error(`no button ${name}`);
  return el;
};

describe('BulkReviewList', () => {
  it('shows each recipe as a link, its reason as text, and every change as old ← new in Hebrew', () => {
    const h = mount();
    const links = [...h.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#/recipe/rChamin7Kq2LmZ0aTq01', '#/recipe/rSoup9kX93pWv1RdSz02']);
    expect(links[0]?.textContent).toBe('חמין של סבתא שושנה');
    const text = h.textContent ?? '';
    expect(text).toContain('כשרות');
    expect(text).toContain('לא צוין ← בשרי');
    expect(text).toContain('מרקים ← מרקים, שבת');
    expect(text).toContain('מתאים לפלטה');
    expect(text).toContain('לא ← כן');
    expect(text).toContain('זמן הכנה');
    expect(text).toContain('לא צוין ← 20 דקות');
    expect(text).toContain('בינוני ← קל');
    expect(text).toContain('אין ← סלרי');
    // AI text is data: shown as text, never as HTML.
    expect(text).toContain('יש בו כתף בקר <b>ונשאר חם</b>');
    expect(h.querySelector('b')).toBeNull();
  });
  it('every recipe and field is ticked by default; the count says how many recipes will change', () => {
    const h = mount();
    expect([...h.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].every((i) => i.checked)).toBe(true);
    expect(selectedCount(latest)).toBe(2);
  });
  it('unticking a recipe unticks all its fields; ticking it again ticks them all', () => {
    const h = mount();
    act(() => box(h, 'חמין של סבתא שושנה').click());
    expect(latest['rChamin7Kq2LmZ0aTq01']).toEqual([]);
    expect(selectedCount(latest)).toBe(1);
    expect(box(h, 'כשרות').checked).toBe(false);
    act(() => box(h, 'חמין של סבתא שושנה').click());
    expect(latest['rChamin7Kq2LmZ0aTq01']).toEqual(['kashrut', 'courseIds', 'shabbatKeepWarm']);
  });
  it('a single field can be unticked; the recipe stays chosen while any field is', () => {
    const h = mount();
    act(() => box(h, 'רמת קושי').click());
    expect(latest['rSoup9kX93pWv1RdSz02']).toEqual(['prepMin', 'allergens'] satisfies BulkField[]);
    expect(box(h, 'מרק עוף צח').checked).toBe(true);
    act(() => box(h, 'זמן הכנה').click());
    act(() => box(h, 'אלרגנים').click());
    expect(box(h, 'מרק עוף צח').checked).toBe(false);
  });
  it('"ניקוי" unticks everything, "בחירת הכל" ticks everything', () => {
    const h = mount();
    act(() => button(h, 'ניקוי').click());
    expect(selectedCount(latest)).toBe(0);
    expect([...h.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].some((i) => i.checked)).toBe(false);
    act(() => button(h, 'בחירת הכל').click());
    expect(selectedCount(latest)).toBe(2);
  });
});

describe('formatBulkValue', () => {
  it('words every kind of value in Hebrew; an option the lists no longer have is named as deleted', () => {
    expect(formatBulkValue('kashrut', 'dairy', LISTS)).toBe('חלבי');
    expect(formatBulkValue('passover', 'containsKitniyot', LISTS)).toBe('כשר לפסח, עם קטניות');
    expect(formatBulkValue('courseIds', [], LISTS)).toBe('אין');
    expect(formatBulkValue('courseIds', ['cGone00000000000001'], LISTS)).toBe('קטגוריה שנמחקה');
    expect(formatBulkValue('servings', 6, LISTS)).toBe('6');
    expect(formatBulkValue('waitMin', 1, LISTS)).toBe('דקה אחת');
    expect(formatBulkValue('spice', 3, LISTS)).toBe('חריף מאוד');
    expect(formatBulkValue('equipment', ['oven', 'springform'], LISTS)).toBe('תנור, תבנית קפיצית');
    expect(formatBulkValue('freezable', null, LISTS)).toBe('לא צוין');
    expect(EMPTY_PROFILE.allergens).toEqual([]);
  });
});
