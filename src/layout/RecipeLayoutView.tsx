import { Fragment, useId, useRef, useState, type ReactNode } from 'react';
import { RecipeMeta } from '../components/RecipeMeta';
import {
  BLOCK_LABELS,
  TEMPLATES,
  columnBlocks,
  isEmptyBlock,
  placedImages,
  readingOrder,
  type LayoutBlock,
  type LayoutDecor,
  type PlacedImage,
  type RecipeLayout,
} from '../model/layout';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { AxisChips } from '../recipes/AxisChips';
import { IngredientsContent, PhotoGrid, ScansContent, StepsContent } from './blocks';
import { Decoration } from './Decoration';
import { decorEntry } from './decor/catalog';
import { PlacedPhoto } from './PlacedPhoto';
import { BLOCK_STYLE_CLASS, FRAME_CLASS, HEADING_CLASS, SUBHEADING_CLASS, blockStyleOf } from './styles';
import { useTwoColumns } from './useTwoColumns';
import './page.css';

// One renderer for the recipe page and the editor's previews (PLAN.md §13א feature 4): phones and
// narrow containers stack the blocks in reading order; wide containers show two columns; print
// keeps the template's columns on A4. The title sits over the hero photo only on templates that
// say so, and then always on the scrim.

export interface PreviewOptions {
  /** Show empty blocks as dashed slots (the editor). */
  showEmpty: boolean;
  /** Block to outline (selected in the editor). */
  selectedId?: string | null;
}

interface Ctx {
  recipe: Recipe;
  options: OptionLists;
  layout: RecipeLayout;
  images: PlacedImage[];
  prefix: string;
  preview: PreviewOptions | null;
  servings: number;
  onServingsChange: (next: number) => void;
}

function decorFor(layout: RecipeLayout, kind: 'image' | 'heading', id: string): LayoutDecor[] {
  return layout.decor.filter((d) => d.target.kind === kind && d.target.id === id);
}

