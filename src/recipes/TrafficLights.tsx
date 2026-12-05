import { LIGHT_KEYS, NUTRITION_EXTRA_KEYS, trafficLights, type Light, type LightKey } from '../calc/nutrition';
import { LIGHT_KEY_LABELS, LIGHT_LABELS } from '../model/profile';
import type { RecipeNutrition } from '../model/recipe';

// Health traffic lights inside the nutrition card: grams per serving of fat, saturated fat, sugars and
// salt, each with a coloured dot AND a word (נמוך / בינוני / גבוה), so colour is never the only signal.
// The colour follows the UK front-of-pack thresholds per 100 g of the cooked dish, so it needs the cooked
// weight; a nutrient with no known value, or the whole block when none is known, is left out.

const DOT: Record<Light, string> = { green: 'bg-olive', amber: 'bg-accent', red: 'bg-danger' };

const fmt = (n: number): string => String(n);

export function TrafficLights({ nutrition, servings }: { nutrition: RecipeNutrition; servings: number | null }) {
  // Fat is in every estimate; the block is for the ones that carry the extras (sugar, saturated fat, sodium, weight).
  if (!NUTRITION_EXTRA_KEYS.some((k) => nutrition[k] !== null && nutrition[k] !== undefined)) return null;
  const t = trafficLights(nutrition, servings);
  const rows = LIGHT_KEYS.filter((k) => t.perServing[k] !== null || t.per100g[k] !== null);
  if (rows.length === 0) return null;
  const anyLight = rows.some((k) => t.lights[k] !== null);
  const amountOf = (k: LightKey): string | null => {
    const perServing = t.perServing[k];
    if (perServing !== null) return `${fmt(perServing)} ג׳ למנה`;
    const per100 = t.per100g[k];
    return per100 !== null ? `${fmt(per100)} ג׳ ל-100 ג׳` : null;
  };
  return (
    <div data-testid="nutrition-lights" className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-sunken px-3 py-2.5">
      <h3 className="text-sm font-bold text-ink">אורות תזונה</h3>
      <ul className="flex min-w-0 flex-col gap-1 text-sm">
        {rows.map((k) => {
          const light = t.lights[k];
          const amount = amountOf(k);
          return (
            <li key={k} data-testid={`light-${k}`} data-light={light ?? 'unknown'} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              {light ? <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ${DOT[light]}`} /> : <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-line" />}
              <span className="font-semibold text-ink">{LIGHT_KEY_LABELS[k]}</span>
              {amount && (
                <bdi className="text-ink">{amount}</bdi>
              )}
              {light && <span className="font-semibold text-ink">· {LIGHT_LABELS[light]}</span>}
            </li>
          );
        })}
      </ul>
      {anyLight && <p data-testid="lights-basis" className="text-xs text-ink-muted">הצבע נקבע לפי כל 100 גרם מהמנה המבושלת (תקן ה-FSA הבריטי).</p>}
    </div>
  );
}
