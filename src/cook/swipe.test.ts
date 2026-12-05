import { afterEach, describe, expect, it } from 'vitest';
import { SWIPE, startsOnIgnored, swipeStep } from './swipe';

// UX C5: a horizontal swipe on a cook-mode step. In right-to-left the next step is on the left (the
// "הבא" button is there), and a finger that moves toward the START side (the right) turns to it,
// like turning a page of a Hebrew book.

describe('swipeStep', () => {
  const g = (dx: number, ms = 200, dy = 0) => ({ dx, dy, ms });

  it('RTL: toward the start side (the finger moves to the screen\'s east) is the next step, the other way the previous', () => {
    expect(swipeStep(g(120), true)).toBe(1);
    expect(swipeStep(g(-120), true)).toBe(-1);
  });
  it('LTR is the mirror image', () => {
    expect(swipeStep(g(-120), false)).toBe(1);
    expect(swipeStep(g(120), false)).toBe(-1);
  });
  it('needs more than 60 px, in under 500 ms', () => {
    expect(SWIPE).toEqual({ minPx: 60, maxMs: 500 });
    expect(swipeStep(g(60), true)).toBe(0);
    expect(swipeStep(g(61), true)).toBe(1);
    expect(swipeStep(g(-60), true)).toBe(0);
    expect(swipeStep(g(120, 499), true)).toBe(1);
    expect(swipeStep(g(120, 500), true)).toBe(0);
    expect(swipeStep(g(120, 2000), true)).toBe(0); // a slow drag is not a swipe
  });
  it('a short tap or a nudge is nothing', () => {
    expect(swipeStep(g(0, 40), true)).toBe(0);
    expect(swipeStep(g(8, 60), true)).toBe(0);
  });
  it('a mostly vertical move is a scroll, not a swipe', () => {
    expect(swipeStep(g(90, 200, 150), true)).toBe(0);
    expect(swipeStep(g(90, 200, 80), true)).toBe(1);
  });
});

describe('startsOnIgnored', () => {
  function tree() {
    const root = document.createElement('div');
    root.innerHTML = `
      <p id="text">מערבבים את הבצק</p>
      <div data-timer><span id="timer-label">שלב 2: 40 דקות</span><button id="pause">השהיה</button></div>
      <label><input id="tick" type="checkbox" /> <span id="tick-name">קמח</span></label>
      <div id="strip" style="overflow-x: auto"><span id="inside-strip">תוכן רחב</span></div>
      <div data-no-swipe><span id="marked">סימון</span></div>`;
    document.body.append(root);
    return root;
  }
  const at = (root: HTMLElement, id: string) => startsOnIgnored(root.querySelector(`#${id}`), root);

  afterEach(() => void (document.body.innerHTML = ''));

  it('the step text starts a swipe', () => {
    expect(at(tree(), 'text')).toBe(false);
  });
  it('a timer, a checkbox (and its label), a button and anything marked data-no-swipe do not', () => {
    const root = tree();
    for (const id of ['timer-label', 'pause', 'tick', 'tick-name', 'marked']) expect(at(root, id), id).toBe(true);
  });
  it('a scrollable element does, only while it really scrolls sideways', () => {
    const root = tree();
    const strip = root.querySelector('#strip') as HTMLElement;
    expect(at(root, 'inside-strip')).toBe(false); // nothing to scroll: a swipe over it is a swipe
    Object.defineProperty(strip, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 300, configurable: true });
    expect(at(root, 'inside-strip')).toBe(true);
  });
  it('a missing target is ignored', () => {
    expect(startsOnIgnored(null, document.body)).toBe(true);
  });
});