function Divider({ id }: { id: RecipeLayout['theme']['dividerId'] }) {
  if (id === 'none') return null;
  if (id === 'line') return <div aria-hidden="true" className="border-t border-line" />;
  if (id === 'double') return <div aria-hidden="true" className="h-2 border-y border-accent" />;
  if (id === 'dots') {
    return (
      <div aria-hidden="true" className="flex justify-center gap-3" data-divider>
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 rounded-full bg-accent" />
        ))}
      </div>
    );
  }
  const sprig = decorEntry('herb-sprig');
  return (
    <div aria-hidden="true" className="flex items-center gap-3 text-accent" data-divider>
      <span className="h-px flex-1 bg-line" />
      {sprig?.render('size-8 shrink-0')}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function BlockHeading({ ctx, block, id }: { ctx: Ctx; block: LayoutBlock; id: string }) {
  const decor = decorFor(ctx.layout, 'heading', block.id);
  const label = block.title?.trim() || BLOCK_LABELS[block.type];
  const start = decor.filter((d) => d.anchor === 'top-start' || d.anchor === 'bottom-start');
  const end = decor.filter((d) => d.anchor === 'top-end' || d.anchor === 'bottom-end');
  const above = decor.filter((d) => d.anchor === 'center');
  const align = (d: LayoutDecor) => (d.anchor.startsWith('bottom') ? 'self-end' : 'self-start');
  const heading = (
    <h2 id={id} className={`min-w-0 scroll-mt-20 break-words ${HEADING_CLASS[ctx.layout.theme.headingStyleId]}`}>
      <bdi>{label}</bdi>
    </h2>
  );
  if (!decor.length) return <div className="mb-3">{heading}</div>;
  return (
    <div className="mb-3 flex min-w-0 flex-col gap-1">
      {above.length > 0 && (
        <div className="flex justify-center gap-2">
          {above.map((d, i) => (
            <Decoration key={i} decor={d} on="heading" />
          ))}
        </div>
      )}
      <div className="flex min-w-0 items-center gap-3">
        {start.map((d, i) => (
          <span key={i} className={`flex ${align(d)}`}>
            <Decoration decor={d} on="heading" />
          </span>
        ))}
        {heading}
        {end.map((d, i) => (
          <span key={i} className={`ms-auto flex ${align(d)}`}>
            <Decoration decor={d} on="heading" />
          </span>
        ))}
      </div>
    </div>
  );
}

function scansShown(ctx: Ctx): string[] {
  return ctx.recipe.originalScanIds.filter((id) => !ctx.images.some((i) => i.imageId === id));
}

function BlockBody({ ctx, block }: { ctx: Ctx; block: LayoutBlock }) {
  const { recipe, layout, images } = ctx;
  const imgDecor = (imageId: string) => decorFor(layout, 'image', imageId);
  switch (block.type) {
    case 'story':
      return <p className="story max-w-[65ch] text-lg break-words whitespace-pre-line">{recipe.story}</p>;
    case 'ingredients':
      return (
        <IngredientsContent
          recipe={recipe}
          options={ctx.options}
          subheadingClass={SUBHEADING_CLASS[layout.theme.subheadingStyleId]}
          interactive={!ctx.preview}
          servings={ctx.servings}
          onServingsChange={ctx.onServingsChange}
        />
      );
    case 'steps':
      return <StepsContent recipe={recipe} images={images} decorFor={imgDecor} />;
    case 'scans':
      return <ScansContent ids={scansShown(ctx)} />;
    case 'gallery':
      return <PhotoGrid images={images.filter((i) => i.placement === 'gallery')} alt={(i) => `${recipe.title}: תמונה ${i + 1}`} decorFor={imgDecor} />;
    default:
      return <p className="max-w-[65ch] text-lg break-words whitespace-pre-line">{block.body}</p>;
  }
}

function HeroPhoto({ ctx, fill = false }: { ctx: Ctx; fill?: boolean }) {
  const hero = ctx.images.find((i) => i.placement === 'hero');
  if (!hero) return null;
  return (
    <PlacedPhoto
      publicId={hero.imageId}
      alt={ctx.recipe.title}
      aspect={hero.aspect}
      focal={hero.focal}
      decor={decorFor(ctx.layout, 'image', hero.imageId)}
      sizes="(min-width: 72rem) 72rem, 100vw"
      className={fill ? 'col-start-1 row-start-1 rounded-2xl' : 'rounded-2xl'}
      fill={fill}
      priority
    />
  );
}

function Block({ ctx, block }: { ctx: Ctx; block: LayoutBlock }) {
  const empty = isEmptyBlock(block, ctx.recipe, ctx.images);
  const selected = ctx.preview?.selectedId === block.id ? 'outline-3 outline-offset-4 outline-focus' : '';
  if (empty) {
    if (!ctx.preview?.showEmpty) return null;
    return (
      <div data-block={block.type} data-block-id={block.id} data-empty-slot className={`rounded-2xl border-2 border-dashed border-line p-5 text-ink-muted ${selected}`}>
        <bdi>{block.title?.trim() || BLOCK_LABELS[block.type]}</bdi>: בלוק ריק, לא יוצג בעמוד
      </div>
    );
  }
  const after = ctx.images.filter((i) => i.placement === 'after-block' && i.blockId === block.id);
  const afterPhotos = after.length > 0 && (
    <PhotoGrid images={after} alt={(i) => `${ctx.recipe.title}: תמונה ${i + 1}`} decorFor={(id) => decorFor(ctx.layout, 'image', id)} />
  );
  if (block.type === 'hero') {
    return (
      <div data-block="hero" data-block-id={block.id} className={`flex min-w-0 flex-col gap-4 ${selected}`}>
        <HeroPhoto ctx={ctx} />
        {afterPhotos}
      </div>
    );
  }
  const headingId = `${ctx.prefix}-${block.id}-h`;
  const style = BLOCK_STYLE_CLASS[blockStyleOf(ctx.layout.templateId, block.type, block.styleId)];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-labelledby={headingId} data-block={block.type} data-block-id={block.id} className={`min-w-0 ${style} ${selected}`}>
        <BlockHeading ctx={ctx} block={block} id={headingId} />
        <BlockBody ctx={ctx} block={block} />
      </section>
      {afterPhotos}
    </div>
  );
}

function Stack({ ctx, blocks, sidePhotos }: { ctx: Ctx; blocks: LayoutBlock[]; sidePhotos: { beforeId: string | null; images: PlacedImage[] } }) {
  const visible = blocks.filter((b) => !b.hidden && (ctx.preview?.showEmpty || !isEmptyBlock(b, ctx.recipe, ctx.images)));
  // On templates with the title over the photo, the hero lives in the header.
  const shown = TEMPLATES[ctx.layout.templateId].heroOverlay ? visible.filter((b) => b.type !== 'hero') : visible;
  const side = sidePhotos.images.length > 0 && (
    <PhotoGrid images={sidePhotos.images} alt={(i) => `${ctx.recipe.title}: תמונה ${i + 1}`} decorFor={(id) => decorFor(ctx.layout, 'image', id)} />
  );
  // Photos placed "beside" go before the first shown side block (or first, if there is none).
  const beforeId = shown.some((b) => b.id === sidePhotos.beforeId) ? sidePhotos.beforeId : null;
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {beforeId === null && side}
      {shown.map((b, i) => (
        <Fragment key={b.id}>
          {i > 0 && <Divider id={ctx.layout.theme.dividerId} />}
          {beforeId === b.id && side}
          <Block ctx={ctx} block={b} />
        </Fragment>
      ))}
    </div>
  );
}

