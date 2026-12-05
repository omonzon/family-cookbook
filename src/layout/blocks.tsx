import { Clock, Timer } from 'lucide-react';
import { useState } from 'react';
import { densityForName, isCountUnitKey, isVolumeKey, niceQty, scaleMinutes, volumeToGrams } from '../calc';
import { Button } from '../components/ui';
import { formatMinutes } from '../demo/format';
import { CloudImage } from '../images/CloudImage';
import { photoConfig } from '../images/config';
import type { LayoutDecor, PlacedImage } from '../model/layout';
import type { Ingredient, Recipe } from '../model/recipe';
import { labelOf, type OptionLists } from '../options/hooks';
import { PlacedPhoto } from './PlacedPhoto';

// The content of each block type. The frame (heading, style, divider) is in RecipeLayoutView.

function IngredientRow({ item, options, factor, grams }: { item: Ingredient; options: OptionLists; factor: number; grams: boolean }) {
  // Units are recognised by systemKey, never by label (the family can rename them).
  const unitKey = options.unit.find((u) => u.id === item.unitId)?.systemKey ?? '';
  // "6 ביצים", not "6 יחידה ביצים": the plain count unit stays out of the text.
  const unit = isCountUnitKey(unitKey) ? null : labelOf(options.unit, item.unitId);
  const scaled = item.qty === null ? null : item.qty * factor;
  const qty = niceQty(scaled);
  const density = grams && scaled !== null && isVolumeKey(unitKey) ? densityForName(item.name) : null;
  const inGrams = density && isVolumeKey(unitKey) && scaled !== null ? Math.round(volumeToGrams(scaled, unitKey, density.gPerCup)) : null;
  return (
    <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 border-b border-line py-2 last:border-b-0">
      {(qty || unit) && (
        <span className="shrink-0 font-semibold text-accent-strong">
          {/* dir=rtl, not an outer <bdi>: a bdi takes its direction from its first strong character,
              skips nested isolates, finds none and falls back to ltr ("ק״ג 1"). */}
          <span dir="rtl">
            {qty && <bdi data-qty>{qty}</bdi>}
            {qty && unit && ' '}
            {unit && <bdi>{unit}</bdi>}
          </span>
        </span>
      )}
      <span className="min-w-0 break-words">
        <bdi>{item.name}</bdi>
      </span>
      {item.optional && (
        <span
          className="inline-flex items-center rounded-full border border-dashed border-accent bg-sunken px-2 py-0.5 text-xs font-semibold text-accent-strong"
          data-testid="optional-badge"
        >
          אופציונלי
        </span>
      )}
      {inGrams !== null && (
        <span className="text-sm text-olive" data-testid="grams-hint">
          (<bdi>≈{inGrams} גרם</bdi>)
        </span>
      )}
      {item.note && (
        <span className="min-w-0 text-sm break-words text-ink-muted">
          (<bdi>{item.note}</bdi>)
        </span>
      )}
    </li>
  );
}

