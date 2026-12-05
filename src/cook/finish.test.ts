import { describe, expect, it } from 'vitest';
import { finishDecision } from './finish';

describe('finishDecision (spoken "סיום")', () => {
  it('leaves at once when nothing would be lost', () => {
    expect(finishDecision({ checkedCount: 0, runningTimers: 0, confirmPending: false })).toBe('leave');
  });

  it('asks first when ticked ingredients would be lost', () => {
    expect(finishDecision({ checkedCount: 3, runningTimers: 0, confirmPending: false })).toBe('confirm');
  });

  it('asks first when a timer is still running', () => {
    expect(finishDecision({ checkedCount: 0, runningTimers: 2, confirmPending: false })).toBe('confirm');
  });

  it('leaves on the second "סיום" while the question is open', () => {
    expect(finishDecision({ checkedCount: 3, runningTimers: 2, confirmPending: true })).toBe('leave');
  });
});
