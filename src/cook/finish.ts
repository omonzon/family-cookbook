/**
 * What a spoken "סיום" does in cook mode. Leaving drops the ticked ingredients (they live in the
 * page) and the screen stops showing the running timers, so when either exists the first
 * "סיום" only asks; a second one while the question is open leaves.
 */
export function finishDecision(s: { checkedCount: number; runningTimers: number; confirmPending: boolean }): 'leave' | 'confirm' {
  if (s.confirmPending) return 'leave';
  return s.checkedCount > 0 || s.runningTimers > 0 ? 'confirm' : 'leave';
}
