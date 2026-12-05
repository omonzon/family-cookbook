import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Button } from '../components/ui';
import { bookCostLine, checkPageRange, estimateMinutes, planRange } from './book';
import { PagesText } from './PagesText';

// IMPORT_PLAN F1: the screen shown before a cookbook is read. Reading costs AI calls (the family's shared
// quota, or the person's own key) and takes minutes, so nothing starts until "התחלת סריקה".

function PageField({ id, label, value, onChange, invalid, describedBy, testId }: { id: string; label: string; value: string; onChange: (v: string) => void; invalid: boolean; describedBy: string | undefined; testId: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-base font-semibold">
        {label}
      </label>
      <input
        id={id}
        data-testid={testId}
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid ? 'true' : undefined}
        aria-describedby={describedBy}
        className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink tabular-nums"
      />
    </div>
  );
}

export function BookPlan({
  fileName,
  numPages,
  personalKey,
  resume,
  onStart,
  onCancel,
}: {
  fileName: string;
  numPages: number;
  /** The person's own Gemini key is in use (who pays). */
  personalKey: boolean;
  /** IMPORT_PLAN F7: pages 1..16 of this file were already read on this device (an unfinished scan): offered before a new one. */
  resume?: { ranges: { from: number; to: number }[]; onContinue: () => void; onRestart: () => void } | undefined;
  onStart: (range: { from: number; to: number }) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  // The wait screen that had the focus is gone: the heading is where a screen reader's attention goes (final review L1).
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(numPages));
  const check = checkPageRange(from, to, numPages);
  const calls = check.ok ? planRange(check.from, check.to).length : 0;
  const errorId = `${uid}-error`;
  const hintId = `${uid}-hint`;
  const describedBy = check.ok ? hintId : `${errorId} ${hintId}`;
  return (
    <section aria-labelledby={`${uid}-h`} className="flex min-w-0 flex-col gap-4" data-testid="book-plan">
      <h2 id={`${uid}-h`} ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
        נמצא ספר מתכונים
      </h2>
      {resume && (
        <div role="status" data-testid="book-resume" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-accent bg-sunken p-4">
          <p className="font-semibold">
            נמצאה סריקה קודמת של{' '}
            {resume.ranges.map((r, i) =>
              i === 0 ? <PagesText key={r.from} from={r.from} to={r.to} /> : (
                <Fragment key={r.from}>
                  {' '}
                  ו-<bdi dir="ltr">{r.from === r.to ? r.from : `${r.from}–${r.to}`}</bdi>
                </Fragment>
              ),
            )}
            . להמשיך משם?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={resume.onContinue}>
              המשך
            </Button>
            <Button onClick={resume.onRestart}>להתחיל מחדש</Button>
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
        <p data-testid="book-file-name" dir="auto" className="min-w-0 text-lg font-semibold break-words">
          {fileName}
        </p>
        <p>{numPages} עמודים</p>
        <p data-testid="book-calls" className="tabular-nums">
          קריאות ל-AI: {check.ok && 'לפחות '}
          <strong>{check.ok ? calls : '—'}</strong>
        </p>
        <p data-testid="book-minutes">{check.ok ? `זמן משוער: כ-${estimateMinutes(calls)} דקות` : 'זמן משוער: —'}</p>
        <p className="text-ink-muted">{bookCostLine(personalKey)}</p>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-base font-semibold">איזה חלק מהספר לסרוק</legend>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <PageField id={`${uid}-from`} label="מאיזה עמוד" value={from} onChange={setFrom} invalid={!check.ok && (check.field === 'from' || check.field === 'order')} describedBy={describedBy} testId="book-from" />
          <PageField id={`${uid}-to`} label="עד איזה עמוד" value={to} onChange={setTo} invalid={!check.ok && (check.field === 'to' || check.field === 'order')} describedBy={describedBy} testId="book-to" />
        </div>
        <p id={hintId} className="text-sm text-ink-muted">
          אפשר לדלג על התוכן, על הפרסומות ועל האחרית. השאירו את המסך פתוח בזמן הסריקה.
        </p>
        {!check.ok && (
          <p id={errorId} role="alert" data-testid="book-range-error" className="text-danger">
            {check.message}
          </p>
        )}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!check.ok} onClick={() => check.ok && onStart({ from: check.from, to: check.to })}>
          התחלת סריקה
        </Button>
        <Button onClick={onCancel}>ביטול</Button>
      </div>
    </section>
  );
}
