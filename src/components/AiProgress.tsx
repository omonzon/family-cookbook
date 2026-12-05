import { Check, Circle, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';

// UX D1: what an AI wait looks like. A list of stages with the current one marked. The page moves
// `stage` when something really happened (the photos are ready, the request is out, the answer is
// back); nothing here advances on a timer. The clock only counts seconds: after 5 s it shows them,
// after 20 s it says the wait is longer than usual. A screen reader hears the current stage when
// it changes (one live region), not the seconds.

export const SLOW_NOTE = 'זה לוקח יותר מהרגיל, עוד רגע…';
const SHOW_SECONDS_AFTER = 5;
const SLOW_AFTER = 20;

/** The clock, read here so render code stays pure (react-hooks flags Date.now()). */
const nowMs = () => Date.now();

export function AiProgress({ stages, stage }: { stages: readonly string[]; stage: number }) {
  const [startedAt] = useState(nowMs);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds(Math.floor((nowMs() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [startedAt]);

  const current = Math.min(Math.max(stage, 0), stages.length - 1);
  const slow = seconds >= SLOW_AFTER;
  return (
    <div data-testid="ai-progress" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      {/* Changes only with the stage (and once, when the wait turns slow): the seconds are outside it. */}
      <p role="status" className="sr-only">
        {stages[current]}
        {slow ? `. ${SLOW_NOTE}` : ''}
      </p>
      <ol className="flex min-w-0 flex-col gap-2">
        {stages.map((label, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'waiting';
          return (
            <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined} className={`flex min-w-0 items-center gap-2 ${state === 'waiting' ? 'text-ink-muted' : 'text-ink'} ${state === 'current' ? 'font-semibold' : ''}`}>
              {state === 'done' ? (
                <Check aria-hidden="true" className="size-5 shrink-0 text-olive" />
              ) : state === 'current' ? (
                <Loader2 aria-hidden="true" className="size-5 shrink-0 animate-spin text-accent motion-reduce:animate-none" />
              ) : (
                <Circle aria-hidden="true" className="size-5 shrink-0" />
              )}
              <span className="min-w-0 break-words">{label}</span>
              {state === 'done' && <span className="sr-only">(הסתיים)</span>}
            </li>
          );
        })}
      </ol>
      {seconds >= SHOW_SECONDS_AFTER && (
        <p data-testid="ai-elapsed" className="text-sm text-ink-muted tabular-nums">
          עברו {seconds} שניות
        </p>
      )}
      {slow && <p className="text-ink">{SLOW_NOTE}</p>}
    </div>
  );
}
