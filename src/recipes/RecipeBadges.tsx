import { Baby, Clock, Flame, Gauge, Hourglass, RefreshCw, ShieldAlert, Snowflake, Sparkles, Wrench, type LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { formatMinutes } from '../demo/format';
import { Button } from '../components/ui';
import type { RecipeContent } from '../model/recipe';
import { PROFILE_ORIGIN_TEXT, PROFILE_STALE_TEXT, profileBadges, profileIsStale, profileOrigin } from './ratingsView';
import type { RecomputeUi } from './recompute';

// The ratings row of the recipe page (src/model/profile.ts): difficulty, total time and waiting, kids,
// spice, freezer, allergens and special tools, with a note on who worked them out and, for editors, a
// "חשב דירוג" button (no ratings yet) or "עדכן דירוג" (they may be out of date). Everything unknown is left
// out; a viewer of a recipe without ratings sees nothing.

type Viewed = Pick<RecipeContent, 'prepMin' | 'cookMin' | 'profile' | 'ingredientGroups' | 'steps' | 'servings'>;

function Chip({ Icon, children, testId }: { Icon: LucideIcon; children: ReactNode; testId: string }) {
  return (
    <li data-testid={testId} className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-sm text-ink">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-olive" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** The "חשב דירוג" / "עדכן דירוג" control with its busy, offline and error states (the same patterns as the nutrition card). */
function RecomputeControl({ recompute, label, testId }: { recompute: RecomputeUi; label: string; testId: string }) {
  const offlineId = useId();
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5" data-print-hide>
      <Button
        data-testid={testId}
        disabled={!recompute.online || recompute.busy}
        aria-describedby={!recompute.online ? offlineId : undefined}
        onClick={() => {
          if (recompute.online && !recompute.busy) recompute.onRecompute();
        }}
      >
        <RefreshCw aria-hidden="true" className={`size-5 shrink-0 ${recompute.busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
        {recompute.busy ? 'מחשבים…' : label}
      </Button>
      {!recompute.online && (
        <p id={offlineId} data-testid="ratings-recompute-offline" className="text-xs text-ink-muted">
          אין חיבור לרשת. חישוב מדדים צריך חיבור.
        </p>
      )}
      {recompute.busy && (
        <p role="status" data-testid="ratings-recompute-busy" className="text-xs font-semibold text-ink">
          מחשבים…
        </p>
      )}
      {recompute.error && (
        <p role="alert" data-testid="ratings-recompute-error" className="rounded-lg bg-danger-soft px-2.5 py-1.5 text-xs font-semibold text-ink">
          {recompute.error}
        </p>
      )}
      {recompute.done && !recompute.busy && !recompute.error && (
        <p role="status" data-testid="ratings-recomputed" className="text-xs font-semibold text-ink">
          המדדים חושבו מחדש
        </p>
      )}
    </div>
  );
}

export function RecipeBadges({
  recipe,
  factor = 1,
  recompute,
}: {
  recipe: Viewed;
  /** Servings now / servings in the recipe: the total time scales like the times beside it. */
  factor?: number;
  /** For people who can save; absent for viewers, who see no control at all. */
  recompute?: RecomputeUi;
}) {
  const profile = recipe.profile;
  // No profile: a viewer sees nothing; an editor gets "חשב דירוג" (a recipe saved before ratings existed).
  if (!profile && !recompute) return null;
  const badges = profileBadges(recipe, factor);
  const stale = profileIsStale(recipe);
  const origin = profile ? profileOrigin(profile) : null;
  if (!badges && !recompute) return null;
  const missing = !badges;
  return (
    <section aria-label="מדדי המתכון" data-testid="recipe-badges" className="flex min-w-0 flex-col gap-2">
      {!profile && (
        <p data-testid="ratings-missing" className="text-sm text-ink-muted" data-print-hide>
          אין עדיין מדדים למתכון הזה (קושי, אלרגנים, ציוד).
        </p>
      )}
      {badges && (
        <>
          <ul className="flex min-w-0 flex-wrap gap-2" aria-label="מדדים">
            {badges.difficulty && (
              <li
                data-testid="badge-difficulty"
                title={badges.difficulty.hint}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-sm text-ink"
              >
                <Gauge aria-hidden="true" className="size-4 shrink-0 text-olive" />
                <span className="min-w-0">
                  רמת קושי: <strong>{badges.difficulty.label}</strong>
                  <span className="ms-1 text-xs text-ink-muted">· {badges.difficulty.hint}</span>
                </span>
              </li>
            )}
            {badges.totalMin !== null && badges.totalMin > 0 && (
              <Chip Icon={Clock} testId="badge-total">
                סה״כ <bdi className="font-semibold">{formatMinutes(badges.totalMin)}</bdi>
              </Chip>
            )}
            {badges.waitMin !== null && (
              <Chip Icon={Hourglass} testId="badge-wait">
                המתנה <bdi className="font-semibold">{formatMinutes(badges.waitMin)}</bdi>
              </Chip>
            )}
            {badges.kidsCanHelp && (
              <Chip Icon={Baby} testId="badge-kids">
                ילדים יכולים לעזור
              </Chip>
            )}
            {badges.spice && (
              <Chip Icon={Flame} testId="badge-spice">
                חריפות: <strong>{badges.spice.label}</strong>
              </Chip>
            )}
            {badges.freezable && (
              <Chip Icon={Snowflake} testId="badge-freezable">
                מתאים להקפאה
              </Chip>
            )}
          </ul>
          {badges.allergens.length > 0 && (
            <p data-testid="badge-allergens" className="flex min-w-0 items-start gap-1.5 text-sm text-ink">
              <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent-strong" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">מכיל:</span> {badges.allergens.join(', ')}
                <span className="block text-xs text-ink-muted">ה-AI עלול לטעות, בדקו אלרגנים בעצמכם.</span>
              </span>
            </p>
          )}
          {badges.equipment.length > 0 && (
            <p data-testid="badge-equipment" className="flex min-w-0 items-start gap-1.5 text-sm text-ink">
              <Wrench aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-olive" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">ציוד מיוחד:</span> {badges.equipment.join(', ')}
              </span>
            </p>
          )}
        </>
      )}
      {origin && (
        <p data-testid="badge-origin" className="flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
          <Sparkles aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0">{PROFILE_ORIGIN_TEXT[origin]}</span>
        </p>
      )}
      {stale && (
        <p data-testid="ratings-stale" className="w-fit rounded-lg bg-sunken px-2.5 py-1.5 text-xs font-semibold text-ink" data-print-hide>
          {PROFILE_STALE_TEXT}
        </p>
      )}
      {/* Offered when the ratings may be out of date (or empty), and while a try's state is still being shown. */}
      {recompute && (stale || missing || recompute.busy || recompute.error !== null || recompute.done) && (
        <RecomputeControl recompute={recompute} label={missing ? 'חשב דירוג' : 'עדכן דירוג'} testId="ratings-recompute" />
      )}
    </section>
  );
}
