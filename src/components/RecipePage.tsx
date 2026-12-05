import { ArrowRight, CookingPot } from 'lucide-react';
import { COURSES, KASHRUT, UNITS, findOption } from '../demo/fixtures';
import { formatQty } from '../demo/format';
import type { Ingredient, Recipe } from '../demo/types';
import { Chip } from './Chip';
import { RecipeMeta } from './RecipeMeta';

function IngredientRow({ item }: { item: Ingredient }) {
  const unit = findOption(UNITS, item.unitId);
  const qty = formatQty(item.qty);
  return (
    <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 border-b border-line py-2 last:border-b-0">
      {(qty || unit) && (
        <span className="shrink-0 font-semibold text-accent-strong">
          {/* dir=rtl, not an outer <bdi>: a bdi takes its direction from its first strong character (see src/layout/blocks.tsx). */}
          <span dir="rtl">
            {qty && <bdi data-qty>{qty}</bdi>}
            {qty && unit && ' '}
            {unit && <bdi>{unit.label}</bdi>}
          </span>
        </span>
      )}
      <span className="min-w-0">
        <bdi>{item.name}</bdi>
      </span>
      {item.note && <span className="min-w-0 text-sm text-ink-muted">({item.note})</span>}
    </li>
  );
}

export function RecipePage({ recipe }: { recipe: Recipe }) {
  const kashrut = findOption(KASHRUT, recipe.kashrutId);
  const courses = recipe.courseIds.map((id) => findOption(COURSES, id)).filter((o) => o !== undefined);
  return (
    <article className="@container flex min-w-0 flex-col gap-8">
      <a href="#/demo" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר לדוגמה
      </a>

      <header className="flex min-w-0 flex-col gap-4">
        <h1 className="font-display text-4xl font-black @3xl:text-5xl">{recipe.title}</h1>
        <ul className="flex flex-wrap gap-2" aria-label="תגיות">
          {kashrut && <Chip tone="olive">{kashrut.label}</Chip>}
          {courses.map((c) => (
            <Chip key={c.id}>{c.label}</Chip>
          ))}
        </ul>
        <RecipeMeta recipe={recipe} />
        {recipe.fromPerson && (
          <p className="text-lg text-ink-muted">
            המתכון של <span className="font-semibold text-ink">{recipe.fromPerson}</span>
          </p>
        )}
      </header>

      {recipe.cover ? (
        <figure className="relative min-w-0">
          <img
            src={recipe.cover.src}
            alt={recipe.cover.alt}
            width={recipe.cover.width}
            height={recipe.cover.height}
            data-aspect="3:2"
            className="aspect-[3/2] w-full rounded-2xl object-cover"
          />
          <img
            src="/demo/sprig.svg"
            alt=""
            width={96}
            height={96}
            data-decor
            className="pointer-events-none absolute end-3 top-3 size-16 @3xl:size-24"
          />
        </figure>
      ) : (
        <div className="grid aspect-[3/1] place-items-center rounded-2xl bg-sunken text-ink-muted" aria-hidden="true">
          <CookingPot className="size-16" strokeWidth={1.25} />
        </div>
      )}

      {recipe.story && (
        <section aria-labelledby="story-h" className="min-w-0">
          <h2 id="story-h" className="mb-3 text-2xl font-bold">
            הסיפור
          </h2>
          <p className="story max-w-[65ch] text-lg">{recipe.story}</p>
        </section>
      )}

      <div className="grid min-w-0 gap-8 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <section aria-labelledby="ing-h" className="min-w-0 rounded-2xl bg-sunken p-5">
          <h2 id="ing-h" className="mb-3 text-2xl font-bold">
            רכיבים
          </h2>
          {recipe.ingredientGroups.map((g) => (
            <div key={g.id} className="min-w-0 not-first:mt-5">
              {g.title && <h3 className="mb-1 text-lg font-bold text-olive">{g.title}</h3>}
              <ul className="min-w-0">
                {g.items.map((item) => (
                  <IngredientRow key={item.id} item={item} />
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section aria-labelledby="steps-h" className="min-w-0">
          <h2 id="steps-h" className="mb-3 text-2xl font-bold">
            אופן ההכנה
          </h2>
          <ol className="flex min-w-0 flex-col gap-5">
            {recipe.steps.map((s, i) => (
              <li key={s.id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-4">
                <span aria-hidden="true" className="min-w-[2ch] text-center font-display text-5xl leading-none font-black text-accent">
                  {i + 1}
                </span>
                <p className="min-w-0 pt-1 text-lg">
                  <span className="sr-only">שלב {i + 1}: </span>
                  {s.text}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </article>
  );
}
