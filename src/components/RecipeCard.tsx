import { CookingPot } from 'lucide-react';
import { COURSES, KASHRUT, findOption } from '../demo/fixtures';
import type { Recipe } from '../demo/types';
import { Chip } from './Chip';
import { RecipeMeta } from './RecipeMeta';

export function RecipeCard({ recipe }: { recipe: Recipe }) {
  const kashrut = findOption(KASHRUT, recipe.kashrutId);
  const courses = recipe.courseIds.map((id) => findOption(COURSES, id)).filter((o) => o !== undefined);
  return (
    <article className="flex w-full min-w-0 flex-col overflow-clip rounded-2xl border border-line bg-surface shadow-card">
      {recipe.cover ? (
        <img
          src={recipe.cover.src}
          alt={recipe.cover.alt}
          width={recipe.cover.width}
          height={recipe.cover.height}
          data-aspect="4:3"
          className="aspect-[4/3] w-full object-cover"
        />
      ) : (
        <div className="grid aspect-[4/3] w-full place-items-center bg-sunken text-ink-muted" aria-hidden="true">
          <CookingPot className="size-16" strokeWidth={1.25} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <h3 className="line-clamp-3 font-display text-2xl font-bold" data-clamp title={recipe.title}>
          <a href={`#/demo/recipe/${recipe.id}`} className="text-ink no-underline hover:text-accent-strong hover:underline">
            {recipe.title}
          </a>
        </h3>
        <ul className="flex flex-wrap gap-2" aria-label="תגיות">
          {kashrut && <Chip tone="olive">{kashrut.label}</Chip>}
          {courses.map((c) => (
            <Chip key={c.id}>{c.label}</Chip>
          ))}
        </ul>
        <RecipeMeta recipe={recipe} compact />
        {recipe.fromPerson && <p className="mt-auto text-sm text-ink-muted">מאת {recipe.fromPerson}</p>}
      </div>
    </article>
  );
}
