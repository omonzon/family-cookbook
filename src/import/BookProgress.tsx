import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui';
import type { BookProgress as Progress } from './bookRunner';
import { clock } from './bookView';
import { PagesText } from './PagesText';

// IMPORT_PLAN F3: the screen while a book is being read: which pages are with the AI, a bar, the recipes
// found so far, the time, and "עצירה". The one live region says the window in hand (it changes once per
// window); the counts and the clock are outside it, so a screen reader is not read a new number every second.

const nowMs = () => Date.now();

export function BookProgressView({ progress, totalPages, startedAt, stopping, onStop }: { progress: Progress | null; totalPages: number; startedAt: number; stopping: boolean; onStop: () => void }) {
  const [seconds, setSeconds] = useState(0);
  // The cost screen (or the review) that had the focus is gone: the heading is where a screen reader's attention goes (final review L1).
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const t = setInterval(() => setSeconds((nowMs() - startedAt) / 1000), 1000);
    return () => clearInterval(t);
  }, [startedAt]);

  const w = progress?.window ?? null;
  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const where = w ? (
    <>
      <PagesText from={w.start} to={w.end} /> מתוך {totalPages}
    </>
  ) : (
    'מתחילים'
  );
  const state = progress?.phase === 'waiting' ? 'ממתינים לפני ניסיון נוסף' : progress?.phase === 'rendering' ? 'מכינים את העמודים' : progress ? 'ה-AI קורא' : '';
  return (
    <section aria-labelledby="book-run-h" className="flex min-w-0 flex-col gap-4" data-testid="book-progress">
      <h2 id="book-run-h" ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
        סורקים את הספר
      </h2>
      <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
        <p role="status" data-testid="book-window" className="min-w-0 text-lg font-semibold break-words">
          {where}
          {state ? ` · ${state}` : ''}
        </p>
        <div role="progressbar" aria-label="התקדמות הסריקה" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} מתוך ${total} חלקים`} className="h-3 w-full overflow-hidden rounded-full bg-sunken">
          <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-sm text-ink-muted tabular-nums">
          <span data-testid="book-done">{done}</span> מתוך {total} חלקים
        </p>
        <p data-testid="book-found" className="tabular-nums">
          נמצאו עד עכשיו {progress?.found ?? 0} מתכונים
        </p>
        {(progress?.failed.length ?? 0) > 0 && <p className="text-sm text-ink-muted">חלקים שלא הצלחנו לקרוא: {progress?.failed.length}. נציע לנסות אותם שוב בסוף.</p>}
        <p data-testid="book-elapsed" className="text-sm text-ink-muted tabular-nums">
          עברו {clock(seconds)}
        </p>
      </div>
      <p className="text-ink-muted">השאירו את המסך פתוח. אפשר לעצור בכל רגע, ומה שנמצא עד אז יישאר לבדיקה.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onStop} disabled={stopping}>
          {stopping ? 'עוצרים אחרי הקריאה הנוכחית…' : 'עצירה'}
        </Button>
      </div>
    </section>
  );
}
