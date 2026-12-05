import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRIVACY_NOTE_KEY, markPrivacyNoteSeen, privacyNoteStartsOpen } from './privacyNote';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('advisor privacy note (open the first time on a device, closed afterwards)', () => {
  it('uses the documented key', () => {
    expect(PRIVACY_NOTE_KEY).toBe('cookbook.advisorPrivacySeen');
  });
  it('starts open on a device that has not seen it', () => {
    expect(privacyNoteStartsOpen()).toBe(true);
  });
  it('is closed once it was marked as seen', () => {
    markPrivacyNoteSeen();
    expect(localStorage.getItem('cookbook.advisorPrivacySeen')).toBe('1');
    expect(privacyNoteStartsOpen()).toBe(false);
  });
  it('anything but the marker counts as not seen', () => {
    localStorage.setItem('cookbook.advisorPrivacySeen', 'yes please');
    expect(privacyNoteStartsOpen()).toBe(true);
  });
  it('blocked storage: stays open (the safe side for a legal text) and never throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(privacyNoteStartsOpen()).toBe(true);
    expect(() => markPrivacyNoteSeen()).not.toThrow();
  });
});
