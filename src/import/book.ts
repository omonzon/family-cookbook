import { IMPORT_LIMITS } from '../model/importSchema';

// IMPORT_PLAN F1: a cookbook PDF. Pure helpers: what counts as a book, the windows of pages sent to
// the AI one call at a time, the page-range fields and the cost lines of the screen shown first.

/** More pages than one AI request holds (IMPORT_LIMITS.images) is a book. */
export const BOOK_MIN_PAGES = IMPORT_LIMITS.images + 1;
export const BOOK_MAX_PAGES = IMPORT_LIMITS.bookPages;
export const BOOK_MAX_BYTES = 80 * 1024 * 1024;
/** Pages in one AI call, and how many of them are also the last of the call before (so a recipe on a boundary shows whole in one). */
export const WINDOW_PAGES = 6;
export const WINDOW_OVERLAP = 1;
/** About how long one window takes (rendering, the AI's 10-40 s, and the wait between calls). */
const SECONDS_PER_CALL = 25;

export interface PageWindow {
  /** 1-based, inclusive. */
  start: number;
  end: number;
}

export type PdfKind = 'single' | 'book' | 'tooLong';

/** Up to 10 pages keeps the one-request flow, 11-150 is a book, more is refused. */
export function classifyPdfPages(numPages: number): PdfKind {
  if (numPages > BOOK_MAX_PAGES) return 'tooLong';
  return numPages >= BOOK_MIN_PAGES ? 'book' : 'single';
}

/** A PDF of up to 10 pages is one request: its file keeps the old 25 MB limit. */
export const SHORT_PDF_MAX_BYTES = 25 * 1024 * 1024;

/**
 * Why a PDF with this many pages (`kind`) and this size is refused, or null (final review L7). The size of a short PDF
 * can only be judged once its page count is known (a book may be up to 80 MB), so this runs right after the count,
 * before any page is drawn.
 */
export function pdfRefusal(kind: PdfKind, bytes: number): string | null {
  if (kind === 'tooLong') return `הספר ארוך מדי (עד ${BOOK_MAX_PAGES} עמודים). אפשר לפצל את הקובץ.`;
  if (kind === 'single' && bytes > SHORT_PDF_MAX_BYTES) return 'קובץ ה-PDF גדול מדי (עד 25MB).';
  return null;
}

/**
 * The windows of an N-page document: 1-6, 6-11, 11-16, ... Each starts on the last page of the one before
 * (an overlap of exactly one page), the last may be shorter, and no window is only the shared page.
 */
export function planWindows(totalPages: number): PageWindow[] {
  if (!Number.isInteger(totalPages) || totalPages < 1) return [];
  const windows: PageWindow[] = [];
  const step = WINDOW_PAGES - WINDOW_OVERLAP;
  let start = 1;
  for (;;) {
    const end = Math.min(totalPages, start + WINDOW_PAGES - 1);
    windows.push({ start, end });
    if (end >= totalPages) return windows;
    start += step;
  }
}

/** The windows over pages `from`..`to` of the book, in the book's own page numbers. */
export function planRange(from: number, to: number): PageWindow[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return [];
  return planWindows(to - from + 1).map((w) => ({ start: w.start + from - 1, end: w.end + from - 1 }));
}

export type PageRangeCheck = { ok: true; from: number; to: number } | { ok: false; field: 'from' | 'to' | 'order'; message: string };

const WHOLE_NUMBER = /^\d{1,4}$/;

/** The two number fields ("from page", "to page") of the cost screen, as typed. */
export function checkPageRange(fromText: string, toText: string, totalPages: number): PageRangeCheck {
  const fromRaw = fromText.trim();
  const toRaw = toText.trim();
  if (!WHOLE_NUMBER.test(fromRaw)) return { ok: false, field: 'from', message: 'מאיזה עמוד: צריך מספר שלם, כמו 1.' };
  if (!WHOLE_NUMBER.test(toRaw)) return { ok: false, field: 'to', message: 'עד איזה עמוד: צריך מספר שלם, כמו 24.' };
  const from = Number(fromRaw);
  const to = Number(toRaw);
  if (from < 1 || from > totalPages) return { ok: false, field: 'from', message: `מאיזה עמוד: מספר בין 1 ל-${totalPages}.` };
  if (to < 1 || to > totalPages || to > BOOK_MAX_PAGES) return { ok: false, field: 'to', message: `עד איזה עמוד: מספר בין 1 ל-${Math.min(totalPages, BOOK_MAX_PAGES)}.` };
  if (from > to) return { ok: false, field: 'order', message: 'העמוד הראשון צריך להיות לפני העמוד האחרון.' };
  return { ok: true, from, to };
}

/** "כ-N דקות", never below one. */
export function estimateMinutes(calls: number): number {
  return Math.max(1, Math.ceil((calls * SECONDS_PER_CALL) / 60));
}

/** Who pays for the scan (IMPORT_PLAN F1): the person's own Gemini key, or the family's shared quota. */
export function bookCostLine(personalKey: boolean): string {
  return personalKey ? 'הסריקה משתמשת במפתח האישי שלכם' : 'הסריקה משתמשת במכסה המשותפת של המשפחה';
}
