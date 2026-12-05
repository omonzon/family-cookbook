import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Button, Notice } from '../components/ui';
import type { BookSaver, SaveReason } from './bookSave';

// IMPORT_PLAN F6: while the chosen recipes of a book are saved, and what happened when it is over. The live
// region says what is going on without numbers (a count there would be read out at every recipe); the
// count is in the page, and the heading of the summary takes the focus when it appears.

const REASON_TEXT: Record<SaveReason, string> = {
  refused: 'הספר לא אישר את השמירה של חלק מהמתכונים. כדאי לבדוק שיש לכם הרשאת עריכה, ואז לנסות שוב.',
  timeout: 'לא התקבלה תשובה מהשרת על חלק מהמתכונים. אפשר לבדוק את החיבור ולנסות שוב.',
  invalid: 'חלק מהמתכונים לא עברו בדיקה ולכן לא נשמרו.',
  error: 'השמירה של חלק מהמתכונים לא הצליחה. אפשר לנסות שוב.',
};

export function BookSaving({ saver, skipped, onExit, onBack }: { saver: BookSaver; skipped: number; onExit: () => void; onBack?: (() => void) | undefined }) {
  const snap = useSyncExternalStore(saver.subscribe, saver.getSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  const done = !snap.running;
  // The saving screen appears, and then the summary: each heading is where a screen reader's attention goes
  // (the review's bar that had the focus is gone; final review L1).
  useEffect(() => {
    heading.current?.focus();
  }, [done]);

  if (snap.running) {
    const pct = snap.total > 0 ? Math.round((snap.saved / snap.total) * 100) : 0;
    return (
      <section aria-labelledby="book-saving-h" className="flex min-w-0 flex-col gap-4" data-testid="book-saving">
        <h2 id="book-saving-h" ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
          שומרים את המתכונים
        </h2>
        <p role="status" className="text-ink-muted">
          אפשר לעצור בכל רגע. מה שכבר נשמר יישאר בספר.
        </p>
        <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
          <p data-testid="book-save-count" className="text-lg font-semibold tabular-nums">
            נשמרו {snap.saved} מתוך {snap.total}
          </p>
          <div role="progressbar" aria-label="התקדמות השמירה" aria-valuemin={0} aria-valuemax={snap.total} aria-valuenow={snap.saved} className="h-3 w-full overflow-hidden rounded-full bg-sunken">
            <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => saver.stop()} disabled={snap.stopped}>
            {snap.stopped ? 'עוצרים אחרי המתכונים שבדרך…' : 'עצירה'}
          </Button>
        </div>
      </section>
    );
  }

  const reasons = [...new Set(saver.results.flatMap((r) => (r.status === 'failed' && r.reason ? [r.reason] : [])))];
  return (
    <section aria-labelledby="book-summary-h" className="flex min-w-0 flex-col gap-4" data-testid="book-summary">
      <h2 id="book-summary-h" ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
        {snap.stopped ? 'השמירה נעצרה' : 'השמירה הסתיימה'}
      </h2>
      <ul className="flex min-w-0 flex-col gap-1 text-lg">
        <li data-testid="book-summary-saved">
          נשמרו {snap.saved}
          {snap.withoutCover > 0 ? `, מהם ${snap.withoutCover} בלי תמונה ראשית` : ''}
        </li>
        {skipped > 0 && <li>דולגו {skipped}</li>}
        {snap.failed > 0 && <li data-testid="book-summary-failed">נכשלו {snap.failed}</li>}
        {snap.stopped && snap.waiting > 0 && <li>{snap.waiting} לא נשמרו כי עצרתם</li>}
      </ul>
      {reasons.map((reason) => (
        <Notice key={reason} tone="error">
          {REASON_TEXT[reason]}
        </Notice>
      ))}
      <div className="flex flex-wrap gap-2">
        <a href="#/" className="inline-flex min-h-11 items-center rounded-full border border-accent bg-accent px-5 font-semibold text-on-accent">
          לספר
        </a>
        {snap.failed > 0 && <Button onClick={() => void saver.retryFailed()}>ניסיון חוזר לנכשלים</Button>}
        {snap.stopped && snap.waiting > 0 && <Button onClick={() => void saver.start()}>שמירת השאר</Button>}
        {/* Final review L2: recipes that were skipped, failed or left are still in the scan: back to the list they came from. */}
        {onBack && (skipped > 0 || snap.failed > 0 || snap.waiting > 0) && <Button onClick={onBack}>חזרה לרשימה</Button>}
        <Button onClick={onExit}>ייבוא אחר</Button>
      </div>
    </section>
  );
}
