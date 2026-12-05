import { describe, expect, it } from 'vitest';
import {
  BOOK_MAX_BYTES,
  BOOK_MAX_PAGES,
  BOOK_MIN_PAGES,
  WINDOW_OVERLAP,
  WINDOW_PAGES,
  bookCostLine,
  checkPageRange,
  classifyPdfPages,
  estimateMinutes,
  pdfRefusal,
  planRange,
  planWindows,
} from './book';

// IMPORT_PLAN F1: what counts as a book, how it is cut into windows of 6 pages that overlap by one,
// the page-range fields of the cost screen, and the cost lines.

describe('the limits (IMPORT_PLAN F1)', () => {
  it('a book starts at 11 pages, ends at 150 and at 80 MB; a window is 6 pages with 1 shared', () => {
    expect(BOOK_MIN_PAGES).toBe(11);
    expect(BOOK_MAX_PAGES).toBe(150);
    expect(BOOK_MAX_BYTES).toBe(80 * 1024 * 1024);
    expect(WINDOW_PAGES).toBe(6);
    expect(WINDOW_OVERLAP).toBe(1);
  });
});

describe('classifyPdfPages', () => {
  it.each([
    [1, 'single'],
    [9, 'single'],
    [10, 'single'],
    [11, 'book'],
    [24, 'book'],
    [150, 'book'],
    [151, 'tooLong'],
    [900, 'tooLong'],
  ] as const)('%i pages → %s', (pages, kind) => {
    expect(classifyPdfPages(pages)).toBe(kind);
  });
});

// Final review L7: the 25 MB limit of a short PDF is decided right after the page count, before any page is drawn.
describe('pdfRefusal', () => {
  const MB = 1024 * 1024;
  it('a short PDF over 25 MB is refused with the 25 MB message; at 25 MB it is fine', () => {
    expect(pdfRefusal('single', 25 * MB)).toBeNull();
    expect(pdfRefusal('single', 25 * MB + 1)).toBe('קובץ ה-PDF גדול מדי (עד 25MB).');
    expect(pdfRefusal('single', 80 * MB)).toBe('קובץ ה-PDF גדול מדי (עד 25MB).');
  });
  it('a book keeps its 80 MB (checked before the file is opened), so a 60 MB book is not refused here', () => {
    expect(pdfRefusal('book', 60 * MB)).toBeNull();
  });
  it('a book over 150 pages is refused with the page message, whatever its size', () => {
    expect(pdfRefusal('tooLong', MB)).toBe('הספר ארוך מדי (עד 150 עמודים). אפשר לפצל את הקובץ.');
  });
});

describe('planWindows', () => {
  it.each([
    [11, 2],
    [12, 3],
    [16, 3],
    [17, 4],
    [24, 5],
    [150, 30],
  ])('%i pages → %i windows that cover every page, share exactly one page and are never empty', (total, count) => {
    const windows = planWindows(total);
    expect(windows).toHaveLength(count);
    expect(windows[0]?.start).toBe(1);
    expect(windows.at(-1)?.end).toBe(total);
    const seen = new Set<number>();
    windows.forEach((w, i) => {
      expect(w.end).toBeGreaterThanOrEqual(w.start);
      expect(w.end - w.start + 1).toBeLessThanOrEqual(WINDOW_PAGES);
      for (let p = w.start; p <= w.end; p++) seen.add(p);
      const prev = windows[i - 1];
      if (prev) {
        // exactly one page shared with the window before
        expect(w.start).toBe(prev.end);
        // never a window made only of the shared page
        expect(w.end).toBeGreaterThan(w.start);
      }
    });
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: total }, (_, i) => i + 1));
  });

  it('the plan names the windows of a 16-page book: 1-6, 6-11, 11-16', () => {
    expect(planWindows(16)).toEqual([
      { start: 1, end: 6 },
      { start: 6, end: 11 },
      { start: 11, end: 16 },
    ]);
  });

  it('a 17-page book has a last window of two pages (16-17), a 12-page one has 11-12', () => {
    expect(planWindows(17).at(-1)).toEqual({ start: 16, end: 17 });
    expect(planWindows(12).at(-1)).toEqual({ start: 11, end: 12 });
  });

  it.each([
    [1, [{ start: 1, end: 1 }]],
    [6, [{ start: 1, end: 6 }]],
    [7, [{ start: 1, end: 6 }, { start: 6, end: 7 }]],
  ])('short documents: %i pages', (total, expected) => {
    expect(planWindows(total)).toEqual(expected);
  });

  it.each([0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('%s pages → no windows', (total) => {
    expect(planWindows(total)).toEqual([]);
  });
});

describe('planRange: windows over a chosen part of the book, in the book\'s own page numbers', () => {
  it('pages 12 to 35 of a 150-page book', () => {
    const windows = planRange(12, 35);
    expect(windows[0]).toEqual({ start: 12, end: 17 });
    expect(windows.at(-1)?.end).toBe(35);
    expect(windows).toHaveLength(planWindows(24).length);
    windows.forEach((w, i) => {
      const prev = windows[i - 1];
      if (prev) expect(w.start).toBe(prev.end);
    });
  });
  it('the whole book is the same as planWindows', () => {
    expect(planRange(1, 150)).toEqual(planWindows(150));
  });
  it('one page, and a reversed or odd range, give the obvious answers', () => {
    expect(planRange(7, 7)).toEqual([{ start: 7, end: 7 }]);
    expect(planRange(9, 3)).toEqual([]);
    expect(planRange(0, 3)).toEqual([]);
  });
});

describe('checkPageRange: the two number fields of the cost screen', () => {
  it('a valid range, with spaces around the numbers', () => {
    expect(checkPageRange('1', '24', 24)).toEqual({ ok: true, from: 1, to: 24 });
    expect(checkPageRange(' 5 ', ' 12 ', 24)).toEqual({ ok: true, from: 5, to: 12 });
    expect(checkPageRange('7', '7', 24)).toEqual({ ok: true, from: 7, to: 7 });
  });
  it.each([
    ['from is 0', '0', '10', 'from'],
    ['to is past the last page (151 of 150)', '1', '151', 'to'],
    ['to is past the last page (25 of 24)', '3', '25', 'to'],
    ['from is past the last page', '30', '30', 'from'],
    ['from is text', 'א', '10', 'from'],
    ['to is text', '1', 'עשר', 'to'],
    ['from is empty', '', '10', 'from'],
    ['to is empty', '1', '', 'to'],
    ['a decimal', '1.5', '10', 'from'],
    ['a negative number', '-2', '10', 'from'],
    ['a number in an exponent form', '1e1', '10', 'from'],
    ['from is after to', '9', '3', 'order'],
  ])('%s → invalid on "%s"', (_name, from, to, field) => {
    const r = checkPageRange(from, to, 24);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe(field);
      expect(r.message).toMatch(/\S/);
    }
  });
  it('a range inside a longer book than the limit is never valid', () => {
    const r = checkPageRange('1', '151', 151);
    expect(r.ok).toBe(false);
  });
});

describe('the cost screen lines', () => {
  it.each([
    [1, 1],
    [2, 1],
    [5, 3],
    [10, 5],
    [30, 13],
  ])('%i AI calls ≈ %i minutes', (calls, minutes) => {
    expect(estimateMinutes(calls)).toBe(minutes);
  });
  it('who pays: the personal key, or the family\'s shared quota', () => {
    expect(bookCostLine(true)).toBe('הסריקה משתמשת במפתח האישי שלכם');
    expect(bookCostLine(false)).toBe('הסריקה משתמשת במכסה המשותפת של המשפחה');
  });
});
