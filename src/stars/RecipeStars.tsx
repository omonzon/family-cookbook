import { Star } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Notice } from '../components/ui';
import { clearMyStars, setMyStars } from './api';
import { useStarRatings } from './useStarRatings';
import { MAX_STARS, STAR_VALUES, averageText, countLabel, starLabel, summarizeStars, type StarRating } from './model';

// "כמה טעים?" on a recipe page: the family's average and count, and my own 1-5 stars as a radio
// group. Tapping my chosen star again removes my rating. One listener per open recipe; writes land
// in the persistent cache first, so it works offline. Names are never shown, only the summary.

export function RecipeStars({ uid, familyId, recipeId }: { uid: string; familyId: string; recipeId: string }) {
  const live = useStarRatings(familyId, recipeId);
  const [error, setError] = useState<string | null>(null);
  const labelId = useId();
  const headingId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const ratings = live.status === 'ready' ? live.data.filter((r): r is StarRating => r !== null) : [];
  const s = summarizeStars(ratings, uid);
  const mine = s.mine;

  function choose(n: number) {
    setError(null);
    // Not awaited for the UI: the listener shows the local write at once (offline too).
    const p = n === mine ? clearMyStars(uid, familyId, recipeId) : setMyStars(uid, familyId, recipeId, n);
    p.catch((e: unknown) => setError(dataErrorMessage(e)));
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, n: number) {
    // Right-to-left: the stars run from the right, so ArrowLeft is "more" and ArrowRight "less".
    const next = { ArrowLeft: n + 1, ArrowDown: n + 1, ArrowRight: n - 1, ArrowUp: n - 1, Home: 1, End: MAX_STARS }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const to = Math.min(MAX_STARS, Math.max(1, next));
    refs.current[to - 1]?.focus();
    if (to !== mine) choose(to);
  }

  const focusable = mine ?? 1;
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2" data-testid="recipe-stars" data-print-hide>
      <h2 id={headingId} className="text-2xl font-bold">
        כמה טעים?
      </h2>
      <p data-testid="stars-summary" aria-live="polite">
        {live.status !== 'ready' ? (
          ' '
        ) : s.average === null ? (
          'עוד אין דירוגים. אפשר להיות הראשונים.'
        ) : (
          <>
            <span className="sr-only">ממוצע המשפחה: </span>
            <span aria-hidden="true" className="text-accent">
              ★{' '}
            </span>
            <bdi className="font-semibold">{averageText(s.average)}</bdi> ({countLabel(s.count)})
          </>
        )}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span id={labelId} className="font-semibold">
          הדירוג שלי
        </span>
        <div role="radiogroup" aria-labelledby={labelId} className="flex items-center" data-testid="my-stars">
          {STAR_VALUES.map((n) => {
            const filled = mine !== null && n <= mine;
            return (
              <button
                key={n}
                ref={(el) => {
                  refs.current[n - 1] = el;
                }}
                type="button"
                role="radio"
                aria-checked={mine === n}
                aria-label={starLabel(n)}
                tabIndex={n === focusable ? 0 : -1}
                onClick={() => choose(n)}
                onKeyDown={(e) => onKeyDown(e, n)}
                className="inline-flex size-11 items-center justify-center rounded-full text-accent hover:bg-sunken"
              >
                <Star aria-hidden="true" className={`size-7 ${filled ? '' : 'text-ink-muted'}`} fill={filled ? 'currentColor' : 'none'} strokeWidth={1.75} />
              </button>
            );
          })}
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
