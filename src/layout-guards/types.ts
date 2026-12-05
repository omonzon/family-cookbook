export type GuardRule = 'horizontal-scroll' | 'outside-frame' | 'clipped-text' | 'overlap' | 'broken-image' | 'scrim' | 'print';

export interface Violation {
  rule: GuardRule;
  /** Human-readable explanation with the measured numbers. */
  message: string;
  /** Short CSS-ish path(s) of the offending element(s). */
  targets: string[];
}

/** A violation with the live elements (in-browser use: the page editor highlights them). */
export interface LiveViolation extends Violation {
  elements: Element[];
}

export interface GuardOptions {
  /** Selector of the page frame. Defaults to [data-page-frame], then the viewport. */
  frameSelector?: string;
  /** Only check elements inside this element (the editor's preview). Skips horizontal-scroll. */
  rootSelector?: string;
  /** Pixel tolerance for containment and overlap. Default 1 (PLAN.md §13א). */
  tolerance?: number;
  /** Limit checks to these rules. Default: all (print only when `print` is given). */
  rules?: GuardRule[];
  /**
   * Rule 7, under print media: the printable height of one page in CSS px (A4 minus margins).
   * Photos must be kept whole (break-inside: avoid) and fit on a page; headings must not end a
   * page (break-after: avoid).
   */
  print?: { pageHeightPx: number };
}

export interface GuardReport {
  violations: Violation[];
  checked: { boxes: number; images: number; clipContainers: number };
}
