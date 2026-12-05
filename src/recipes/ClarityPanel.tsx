import { ChevronDown, PencilLine } from 'lucide-react';
import { useId, useState } from 'react';
import { CLARITY_LABELS, type RecipeClarity } from '../model/profile';

// For editors only: how complete and clear the WRITTEN recipe is (amounts, times, temperatures, order) and
// what could be written better. It is about the writing, never about how the dish tastes. Collapsed by
// default; the notes are the AI's text and are shown as plain text.

export function ClarityPanel({ clarity }: { clarity: RecipeClarity | null | undefined }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  if (!clarity) return null;
  return (
    <section aria-label="בהירות המתכון" data-testid="clarity-panel" data-print-hide className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-line bg-surface">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
        data-testid="clarity-toggle"
        className="flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-start text-sm font-semibold text-ink"
      >
        <span className="flex min-w-0 items-center gap-2">
          <PencilLine aria-hidden="true" className="size-4 shrink-0 text-olive" />
          <span className="min-w-0">
            ציון בהירות המתכון <bdi data-testid="clarity-score">{clarity.score}/5</bdi>
            <span className="ms-1 font-normal text-ink-muted">· {CLARITY_LABELS[clarity.score]}</span>
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={`size-5 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={bodyId} hidden={!open} className="flex min-w-0 flex-col gap-1.5 px-3 pb-3 text-sm">
        <p className="text-ink-muted">הציון בודק כמה המתכון מלא וברור כתוב, ולא כמה הוא טעים.</p>
        {clarity.fixes.length > 0 ? (
          <>
            <h3 className="font-bold text-ink">מה אפשר לשפר בכתיבה</h3>
            <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5" data-testid="clarity-fixes">
              {clarity.fixes.map((fix, i) => (
                <li key={`${i}-${fix}`} className="min-w-0 break-words text-ink">
                  <bdi>{fix}</bdi>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="font-semibold text-ink" data-testid="clarity-no-fixes">
            לא מצאנו מה לשפר בכתיבה.
          </p>
        )}
      </div>
    </section>
  );
}
