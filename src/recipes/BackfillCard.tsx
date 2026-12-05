import { Sparkles, Square, X } from 'lucide-react';
import { Button } from '../components/ui';
import type { Recipe } from '../model/recipe';
import type { BackfillResult } from './backfillProfiles';
import { nutritionErrorMessage } from './recompute';
import { useBackfill, type BackfillState } from './useBackfill';

// "חישוב מדדים לכל המתכונים": for editors, on the home page, while some recipes have no ratings (or ratings
// that are out of date). It rates them one after the other with the AI, shows "N מתוך M", can be stopped, and
// waits when the AI service is busy. Starting it again only does what is left. See ./backfillProfiles.ts.

function summary(r: BackfillResult): string[] {
  const lines: string[] = [];
  if (r.saved > 0) lines.push(r.saved === 1 ? 'מתכון אחד קיבל מדדים.' : `${r.saved} מתכונים קיבלו מדדים.`);
  if (r.saved === 0 && r.outcome === 'complete') lines.push('אין מתכונים שדורשים חישוב מדדים.');
  if (r.failed > 0) lines.push(r.failed === 1 ? 'מתכון אחד לא הצליח. אפשר לנסות שוב.' : `${r.failed} מתכונים לא הצליחו. אפשר לנסות שוב.`);
  if (r.outcome === 'stopped') lines.push('עצרתם את החישוב. אפשר להמשיך בכל זמן, וממשיכים ממה שנשאר.');
  if (r.outcome === 'limit' || r.outcome === 'error') {
    lines.push(r.error !== undefined ? nutritionErrorMessage(r.error) : 'החישוב נעצר.');
    lines.push('אפשר להמשיך מאוחר יותר, וממשיכים ממה שנשאר.');
  }
  return lines;
}

function Running({ state, onStop }: { state: Extract<BackfillState, { phase: 'running' }>; onStop: () => void }) {
  const { progress, stopping } = state;
  const wait = progress.waiting;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p role="status" data-testid="backfill-progress" className="text-base font-semibold text-ink">
        מחשבים מדדים: <bdi>{progress.done}</bdi> מתוך <bdi>{progress.total}</bdi>
      </p>
      <progress value={progress.done} max={Math.max(1, progress.total)} aria-label="התקדמות חישוב המדדים" className="h-2 w-full min-w-0 accent-accent" />
      {progress.current && !wait && (
        <p className="min-w-0 truncate text-sm text-ink-muted" data-testid="backfill-current">
          <bdi>{progress.current}</bdi>
        </p>
      )}
      {wait && (
        <p data-testid="backfill-waiting" className="rounded-lg bg-sunken px-2.5 py-1.5 text-sm font-semibold text-ink">
          {wait.reason === 'busy' ? 'שירות ה-AI עמוס כרגע.' : 'מכסת ה-AI נגמרה לעכשיו.'} ממתינים {wait.seconds} שניות וממשיכים.
        </p>
      )}
      <Button data-testid="backfill-stop" onClick={onStop} disabled={stopping} className="self-start">
        <Square aria-hidden="true" className="size-4 shrink-0" />
        {stopping ? 'עוצרים…' : 'עצירה'}
      </Button>
    </div>
  );
}

export function BackfillCard({
  recipes,
  online,
  rate,
  sleep,
}: {
  recipes: readonly Recipe[];
  online: boolean;
  rate: (recipe: Recipe, latest: () => Recipe) => Promise<'saved' | 'changed' | 'nothing'>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}) {
  const { todo, state, start, stop, close } = useBackfill({ recipes, rate, ...(sleep ? { sleep } : {}) });
  if (state.phase === 'idle' && todo === 0) return null;
  return (
    <section aria-label="מדדים למתכונים" data-testid="backfill-card" data-print-hide className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-3.5 shadow-card">
      {state.phase === 'idle' && (
        <>
          <p className="flex min-w-0 items-start gap-2 text-base text-ink">
            <Sparkles aria-hidden="true" className="mt-1 size-5 shrink-0 text-olive" />
            <span className="min-w-0" data-testid="backfill-todo">
              {todo === 1 ? 'למתכון אחד אין עדיין מדדים מעודכנים' : `ל-${todo} מתכונים אין עדיין מדדים מעודכנים`} (קושי, אלרגנים, זמן המתנה). בלעדיהם הם לא יופיעו בסינון לפי קושי או אלרגן.
            </span>
          </p>
          <div className="flex min-w-0 flex-col items-start gap-1.5">
            <Button variant="primary" data-testid="backfill-start" disabled={!online} onClick={start}>
              חישוב מדדים לכל המתכונים
            </Button>
            <p className="text-xs text-ink-muted">{online ? 'ה-AI מחשב מתכון אחרי מתכון, ואפשר לעצור בכל רגע. זה משתמש במכסת ה-AI שלכם.' : 'אין חיבור לרשת. חישוב מדדים צריך חיבור.'}</p>
          </div>
        </>
      )}
      {state.phase === 'running' && <Running state={state} onStop={stop} />}
      {state.phase === 'finished' && (
        <div className="flex min-w-0 flex-col gap-2" data-testid="backfill-result">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div role="status" className="flex min-w-0 flex-col gap-1 text-base text-ink">
              {summary(state.result).map((line) => (
                <p key={line} className="min-w-0 break-words">
                  {line}
                </p>
              ))}
            </div>
            <button type="button" onClick={close} aria-label="סגירה" className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line bg-surface text-ink hover:border-accent">
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          {todo > 0 && (
            <Button data-testid="backfill-continue" disabled={!online} onClick={start} className="self-start">
              להמשיך עם {todo === 1 ? 'המתכון שנשאר' : `${todo} המתכונים שנשארו`}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
