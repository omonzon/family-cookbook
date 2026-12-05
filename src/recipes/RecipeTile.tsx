import { CookingPot } from 'lucide-react';
import { memo } from 'react';
import { RecipeMeta } from '../components/RecipeMeta';
import { useMinWidth } from '../components/useMinWidth';
import { LIST_WIDTHS } from '../images/cloudinary';
import { CloudImage } from '../images/CloudImage';
import { photoConfig } from '../images/config';
import { Highlight } from '../search/Highlight';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { AxisChips } from './AxisChips';

/** The default `terms`: one array, so a tile without a search keeps the same props (it is memoised, UX D4). */
const NO_TERMS: string[] = [];

/**
 * A saved recipe in the book. From `sm` up it is a card (photo or pot placeholder on top). Below
 * `sm` (phones) it is a compact row: a recipe with a photo has a 96 px thumbnail at the start
 * side with the text beside it, one without has no placeholder block at all, so more than three
 * fit a screen (UX B2). The whole tile is the link: the title link stretches over it with an
 * `::after` (still one link in the accessibility tree). A control added inside later must sit
 * above it (`relative z-10`).
 */
export const RecipeTile = memo(function RecipeTile({ recipe, options, terms = NO_TERMS }: { recipe: Recipe; options: OptionLists; terms?: string[] }) {
  const photo = Boolean(recipe.coverImageId && photoConfig);
  // Phones show a square thumbnail, so Cloudinary crops the square (g_auto) and the image says so (data-aspect).
  const card = useMinWidth('40rem');
  return (
    <article
      className="relative flex w-full min-w-0 flex-col overflow-clip rounded-2xl border border-line bg-surface shadow-card has-[a:focus-visible]:outline-[0.1875rem] has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus max-sm:flex-row"
      data-testid="recipe-card"
    >
      {photo ? (
        // Phones: a square thumbnail beside the text. The sizes hint lets the browser take the smallest
        // width of the list ladder.
        <div className="max-sm:shrink-0 max-sm:self-start max-sm:p-3 max-sm:pe-0">
          <CloudImage
            publicId={recipe.coverImageId}
            alt=""
            aspect={card ? [4, 3] : [1, 1]}
            widths={LIST_WIDTHS}
            sizes="(min-width: 64rem) 22rem, (min-width: 40rem) 45vw, 96px"
            className="max-sm:aspect-square max-sm:size-[96px] max-sm:rounded-xl"
          />
        </div>
      ) : (
        <div className="hidden aspect-[4/1] w-full place-items-center bg-sunken text-ink-muted sm:grid" aria-hidden="true">
          <CookingPot className="size-10" strokeWidth={1.25} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 max-sm:gap-1.5 max-sm:p-3">
        <h3 className="line-clamp-3 font-display text-2xl font-bold break-words max-sm:line-clamp-2 max-sm:text-xl" data-clamp title={recipe.title}>
          <a href={`#/recipe/${recipe.id}`} className="text-ink no-underline focus-visible:outline-none after:absolute after:inset-0 after:content-[''] hover:text-accent-strong hover:underline">
            {terms.length && recipe.title ? <Highlight text={recipe.title} terms={terms} /> : <bdi>{recipe.title || 'ללא שם'}</bdi>}
          </a>
        </h3>
        <AxisChips recipe={recipe} options={options} max={6} />
        <RecipeMeta recipe={recipe} compact />
        {recipe.fromPerson && (
          <p className="mt-auto text-sm break-words text-ink-muted">
            מאת <bdi>{recipe.fromPerson}</bdi>
          </p>
        )}
      </div>
    </article>
  );
});
