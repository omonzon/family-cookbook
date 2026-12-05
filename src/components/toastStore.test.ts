import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, pauseToast, resetToasts, resumeToast, showToast, toastEpoch, toastSnapshot } from './toastStore';

const TRASHED = { message: 'המתכון עבר לסל המחזור', action: { label: 'ביטול', onClick: () => {} } };

beforeEach(() => {
  vi.useFakeTimers();
  resetToasts();
});
afterEach(() => {
  resetToasts();
  vi.useRealTimers();
});

describe('toast store', () => {
  it('shows a toast and removes it after its time', () => {
    const id = showToast({ ...TRASHED, durationMs: 8000 });
    expect(toastSnapshot().map((t) => t.message)).toEqual(['המתכון עבר לסל המחזור']);
    vi.advanceTimersByTime(7999);
    expect(toastSnapshot().map((t) => t.id)).toEqual([id]);
    vi.advanceTimersByTime(2);
    expect(toastSnapshot()).toEqual([]);
  });

  it('stays while it is paused (hover, focus) and restarts its full time when released', () => {
    const id = showToast({ ...TRASHED, durationMs: 8000 });
    vi.advanceTimersByTime(5000);
    pauseToast(id);
    vi.advanceTimersByTime(60_000);
    expect(toastSnapshot()).toHaveLength(1);
    resumeToast(id);
    vi.advanceTimersByTime(7999);
    expect(toastSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(2);
    expect(toastSnapshot()).toEqual([]);
  });

  it('a toast without a time (an error) stays until it is dismissed, also after a pause and a resume', () => {
    const id = showToast({ message: 'השמירה נכשלה: אין לכם הרשאה לפעולה הזאת. הטיוטה נשמרה.', tone: 'error', durationMs: null });
    vi.advanceTimersByTime(10 * 60_000);
    expect(toastSnapshot()).toHaveLength(1);
    pauseToast(id);
    resumeToast(id);
    vi.advanceTimersByTime(10 * 60_000);
    expect(toastSnapshot()).toHaveLength(1);
    dismissToast(id);
    expect(toastSnapshot()).toEqual([]);
  });

  it('a toast with the same key replaces the earlier one and restarts its time', () => {
    showToast({ ...TRASHED, key: 'recipe-trashed', durationMs: 8000 });
    vi.advanceTimersByTime(6000);
    showToast({ message: 'עוד מתכון עבר לסל המחזור', key: 'recipe-trashed', durationMs: 8000 });
    expect(toastSnapshot().map((t) => t.message)).toEqual(['עוד מתכון עבר לסל המחזור']);
    vi.advanceTimersByTime(6000);
    expect(toastSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(2001);
    expect(toastSnapshot()).toEqual([]);
  });

  it('keeps at most three, dropping the oldest transient one first', () => {
    for (let i = 1; i <= 5; i++) showToast({ message: `הודעה ${i}`, durationMs: 8000 });
    expect(toastSnapshot().map((t) => t.message)).toEqual(['הודעה 3', 'הודעה 4', 'הודעה 5']);
  });

  it('an error is not pushed out by newer transient toasts', () => {
    showToast({ message: 'השמירה נכשלה', tone: 'error', durationMs: null });
    for (let i = 1; i <= 4; i++) showToast({ message: `הודעה ${i}`, durationMs: 8000 });
    const messages = toastSnapshot().map((t) => t.message);
    expect(messages).toContain('השמירה נכשלה');
    expect(messages).toHaveLength(3);
  });

  it('dismissing an unknown or already gone toast is harmless, and so is pausing it', () => {
    expect(() => {
      dismissToast('nope');
      pauseToast('nope');
      resumeToast('nope');
    }).not.toThrow();
    const id = showToast({ ...TRASHED, durationMs: 8000 });
    dismissToast(id);
    expect(() => {
      dismissToast(id);
      resumeToast(id);
    }).not.toThrow();
    vi.advanceTimersByTime(20_000);
    expect(toastSnapshot()).toEqual([]);
  });

  it('the snapshot is stable until something changes (useSyncExternalStore needs that)', () => {
    showToast({ ...TRASHED, durationMs: 8000 });
    expect(toastSnapshot()).toBe(toastSnapshot());
  });
});

describe('toast store (Fable review F9)', () => {
  it('a new bar is never the one dropped: three persistent errors do not discard a new undo bar', () => {
    for (let i = 1; i <= 3; i++) showToast({ message: `השמירה נכשלה ${i}`, tone: 'error', durationMs: null });
    showToast({ message: 'המתכון עבר לסל המחזור', durationMs: 8000, action: { label: 'ביטול', onClick: () => {} } });
    const messages = toastSnapshot().map((t) => t.message);
    expect(messages).toHaveLength(3);
    expect(messages).toContain('המתכון עבר לסל המחזור');
    expect(messages).not.toContain('השמירה נכשלה 1'); // the oldest error made room
    vi.advanceTimersByTime(8001);
    expect(toastSnapshot().map((t) => t.message)).toEqual(['השמירה נכשלה 2', 'השמירה נכשלה 3']);
  });

  it('a new persistent error also stays when the others are persistent', () => {
    for (let i = 1; i <= 4; i++) showToast({ message: `שגיאה ${i}`, tone: 'error', durationMs: null });
    expect(toastSnapshot().map((t) => t.message)).toEqual(['שגיאה 2', 'שגיאה 3', 'שגיאה 4']);
  });
});

// Fable final review L4: a bar raised after the person signed out would be shown to the next person.
describe('toast epoch (L4)', () => {
  it('resetToasts (sign-out, account deletion, another person signing in) starts a new epoch', () => {
    const before = toastEpoch();
    resetToasts();
    expect(toastEpoch()).toBe(before + 1);
    expect(toastEpoch()).toBe(toastEpoch());
  });

  it('a bar raised for an earlier epoch is dropped; one for the current epoch (or with none) shows', () => {
    const epoch = toastEpoch();
    resetToasts();
    expect(showToast({ message: 'השמירה נכשלה: אין לכם הרשאה לפעולה הזאת.', tone: 'error', durationMs: null, epoch })).toBe('');
    expect(toastSnapshot()).toEqual([]);
    showToast({ message: 'המתכון עבר לסל המחזור', epoch: toastEpoch() });
    showToast({ message: 'בלי תקופה' });
    expect(toastSnapshot().map((t) => t.message)).toEqual(['המתכון עבר לסל המחזור', 'בלי תקופה']);
  });
});