export function RecipeLayoutView({
  recipe,
  options,
  layout,
  actions,
  preview = null,
  headingIdPrefix,
}: {
  recipe: Recipe;
  options: OptionLists;
  layout: RecipeLayout;
  /** Under the title: cook mode, "from", edit buttons (the page passes them; the editor doesn't). */
  actions?: ReactNode | ((servings: number) => ReactNode);
  preview?: PreviewOptions | null;
  /** A fixed prefix for the section heading ids (`<prefix>-<block id>-h`), so the page can link to them. One view per page only. */
  headingIdPrefix?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const two = useTwoColumns(ref);
  const generatedPrefix = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const prefix = headingIdPrefix ?? generatedPrefix;
  const [scaledState, setScaledState] = useState<{ recipeId: string; base: number | null; value: number }>({
    recipeId: recipe.id,
    base: recipe.servings,
    value: recipe.servings ?? 4,
  });
  const servings =
    scaledState.recipeId === recipe.id && scaledState.base === recipe.servings
      ? scaledState.value
      : (recipe.servings ?? 4);
  const setServings = (value: number) =>
    setScaledState({ recipeId: recipe.id, base: recipe.servings, value });
  const tpl = TEMPLATES[layout.templateId];
  const images = placedImages(layout, recipe);
  const ctx: Ctx = { recipe, options, layout, images, prefix, preview, servings, onServingsChange: setServings };
  const heroBlock = layout.blocks.find((b) => b.type === 'hero');
  const overlay = tpl.heroOverlay && !!heroBlock && !heroBlock.hidden && images.some((i) => i.placement === 'hero');
  const sideImages = images.filter((i) => i.placement === 'side');
  // A long title grows its band upwards; it starts below the hero's top-corner decorations (their
  // inset + size, with room for rotation; margins in % follow the width), so the two never meet.
  const heroId = images.find((i) => i.placement === 'hero')?.imageId;
  const heroDecor = layout.decor.filter((d) => d.target.kind === 'image' && d.target.id === heroId);
  const biggest = heroDecor.some((d) => d.size === 'l') ? 'l' : heroDecor.some((d) => d.size === 'm') ? 'm' : heroDecor.length ? 's' : null;
  const heroDecorClearance = biggest ? { s: 'mt-[26%]', m: 'mt-[36%]', l: 'mt-[46%]' }[biggest] : '';

  const title = (
    <h1
      id={headingIdPrefix ? `${headingIdPrefix}-title-h` : undefined}
      className={`scroll-mt-4 font-display text-4xl font-black break-words @3xl:text-5xl ${overlay ? 'text-on-scrim' : ''}`}
    >
      <bdi>{recipe.title || 'ללא שם'}</bdi>
    </h1>
  );

  let body: ReactNode;
  if (two) {
    const main = columnBlocks(layout.blocks, 'main');
    const side = columnBlocks(layout.blocks, 'side');
    const sideCol = <Stack ctx={ctx} blocks={side} sidePhotos={{ beforeId: null, images: sideImages }} />;
    const mainCol = <Stack ctx={ctx} blocks={main} sidePhotos={{ beforeId: null, images: [] }} />;
    body =
      tpl.sideAt === 'start' ? (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-8" data-columns="2">
          {sideCol}
          {mainCol}
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-8" data-columns="2">
          {mainCol}
          {sideCol}
        </div>
      );
  } else {
    const order = readingOrder(layout.blocks);
    const firstSide = order.find((b) => b.column === 'side' && !b.hidden && !isEmptyBlock(b, recipe, images))?.id ?? null;
    body = (
      <div data-columns="1">
        <Stack ctx={ctx} blocks={order} sidePhotos={{ beforeId: firstSide, images: sideImages }} />
      </div>
    );
  }

  return (
    <article ref={ref} data-recipe-page data-template={layout.templateId} data-palette={layout.theme.accentPaletteId} className="@container min-w-0">
      <div className={`flex min-w-0 flex-col gap-8 ${FRAME_CLASS[layout.theme.frameId]}`}>
        <header className="flex min-w-0 flex-col gap-4">
          {overlay ? (
            <div data-over-image className="grid aspect-[3/2] min-w-0 @3xl:aspect-[2/1]">
              <HeroPhoto ctx={ctx} fill />
              {/* relative + z: the photo is absolutely placed, so it would otherwise paint over the band. */}
              <div data-scrim className={`relative z-10 col-start-1 row-start-1 min-w-0 self-end rounded-b-2xl bg-scrim p-5 @3xl:p-8 ${heroDecorClearance}`}>
                {title}
              </div>
            </div>
          ) : (
            title
          )}
          <AxisChips recipe={recipe} options={options} />
          <RecipeMeta recipe={recipe} scaledServings={recipe.servings !== null ? servings : null} />
          {/* A function gets the servings as scaled on this page (the cook-mode link carries them, UX C5). */}
          {typeof actions === 'function' ? actions(servings) : actions}
        </header>
        {body}
      </div>
    </article>
  );
}
