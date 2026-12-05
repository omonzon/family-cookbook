import { Clock, Flame, Users } from 'lucide-react';
import { scaleMinutes } from '../calc';
import { formatMinutes } from '../demo/format';

interface Times {
  prepMin: number | null;
  cookMin: number | null;
  servings: number | null;
}

export function RecipeMeta({
  recipe,
  compact = false,
  scaledServings,
}: {
  recipe: Times;
  compact?: boolean;
  scaledServings?: number | null;
}) {
  const activeServings = scaledServings !== undefined && scaledServings !== null ? scaledServings : recipe.servings;
  const factor = recipe.servings && activeServings ? activeServings / recipe.servings : 1;
  const prepScaled = scaleMinutes(recipe.prepMin, factor, 'prep');
  const cookScaled = scaleMinutes(recipe.cookMin, factor, 'cook');

  const prepValue =
    prepScaled !== null && recipe.prepMin !== null
      ? prepScaled !== recipe.prepMin
        ? `${formatMinutes(prepScaled)} (במקור ${formatMinutes(recipe.prepMin)})`
        : formatMinutes(prepScaled)
      : null;

  const cookValue =
    cookScaled !== null && recipe.cookMin !== null
      ? cookScaled !== recipe.cookMin
        ? `${formatMinutes(cookScaled)} (במקור ${formatMinutes(recipe.cookMin)})`
        : formatMinutes(cookScaled)
      : null;

  const servValue =
    activeServings !== null
      ? recipe.servings !== null && activeServings !== recipe.servings
        ? `${activeServings} (במקור ${recipe.servings})`
        : String(activeServings)
      : null;

  const items = [
    prepValue !== null && { key: 'prep', Icon: Clock, label: 'הכנה', value: prepValue },
    cookValue !== null && { key: 'cook', Icon: Flame, label: 'בישול', value: cookValue },
    servValue !== null && { key: 'serv', Icon: Users, label: 'מנות', value: servValue },
  ].filter((x) => x !== false);
  if (items.length === 0) return null;
  return (
    <dl className={`flex flex-wrap gap-x-5 gap-y-2 text-ink-muted ${compact ? 'text-sm' : 'text-base'}`} data-testid="recipe-meta">
      {items.map(({ key, Icon, label, value }) => (
        <div key={key} className="flex min-w-0 items-center gap-1.5">
          <Icon aria-hidden="true" className="size-[1.1em] shrink-0 text-olive" />
          <dt>{label}:</dt>
          <dd className="font-semibold text-ink">
            <bdi>{value}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}
