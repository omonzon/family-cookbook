/**
 * The rules for the kitchen timer in cook mode, shared by the buttons and the voice commands.
 *
 * One timer at a time: while one is running or paused, no other can start (the person has to let it
 * finish or cancel it). The old one is never replaced or deleted by a new start. Finished timers
 * stay in the list until they are closed and do not block. The rule is per recipe, because cook
 * mode shows only that recipe's timers.
 */
import type { Timer, TimerStore } from './timers';

export type TimerCommand = 'timer-start' | 'timer-stop' | 'timer-pause';

export interface StepTimerContext {
  recipeId: string;
  stepId: string | null;
  /** 1-based, as shown to the person. */
  stepNumber: number;
  /** The timer the current step suggests (from its text or its own `timerSec`), if any. */
  suggestion: { label: string; seconds: number } | undefined;
  /** Milliseconds since the epoch. */
  now: number;
}

export type TimerOutcome =
  | { ok: true; effect: 'started' | 'resumed' | 'paused' | 'stopped' | 'dismissed'; message: string }
  | { ok: false; reason: 'busy' | 'no-timer-in-step' | 'nothing-to-pause' | 'already-paused' | 'nothing-to-stop' | 'refused'; message: string };

type RulesStore = Pick<TimerStore, 'list' | 'start' | 'pause' | 'resume' | 'cancel'>;

/** Shown next to the disabled start buttons and as the voice feedback. */
export const TIMER_BUSY_NOTE = 'טיימר כבר פועל. אפשר להפעיל טיימר חדש אחרי שיסתיים או יבוטל.';

const isActive = (t: Timer) => t.state === 'running' || t.state === 'paused';

/** True while a running or a paused timer is in `timers` (pass the recipe's own timers). */
export function timerBlocksStart(timers: readonly Timer[]): boolean {
  return timers.some(isActive);
}

const ok = (effect: Extract<TimerOutcome, { ok: true }>['effect'], message: string): TimerOutcome => ({ ok: true, effect, message });
const blocked = (reason: Extract<TimerOutcome, { ok: false }>['reason'], message: string): TimerOutcome => ({ ok: false, reason, message });

function mine(store: RulesStore, ctx: StepTimerContext): Timer[] {
  return store.list(ctx.now).filter((t) => t.recipeId === ctx.recipeId);
}

/** Starts the current step's timer unless one is already active (running or paused). */
export function startStepTimer(store: RulesStore, ctx: StepTimerContext): TimerOutcome {
  if (timerBlocksStart(mine(store, ctx))) return blocked('busy', TIMER_BUSY_NOTE);
  if (!ctx.suggestion) return blocked('no-timer-in-step', 'אין טיימר בשלב הזה.');
  const id = store.start(
    { label: `שלב ${ctx.stepNumber}: ${ctx.suggestion.label}`, recipeId: ctx.recipeId, stepId: ctx.stepId, seconds: ctx.suggestion.seconds },
    ctx.now,
  );
  return id === '' ? blocked('refused', 'אי אפשר להפעיל עוד טיימר כרגע.') : ok('started', 'הטיימר הופעל.');
}

/**
 * A spoken timer command. Start resumes a paused timer first (so "טיימר" twice pauses nothing and
 * continues), pause freezes the running one, stop cancels the active one (oldest first, in case
 * several are left from before the one-timer rule) or, when only finished ones remain, dismisses them.
 */
export function applyTimerCommand(command: TimerCommand, store: RulesStore, ctx: StepTimerContext): TimerOutcome {
  const timers = mine(store, ctx);
  const running = timers.find((t) => t.state === 'running');
  const paused = timers.find((t) => t.state === 'paused');
  switch (command) {
    case 'timer-start': {
      if (!running && paused) {
        store.resume(paused.id, ctx.now);
        return ok('resumed', 'הטיימר ממשיך.');
      }
      return startStepTimer(store, ctx);
    }
    case 'timer-pause': {
      if (running) {
        store.pause(running.id, ctx.now);
        return ok('paused', 'הטיימר הושהה. אמרו "המשך טיימר" כדי להמשיך.');
      }
      return paused ? blocked('already-paused', 'הטיימר כבר מושהה. אמרו "המשך טיימר" כדי להמשיך.') : blocked('nothing-to-pause', 'אין טיימר פועל להשהיה.');
    }
    case 'timer-stop': {
      const active = timers.find(isActive);
      if (active) {
        store.cancel(active.id);
        return ok('stopped', 'הטיימר בוטל.');
      }
      const done = timers.filter((t) => t.state === 'done');
      if (done.length > 0) {
        for (const t of done) store.cancel(t.id);
        return ok('dismissed', 'הטיימר שהסתיים נסגר.');
      }
      return blocked('nothing-to-stop', 'אין טיימר לעצירה.');
    }
  }
}
