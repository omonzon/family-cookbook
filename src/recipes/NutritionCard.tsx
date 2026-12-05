import { Flame, RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import {
  NUTRITION_DISCLAIMER,
  estimateLocalNutritionWithCoverage,
  nutritionPerServing,
  scaleNutrition,
} from '../calc/nutrition';
import { Dialog } from '../components/Dialog';
import { OverflowMenu } from '../components/OverflowMenu';
import { Button } from '../components/ui';
import type { Recipe, RecipeNutrition } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import type { RecomputeUi } from './recompute';
import { TrafficLights } from './TrafficLights';

function NutritionMetrics({
  title,
  nutrition,
  testId,
}: {
  title: string;
  nutrition: RecipeNutrition;
  testId: string;
}) {
  const items: { label: string; value: string }[] = [
    { label: 'קלוריות', value: `${nutrition.calories} קק"ל` },
    { label: 'חלבון', value: `${nutrition.proteinG} ג׳` },
    { label: 'פחמימות', value: `${nutrition.carbsG} ג׳` },
    { label: 'שומן', value: `${nutrition.fatG} ג׳` },
  ];
  if (nutrition.fiberG != null && nutrition.fiberG > 0) {
    items.push({ label: 'סיבים', value: `${nutrition.fiberG} ג׳` });
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-sunken px-3 py-2.5" data-testid={testId}>
      <p className="text-sm font-bold text-ink">{title}</p>
      <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm">
        {items.map((item) => (
          <div key={item.label} className="flex items-center gap-1">
            <dt className="text-ink-muted">{item.label}:</dt>
            <dd className="font-semibold text-ink">
              <bdi>{item.value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function NutritionCard({
  recipe,
  options,
  currentServings,
  recompute,
}: {
  recipe: Recipe;
  options: OptionLists;
  currentServings: number | null;
  /** "חשב מחדש": only for people who can save (editors and owners); absent for viewers, so they see no control at all. */
  recompute?: RecomputeUi;
}) {
  const offlineId = useId();
  const [asking, setAsking] = useState(false);
  // A local estimate (none stored, or one stored from the local table) may cover only some of the ingredients.
  const local =
    !recipe.nutrition || recipe.nutrition.source === 'local'
      ? estimateLocalNutritionWithCoverage(recipe.ingredientGroups, options.unit)
      : null;
  const baseNutrition = recipe.nutrition ?? local?.nutrition ?? null;
  if (!baseNutrition) return null;
  const partial = !baseNutrition.stale && local !== null && local.matched < local.total ? local : null;

  // Without the recipe's own number of servings there is no "per serving" (the whole dish is not one), and nothing to rescale.
  const hasServings = recipe.servings != null && recipe.servings > 0;
  const baseServings = hasServings && recipe.servings ? recipe.servings : 1;
  const activeServings = hasServings ? (currentServings && currentServings > 0 ? currentServings : baseServings) : 1;
  const factor = activeServings / baseServings;

  const scaledTotal = scaleNutrition(baseNutrition, factor);
  const perServing = hasServings ? nutritionPerServing(scaledTotal, activeServings) : null;

  const totalLabel = `לכל המאכל (${activeServings > 1 ? `${activeServings} מנות` : 'סה"כ'})`;

  // Shown loudly when the values are known to be off (stale, or a local estimate that missed ingredients);
  // otherwise tucked in a small menu. Values typed in by hand are replaced only after asking.
  const prominent = recompute !== undefined && (baseNutrition.stale === true || partial !== null);
  const menu = recompute !== undefined && !prominent;
  const start = () => {
    if (!recompute || !recompute.online || recompute.busy) return;
    if (baseNutrition.source === 'manual') setAsking(true);
    else recompute.onRecompute();
  };

  return (
    <section
      aria-label="ערכים תזונתיים"
      data-testid="recipe-nutrition-card"
      className="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-line bg-surface p-3.5 shadow-card"
    >
      <div className="relative flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
          <Flame aria-hidden="true" className="size-4 shrink-0 text-olive" />
          ערכים תזונתיים
        </h2>
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs text-ink-muted">
            {baseNutrition.source === 'ai' ? 'הערכת AI משוערת' : 'הערכה משוערת'}
          </span>
          {recompute && menu && (
            <div data-print-hide>
              <OverflowMenu
                label="פעולות לערכים התזונתיים"
                entries={[
                  {
                    key: 'recompute',
                    label: recompute.online ? 'חשב מחדש' : 'חשב מחדש (צריך חיבור לרשת)',
                    icon: <RefreshCw aria-hidden="true" className="size-5 shrink-0" />,
                    disabled: !recompute.online || recompute.busy,
                    onSelect: start,
                  },
                ]}
              />
            </div>
          )}
        </div>
      </div>
      {baseNutrition.stale && (
        <p
          data-testid="nutrition-stale"
          className="rounded-lg bg-sunken px-2.5 py-1.5 text-xs font-semibold text-ink"
        >
          דורש חישוב מחדש
          <span className="ms-1 font-normal text-ink-muted">· המרכיבים השתנו, והערכים הם מהחישוב הקודם</span>
        </p>
      )}
      {partial && (
        <p data-testid="nutrition-coverage" className="text-xs font-semibold text-ink">
          {`מבוסס על ${partial.matched} מתוך ${partial.total} מרכיבים`}
        </p>
      )}
      {recompute && prominent && (
        <div className="flex min-w-0 flex-col items-start gap-1.5" data-print-hide>
          <Button
            variant="primary"
            data-testid="nutrition-recompute"
            disabled={!recompute.online || recompute.busy}
            aria-describedby={!recompute.online ? offlineId : undefined}
            onClick={start}
          >
            <RefreshCw aria-hidden="true" className={`size-5 shrink-0 ${recompute.busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            {recompute.busy ? 'מחשבים…' : 'חשב מחדש'}
          </Button>
          {!recompute.online && (
            <p id={offlineId} data-testid="nutrition-recompute-offline" className="text-xs text-ink-muted">
              אין חיבור לרשת. חישוב מחדש צריך חיבור.
            </p>
          )}
        </div>
      )}
      {recompute?.busy && (
        <p role="status" data-testid="nutrition-recompute-busy" data-print-hide className="text-xs font-semibold text-ink">
          מחשבים…
        </p>
      )}
      {recompute?.error && (
        <p role="alert" data-testid="nutrition-recompute-error" data-print-hide className="rounded-lg bg-danger-soft px-2.5 py-1.5 text-xs font-semibold text-ink">
          {recompute.error}
        </p>
      )}
      {recompute?.done && !baseNutrition.stale && !recompute.busy && !recompute.error && (
        <p role="status" data-testid="nutrition-recomputed" data-print-hide className="text-xs font-semibold text-ink">
          הערכים חושבו מחדש
        </p>
      )}
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        {activeServings > 1 && perServing && (
          <NutritionMetrics title="למנה אחת" nutrition={perServing} testId="nutrition-per-serving" />
        )}
        <NutritionMetrics title={totalLabel} nutrition={scaledTotal} testId="nutrition-total" />
      </div>
      <TrafficLights nutrition={scaledTotal} servings={hasServings ? activeServings : null} />
      {!hasServings && (
        <p data-testid="nutrition-no-servings" className="text-xs text-ink-muted">
          לא צוין מספר מנות במתכון, לכן מוצג רק סך המאכל ואין ערך למנה.
        </p>
      )}
      <p data-testid="nutrition-disclaimer" className="text-xs text-ink-muted">
        {NUTRITION_DISCLAIMER}
      </p>
      {asking && (
        <Dialog title="החלפת ערכים שהוזנו ידנית" onClose={() => setAsking(false)}>
          <p className="text-base">הערכים הוזנו ידנית. להחליף אותם בחישוב חדש?</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button
              variant="primary"
              data-autofocus
              onClick={() => {
                setAsking(false);
                recompute?.onRecompute();
              }}
            >
              להחליף
            </Button>
            <Button onClick={() => setAsking(false)}>ביטול</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
