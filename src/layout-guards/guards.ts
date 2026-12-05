import { clipBox, contains, overlaps, parseAspect, type Box } from './geometry';
import type { GuardOptions, GuardReport, GuardRule, LiveViolation } from './types';

// One module for the browser (the page editor) and Playwright (bundled as an IIFE).
// Rules: PLAN.md §13א feature 5.

const ALL_RULES: GuardRule[] = ['horizontal-scroll', 'outside-frame', 'clipped-text', 'overlap', 'broken-image', 'scrim'];
/** A scrim must be at least this opaque (with --on-scrim text that keeps 4.5:1 over any photo). */
const MIN_SCRIM_ALPHA = 0.5;
const HEADINGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg', 'SVG', 'OPTION']);
/** Rendered aspect may differ from data-aspect by this fraction (rounding of rem-based sizes). */
const ASPECT_TOLERANCE = 0.02;

type Kind = 'text' | 'image' | 'decor';

interface Measured {
  el: Element;
  kind: Kind;
  /** Visible fragments (one per line for inline text), already clipped by scrolling/clipping ancestors. */
  rects: Box[];
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

function hasOwnText(el: Element): boolean {
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE && n.textContent && n.textContent.trim() !== '') return true;
  }
  return false;
}

function classify(el: Element): Kind | null {
  if (el.hasAttribute('data-decor')) return 'decor';
  if (el.closest('[data-decor]')) return null; // parts of a decoration are the decoration
  if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS') return 'image';
  if (HEADINGS.has(el.tagName) || hasOwnText(el)) return 'text';
  return null;
}

function isClipping(style: CSSStyleDeclaration): boolean {
  return style.overflowX !== 'visible' || style.overflowY !== 'visible';
}

/** Box of every ancestor that clips or scrolls its content, intersected. */
function ancestorClip(el: Element, win: Window): Box | null | undefined {
  let clip: Box | undefined;
  for (let p = el.parentElement; p && p !== el.ownerDocument.documentElement; p = p.parentElement) {
    if (p === el.ownerDocument.body) break;
    if (!isClipping(win.getComputedStyle(p))) continue;
    const b = toBox(p.getBoundingClientRect());
    if (!clip) clip = b;
    else {
      const c = clipBox(clip, b);
      if (!c) return null;
      clip = c;
    }
  }
  return clip;
}

function measure(el: Element, kind: Kind, win: Window, tolerance: number): Measured | null {
  const style = win.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.visibility === 'collapse') return null;
  // Content of a closed <details> (and other content-visibility: hidden subtrees) still has
  // layout boxes in Chrome, but nobody sees it.
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return null;
  const clip = ancestorClip(el, win);
  if (clip === null) return null;
  const rects: Box[] = [];
  for (const r of Array.from(el.getClientRects())) {
    // 1px boxes are visually-hidden helpers (sr-only); they take no visible space.
    if (r.width <= tolerance || r.height <= tolerance) continue;
    const b = clip ? clipBox(toBox(r), clip) : toBox(r);
    if (b && b.right - b.left > tolerance && b.bottom - b.top > tolerance) rects.push(b);
  }
  return rects.length ? { el, kind, rects } : null;
}

