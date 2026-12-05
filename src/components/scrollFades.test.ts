import { describe, expect, it } from 'vitest';
import { scrollFades } from './scrollFades';

// RTL: scrollLeft is 0 at the start (right edge) and goes negative towards the end (left).
describe('scrollFades', () => {
  it('no fades when everything fits (wide screens, few buttons)', () => {
    expect(scrollFades({ scrollLeft: 0, scrollWidth: 900, clientWidth: 900 })).toEqual({ start: false, end: false });
  });

  it('at the start of an RTL row only the end (left) fades', () => {
    expect(scrollFades({ scrollLeft: 0, scrollWidth: 1400, clientWidth: 360 })).toEqual({ start: false, end: true });
  });

  it('in the middle both sides fade', () => {
    expect(scrollFades({ scrollLeft: -500, scrollWidth: 1400, clientWidth: 360 })).toEqual({ start: true, end: true });
  });

  it('at the end of an RTL row only the start (right) fades', () => {
    expect(scrollFades({ scrollLeft: -1040, scrollWidth: 1400, clientWidth: 360 })).toEqual({ start: true, end: false });
  });

  it('tolerates sub-pixel scroll positions at both ends', () => {
    expect(scrollFades({ scrollLeft: -0.5, scrollWidth: 1400, clientWidth: 360 })).toEqual({ start: false, end: true });
    expect(scrollFades({ scrollLeft: -1039.6, scrollWidth: 1400, clientWidth: 360 })).toEqual({ start: true, end: false });
  });

  it('works with the old positive RTL scrollLeft model too', () => {
    expect(scrollFades({ scrollLeft: 1040, scrollWidth: 1400, clientWidth: 360 })).toEqual({ start: true, end: false });
  });
});
