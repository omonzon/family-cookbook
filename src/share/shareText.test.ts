import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shareText, waMeUrl } from './shareText';

const TEXT = '🍲 *שקשוקה של סבתא*\n• 4 ביצים';

function setShare(fn: unknown): void {
  Object.defineProperty(navigator, 'share', { value: fn, configurable: true, writable: true });
}

/** A phone or tablet (touch is the main pointer) or a computer (mouse). */
function asDevice(kind: 'touch' | 'desktop'): void {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: kind === 'touch' && q === '(pointer: coarse)', media: q }));
}

beforeEach(() => asDevice('touch'));

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom has no navigator.share: remove what a test defined.
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'canShare');
  vi.restoreAllMocks();
});

describe('waMeUrl', () => {
  it('encodes the text for wa.me', () => {
    expect(waMeUrl(TEXT)).toBe(`https://wa.me/?text=${encodeURIComponent(TEXT)}`);
  });
});

describe('shareText', () => {
  it('without navigator.share it opens wa.me at once (still inside the click)', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    void shareText(TEXT);
    expect(open).toHaveBeenCalledWith(waMeUrl(TEXT), '_blank', 'noopener,noreferrer');
  });

  it('prefers navigator.share and does not open wa.me when it works', async () => {
    const share = vi.fn(() => Promise.resolve());
    setShare(share);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await shareText(TEXT);
    expect(share).toHaveBeenCalledWith({ text: TEXT });
    expect(open).not.toHaveBeenCalled();
  });

  it('on a computer the "WhatsApp" button opens WhatsApp, not the system share menu', async () => {
    asDevice('desktop');
    const share = vi.fn(() => Promise.resolve());
    setShare(share);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await shareText(TEXT);
    expect(share).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(waMeUrl(TEXT), '_blank', 'noopener,noreferrer');
  });

  it('the person closing the share sheet is not a failure: nothing else opens', async () => {
    setShare(vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError'))));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await shareText(TEXT);
    expect(open).not.toHaveBeenCalled();
  });

  it('falls back to wa.me when sharing fails for another reason', async () => {
    setShare(vi.fn(() => Promise.reject(new DOMException('no', 'NotAllowedError'))));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await shareText(TEXT);
    expect(open).toHaveBeenCalledWith(waMeUrl(TEXT), '_blank', 'noopener,noreferrer');
  });

  it('falls back to wa.me when canShare says the text cannot be shared', async () => {
    const share = vi.fn(() => Promise.resolve());
    setShare(share);
    Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true, writable: true });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await shareText(TEXT);
    expect(share).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