function describe(el: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = el, depth = 0; e && e.tagName !== 'BODY' && depth < 4; e = e.parentElement, depth++) {
    let s = e.tagName.toLowerCase();
    if (e.id) s += `#${e.id}`;
    const name = e.getAttribute('data-guard-name');
    if (name) s += `[data-guard-name=${name}]`;
    if (e.hasAttribute('data-decor')) s += '[data-decor]';
    parts.unshift(s);
  }
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const label = text ? ` "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : '';
  const src = el.tagName === 'IMG' ? ` src=${(el as HTMLImageElement).currentSrc.slice(0, 60)}` : '';
  return parts.join(' > ') + label + src;
}

function fmt(b: Box): string {
  const r = (n: number) => Math.round(n);
  return `[${r(b.left)},${r(b.top)} → ${r(b.right)},${r(b.bottom)}]`;
}

function frameBox(doc: Document, win: Window, selector: string | undefined): Box {
  const frame = doc.querySelector(selector ?? '[data-page-frame]');
  if (frame) return toBox(frame.getBoundingClientRect());
  const root = doc.documentElement;
  return { left: 0, top: -win.scrollY, right: root.clientWidth, bottom: root.scrollHeight - win.scrollY };
}

/** The [data-over-image] container both share, when one is text and the other an image. */
function sharedOverImage(a: Measured, b: Measured): Element | null {
  const text = a.kind === 'text' ? a : b.kind === 'text' ? b : null;
  const image = a.kind === 'image' ? a : b.kind === 'image' ? b : null;
  if (!text || !image) return null;
  const box = text.el.closest('[data-over-image]');
  return box && box.contains(image.el) ? box : null;
}

function alphaOf(color: string): number {
  if (!color || color === 'transparent') return 0;
  const nums = color.match(/[\d.]+%?/g) ?? [];
  if (nums.length < 4) return 1;
  const a = nums[3] ?? '1';
  return a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a);
}

/** Why `text` (over a photo) isn't on a proper scrim, or null when it is. */
function scrimProblem(text: Measured, container: Element, win: Window, tol: number): string | null {
  const scrim = text.el.closest('[data-scrim]');
  if (!scrim || !container.contains(scrim)) return 'text over an image has no scrim ([data-scrim]) behind it';
  const style = win.getComputedStyle(scrim);
  const alpha = alphaOf(style.backgroundColor);
  if (style.backgroundImage === 'none' && alpha < MIN_SCRIM_ALPHA) return `the scrim is see-through (background alpha ${alpha.toFixed(2)} < ${MIN_SCRIM_ALPHA})`;
  const s = toBox(scrim.getBoundingClientRect());
  const out = text.rects.find((r) => !contains(s, r, tol));
  if (out) return `text ${fmt(out)} sticks out of its scrim ${fmt(s)}`;
  // Geometry alone isn't enough: the text must be painted on top of the photo, not under it.
  const r = text.rects[0];
  if (r) {
    const x = (r.left + r.right) / 2;
    const y = (r.top + r.bottom) / 2;
    if (x >= 0 && y >= 0 && x <= win.innerWidth && y <= win.innerHeight) {
      const hit = text.el.ownerDocument.elementFromPoint(x, y);
      // An opaque sticky/fixed layer OUTSIDE the photo's container (data-overlay: a save bar, the
      // phone's bottom navigation) covers the page where it happens to sit at this scroll position,
      // by design; it doesn't bury the text. One inside the container still counts.
      const layer = hit?.closest('[data-overlay]') ?? null;
      if (hit && !scrim.contains(hit) && !(layer && !container.contains(layer))) return `text over an image is painted under ${describe(hit)} (raise the scrim: position + z-index)`;
    }
  }
  return null;
}

function keptWhole(el: Element, scope: Element, win: Window): boolean {
  for (let e: Element | null = el; e && e !== scope.parentElement; e = e.parentElement) {
    const v = win.getComputedStyle(e).breakInside;
    if (v === 'avoid' || v === 'avoid-page') return true;
  }
  return false;
}

/** Pairs where one element is a decoration only fail when the other is text. */
function overlapAllowed(a: Measured, b: Measured): boolean {
  // Text over a photo inside a marked container is judged by the scrim rule instead.
  if (sharedOverImage(a, b)) return true;
  // An opaque sticky/fixed layer (a save bar) covers the page as it scrolls, by design.
  // Overlaps between two things inside the same layer still count.
  const la = a.el.closest('[data-overlay]');
  const lb = b.el.closest('[data-overlay]');
  if (la !== lb) return true;
  if (a.kind === 'decor' && b.kind === 'decor') return true;
  if (a.kind === 'decor' || b.kind === 'decor') return a.kind !== 'text' && b.kind !== 'text';
  return false;
}

/** Same checks as runLayoutGuards, with the live elements of each violation (for highlighting). */
export function runLayoutGuardsLive(options: GuardOptions = {}, doc: Document = document): { violations: LiveViolation[]; checked: GuardReport['checked'] } {
  const win = doc.defaultView ?? window;
  const tol = options.tolerance ?? 1;
  const enabled = new Set(options.rules ?? (options.print ? [...ALL_RULES, 'print'] : ALL_RULES));
  const violations: LiveViolation[] = [];
  const push = (v: Omit<LiveViolation, 'targets'>) => violations.push({ ...v, targets: v.elements.map(describe) });
  const root = doc.documentElement;
  const scope = options.rootSelector ? doc.querySelector(options.rootSelector) : doc.body;
  if (!scope) return { violations, checked: { boxes: 0, images: 0, clipContainers: 0 } };

  // 1. Horizontal scroll (the whole page only)
  if (enabled.has('horizontal-scroll') && !options.rootSelector && root.scrollWidth > root.clientWidth + tol) {
    violations.push({
      rule: 'horizontal-scroll',
      message: `page scrolls horizontally: scrollWidth ${root.scrollWidth}px > viewport ${root.clientWidth}px`,
      targets: ['html'],
      elements: [root],
    });
  }

  // Collect measurable boxes
  const boxes: Measured[] = [];
  const all = Array.from(scope.querySelectorAll('*'));
  for (const el of all) {
    if (SKIP_TAGS.has(el.tagName)) continue;
    const kind = classify(el);
    if (!kind) continue;
    const m = measure(el, kind, win, tol);
    if (m) boxes.push(m);
  }


  // 2. Outside the page frame
  if (enabled.has('outside-frame')) {
    const frame = frameBox(doc, win, options.frameSelector);
    for (const m of boxes) {
      const out = m.rects.find((r) => !contains(frame, r, tol));
      if (out) push({ rule: 'outside-frame', message: `${m.kind} ${fmt(out)} extends outside the page frame ${fmt(frame)}`, elements: [m.el] });
    }
  }

  // 3. Clipped text (overflow hidden/clip hiding content) unless marked data-clamp
  let clipContainers = 0;
  if (enabled.has('clipped-text')) {
    for (const el of all) {
      if (SKIP_TAGS.has(el.tagName) || !(el instanceof win.HTMLElement)) continue;
      const style = win.getComputedStyle(el);
      const ox = style.overflowX;
      const oy = style.overflowY;
      const hides = (v: string) => v === 'hidden' || v === 'clip';
      if (!hides(ox) && !hides(oy)) continue;
      if (el.clientWidth <= tol || el.clientHeight <= tol) continue; // sr-only and collapsed boxes
      if (!(el.textContent ?? '').trim()) continue;
      clipContainers++;
      if (el.closest('[data-clamp]')) continue;
      const overX = hides(ox) && el.scrollWidth > el.clientWidth + tol;
      const overY = hides(oy) && el.scrollHeight > el.clientHeight + tol;
      if (overX || overY) {
        push({
          rule: 'clipped-text',
          message: `text is cut off (${overX ? `scrollWidth ${el.scrollWidth} > ${el.clientWidth}` : ''}${overX && overY ? ', ' : ''}${overY ? `scrollHeight ${el.scrollHeight} > ${el.clientHeight}` : ''}); mark intentional clamps with data-clamp`,
          elements: [el],
        });
      }
    }
  }

  // 4. Overlap between text, images and decor; 6. text over a photo must be on its scrim
  const scrimChecked = new Set<Element>();
  if (enabled.has('overlap') || enabled.has('scrim')) {
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const hit = a.rects.some((ra) => b.rects.some((rb) => overlaps(ra, rb, tol)));
        if (!hit) continue;
        const over = sharedOverImage(a, b);
        if (over) {
          const text = a.kind === 'text' ? a : b;
          if (!enabled.has('scrim') || scrimChecked.has(text.el)) continue;
          scrimChecked.add(text.el);
          const problem = scrimProblem(text, over, win, tol);
          if (problem) push({ rule: 'scrim', message: problem, elements: [text.el] });
          continue;
        }
        if (enabled.has('overlap') && !overlapAllowed(a, b)) push({ rule: 'overlap', message: `${a.kind} overlaps ${b.kind}`, elements: [a.el, b.el] });
      }
    });
  }

  // 5. Broken images and wrong aspect
  const images = Array.from(scope.querySelectorAll('img'));
  if (enabled.has('broken-image')) {
    for (const img of images) {
      if (!img.getAttribute('src') && !img.getAttribute('srcset')) continue;
      if (!img.complete) {
        push({ rule: 'broken-image', message: 'image has not finished loading', elements: [img] });
        continue;
      }
      if (img.naturalWidth === 0) {
        push({ rule: 'broken-image', message: 'image failed to load (naturalWidth 0)', elements: [img] });
        continue;
      }
      const expected = parseAspect(img.getAttribute('data-aspect'));
      const r = img.getBoundingClientRect();
      if (expected && r.width > tol && r.height > tol) {
        const actual = r.width / r.height;
        if (Math.abs(actual - expected) / expected > ASPECT_TOLERANCE) {
          push({ rule: 'broken-image', message: `image renders at aspect ${actual.toFixed(3)}, expected ${img.getAttribute('data-aspect')} (${expected.toFixed(3)})`, elements: [img] });
        }
      }
    }
  }

  // 7. Print (under print media): photos kept whole and no taller than a page; headings never
  // the last thing on a page. Checked from the CSS that controls pagination, so the result is
  // what the browser will do, not a guess from the on-screen flow.
  if (enabled.has('print') && options.print) {
    const pageH = options.print.pageHeightPx;
    for (const img of images) {
      const r = img.getBoundingClientRect();
      if (r.width <= tol || r.height <= tol || (typeof img.checkVisibility === 'function' && !img.checkVisibility())) continue;
      if (r.height > pageH + tol) push({ rule: 'print', message: `image is ${Math.round(r.height)}px tall, more than a printed page (${pageH}px)`, elements: [img] });
      else if (!keptWhole(img, scope, win)) push({ rule: 'print', message: 'image may be split across two printed pages (no break-inside: avoid)', elements: [img] });
    }
    for (const h of Array.from(scope.querySelectorAll('h2, h3'))) {
      if (typeof h.checkVisibility === 'function' && !h.checkVisibility()) continue;
      const after = win.getComputedStyle(h).breakAfter;
      if (after !== 'avoid' && after !== 'avoid-page') push({ rule: 'print', message: 'heading may be left alone at the bottom of a printed page (no break-after: avoid)', elements: [h] });
    }
  }

  return { violations, checked: { boxes: boxes.length, images: images.length, clipContainers } };
}

/** Runs the checks (PLAN.md §13א feature 5). Serializable: Playwright calls it in the page. */
export function runLayoutGuards(options: GuardOptions = {}, doc: Document = document): GuardReport {
  const report = runLayoutGuardsLive(options, doc);
  return { ...report, violations: report.violations.map(({ rule, message, targets }) => ({ rule, message, targets })) };
}
