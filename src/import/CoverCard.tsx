import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Button } from '../components/ui';
import type { CoverUpload } from './coverUpload';

// IMPORT_PLAN G4/G5: the "תמונה ראשית" card of the import review: a preview of the picture the import
// found for the recipe (the page's photo, a crop of a scan, a frame of the person's video), a checkbox
// "להוסיף כתמונה ראשית" (on by default), "הסרה", and, while it uploads beside the review, its progress.
// The words of the live region carry no changing numbers (a count would be announced at every change).

export const COVER_UNAVAILABLE = 'לא הצלחנו להביא את התמונה';

export function CoverCard({
  cover,
  ownPhoto,
  onSaveWithoutPhoto,
}: {
  cover: CoverUpload;
  /** The person chose a photo of their own for the recipe: the box can't be ticked on top of it. */
  ownPhoto: boolean;
  /** "שמירה בלי תמונה": the picture is dropped and the save goes on (the editor submits its form). */
  onSaveWithoutPhoto: (form: HTMLFormElement | null) => void;
}) {
  const snap = useSyncExternalStore(cover.subscribe, cover.getSnapshot);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const removed = snap.status === 'removed';
  // "הסרה" removes the button the focus was on: it goes to the line that says what happened.
  useEffect(() => {
    if (removed) noteRef.current?.focus();
  }, [removed]);

  if (snap.status === 'idle') return null;
  if (snap.status === 'unavailable') {
    return (
      <p role="status" data-testid="import-cover-note" className="text-sm text-ink-muted">
        {COVER_UNAVAILABLE}
      </p>
    );
  }
  if (removed) {
    return (
      <p ref={noteRef} tabIndex={-1} role="status" data-testid="import-cover-note" className="text-sm text-ink-muted outline-none">
        התמונה הראשית מהייבוא הוסרה. אפשר להוסיף תמונה משלכם בחלק "תמונות".
      </p>
    );
  }

  // The box as the person set it, in every state (also while the picture still loads).
  const included = snap.included;
  const stateText = !included
    ? ownPhoto
      ? 'בחרתם תמונה משלכם, אז התמונה הזו לא תתווסף.'
      : 'בלי תמונה ראשית מהייבוא.'
    : snap.status === 'loading'
      ? 'מכינים את התמונה…'
      : snap.status === 'ready'
        ? snap.source === 'frame'
          ? 'התמונה היא תמונת מסך מהסרטון שלכם, והיא נשארת במכשיר עד שתשמרו את המתכון.'
          : 'התמונה מוכנה, והיא תועלה ותישמר כתמונה הראשית כשתשמרו את המתכון.'
        : snap.status === 'uploading'
          ? 'מעלים את התמונה…'
          : snap.status === 'failed'
            ? 'העלאת התמונה נכשלה.'
            : 'התמונה מוכנה ותישמר כתמונה הראשית.';

  return (
    <section aria-labelledby="import-cover-h" data-testid="import-cover" data-status={snap.status} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h3 id="import-cover-h" className="text-xl font-bold">
        תמונה ראשית
      </h3>
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <div className="w-full min-w-0 sm:w-64 sm:shrink-0">
          {snap.previewUrl ? (
            <img
              src={snap.previewUrl}
              alt="תצוגה מקדימה של התמונה הראשית מהייבוא"
              data-testid="import-cover-preview"
              data-aspect="3:2"
              className={`aspect-[3/2] w-full rounded-lg border border-line bg-sunken object-contain ${included ? '' : 'opacity-50'}`}
            />
          ) : (
            <div data-aspect="3:2" className="flex aspect-[3/2] w-full items-center justify-center rounded-lg border border-line bg-sunken text-sm text-ink-muted" aria-hidden="true">
              …
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <label className="flex min-h-11 min-w-0 items-center gap-3">
            <input
              type="checkbox"
              data-testid="import-cover-include"
              checked={included}
              disabled={!snap.included && ownPhoto}
              onChange={(e) => cover.setIncluded(e.target.checked)}
              className="size-5 shrink-0 accent-accent"
            />
            <span className="min-w-0">להוסיף כתמונה ראשית</span>
          </label>
          <p role="status" data-testid="import-cover-state" className={`min-w-0 text-base ${snap.status === 'failed' ? 'text-danger' : 'text-ink-muted'}`}>
            {stateText}
          </p>
          {snap.status === 'uploading' && <progress value={snap.progress} max={1} aria-label="התקדמות העלאת התמונה הראשית" className="h-2 w-full max-w-48 accent-accent" />}
          <div className="flex min-w-0 flex-wrap gap-2">
            {snap.status === 'failed' && (
              <>
                <Button data-testid="import-cover-retry" onClick={() => cover.retry()}>
                  ניסיון חוזר
                </Button>
                <Button data-testid="import-cover-save-without" variant="primary" onClick={(e) => onSaveWithoutPhoto(e.currentTarget.form)}>
                  שמירה בלי תמונה
                </Button>
              </>
            )}
            <Button data-testid="import-cover-remove" aria-label="הסרה: התמונה הראשית מהייבוא" onClick={() => cover.remove()}>
              הסרה
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