export function IngredientsContent({
  recipe,
  options,
  subheadingClass,
  interactive,
  servings: controlledServings,
  onServingsChange,
}: {
  recipe: Recipe;
  options: OptionLists;
  subheadingClass: string;
  interactive: boolean;
  servings?: number;
  onServingsChange?: (next: number) => void;
}) {
  const baseServings = recipe.servings ?? 4;
  const [localServings, setLocalServings] = useState(baseServings);
  const servings = controlledServings ?? localServings;
  const setServings = (updater: number | ((prev: number) => number)) => {
    const next = typeof updater === 'function' ? updater(servings) : updater;
    const clamped = Math.max(1, Math.min(200, Math.round(next) || 1));
    setLocalServings(clamped);
    onServingsChange?.(clamped);
  };
  const [grams, setGrams] = useState(false);
  const factor = baseServings > 0 ? servings / baseServings : 1;
  const scaledPrepMin = scaleMinutes(recipe.prepMin, factor, 'prep');
  const scaledCookMin = scaleMinutes(recipe.cookMin, factor, 'cook');

  return (
    <>
      {interactive && recipe.ingredientGroups.length > 0 && (
        <div className="mb-4 flex min-w-0 flex-col gap-3 border-b border-line pb-4" data-testid="servings-panel" data-print-hide>
          {recipe.servings !== null && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-semibold" id={`servings-l-${recipe.id}`}>
                מנות:
              </span>
              <Button aria-label="פחות מנות" onClick={() => setServings((s) => Math.max(1, s - 1))} disabled={servings <= 1}>
                −
              </Button>
              <output aria-labelledby={`servings-l-${recipe.id}`} aria-live="polite" className="min-w-[3ch] text-center text-xl font-bold">
                {servings}
              </output>
              <Button aria-label="יותר מנות" onClick={() => setServings((s) => Math.min(200, s + 1))}>
                +
              </Button>
              {servings !== recipe.servings && (
                <Button onClick={() => setServings(recipe.servings ?? 1)} className="text-sm">
                  חזרה ל־{recipe.servings}
                </Button>
              )}
            </div>
          )}
          {recipe.servings !== null && servings !== recipe.servings && (scaledPrepMin !== null || scaledCookMin !== null) && (
            <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-ink-muted" data-testid="scaled-times-hint">
              <Clock aria-hidden="true" className="size-4 shrink-0 text-olive" />
              <span>
                זמן מותאם ל־{servings} מנות:
                {scaledPrepMin !== null && ` הכנה ${formatMinutes(scaledPrepMin)}`}
                {scaledPrepMin !== null && scaledCookMin !== null && ' ·'}
                {scaledCookMin !== null && ` בישול ${formatMinutes(scaledCookMin)}`}
              </span>
            </p>
          )}
          <label className="flex min-h-11 min-w-0 items-center gap-2">
            <input type="checkbox" checked={grams} onChange={(e) => setGrams(e.target.checked)} className="size-5 shrink-0 accent-accent" />
            <span className="min-w-0">להציג גם בגרמים (כוסות וכפות)</span>
          </label>
          <a href="#/calculators" className="w-fit text-sm font-semibold text-accent-strong underline">
            מחשבונים נוספים
          </a>
        </div>
      )}
      {recipe.ingredientGroups.map((g) => (
        <div key={g.id} className="min-w-0 not-first:mt-5">
          {g.title && (
            <h3 className={`mb-1 text-lg font-bold break-words ${subheadingClass}`}>
              <bdi>{g.title}</bdi>
            </h3>
          )}
          <ul className="min-w-0">
            {g.items.map((item) => (
              <IngredientRow key={item.id} item={item} options={options} factor={factor} grams={grams} />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

export function StepsContent({ recipe, images, decorFor }: { recipe: Recipe; images: PlacedImage[]; decorFor: (imageId: string) => LayoutDecor[] }) {
  return (
    <ol className="flex min-w-0 flex-col gap-5">
      {recipe.steps.map((s, i) => {
        const inStep = images.filter((img) => img.placement === 'in-step' && img.stepId === s.id);
        return (
          <li key={s.id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-4">
            <span aria-hidden="true" className="min-w-[2ch] text-center font-display text-5xl leading-none font-black text-accent">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-2 pt-1">
              <p className="min-w-0 text-lg break-words whitespace-pre-line">
                <span className="sr-only">שלב {i + 1}: </span>
                {s.text}
              </p>
              {inStep.map((img) => (
                <PlacedPhoto
                  key={img.imageId}
                  publicId={img.imageId}
                  alt={`שלב ${i + 1}`}
                  aspect={img.aspect}
                  focal={img.focal}
                  decor={decorFor(img.imageId)}
                  sizes="(min-width: 48rem) 28rem, 90vw"
                  className="max-w-md rounded-xl"
                />
              ))}
              {s.timerSec && (
                <p className="flex items-center gap-1 text-sm text-ink-muted">
                  <Timer aria-hidden="true" className="size-4 shrink-0" />
                  טיימר: <bdi>{formatMinutes(Math.max(1, Math.round(s.timerSec / 60)))}</bdi>
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ScansContent({ ids }: { ids: string[] }) {
  if (!photoConfig) return null;
  return (
    <ul className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-4">
      {ids.map((id, i) => (
        <li key={id} className="min-w-0">
          <CloudImage publicId={id} alt={`צילום המתכון המקורי ${i + 1}`} aspect={[3, 4]} sizes="(min-width: 48rem) 16rem, 50vw" className="rounded-xl" />
        </li>
      ))}
    </ul>
  );
}

export function PhotoGrid({ images, alt, decorFor }: { images: PlacedImage[]; alt: (i: number) => string; decorFor: (imageId: string) => LayoutDecor[] }) {
  return (
    <ul className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4">
      {images.map((img, i) => (
        <li key={img.imageId} className="min-w-0">
          <PlacedPhoto publicId={img.imageId} alt={alt(i)} aspect={img.aspect} focal={img.focal} decor={decorFor(img.imageId)} sizes="(min-width: 48rem) 20rem, 90vw" className="rounded-xl" />
        </li>
      ))}
    </ul>
  );
}
