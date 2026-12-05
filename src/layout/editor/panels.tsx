import { Plus, Trash2 } from 'lucide-react';
import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, SelectField, TextArea, TextField } from '../../components/ui';
import { imageUrl, isValidPublicId } from '../../images/cloudinary';
import { photoConfig } from '../../images/config';
import {
  ANCHORS,
  ASPECTS,
  BLOCK_LABELS,
  BLOCK_STYLE_IDS,
  BODY_BLOCK_TYPES,
  DECOR_SIZES,
  DIVIDER_IDS,
  FRAME_IDS,
  HEADING_STYLE_IDS,
  LAYOUT_LIMITS,
  PALETTE_IDS,
  PLACEMENTS,
  SUBHEADING_STYLE_IDS,
  TEMPLATES,
  TEMPLATE_IDS,
  blockedHeroAnchors,
  decorCoversFocal,
  readingOrder,
  type Anchor,
  type BlockStyleId,
  type DecorId,
  type LayoutBlock,
  type LayoutDecor,
  type PlacedImage,
  type Placement,
  type RecipeLayout,
  type TemplateId,
} from '../../model/layout';
import type { Recipe } from '../../model/recipe';
import { DECOR_CATALOG } from '../decor/catalog';
import { PALETTES } from '../palettes';
import { BLOCK_STYLE_LABELS, DIVIDER_LABELS, FRAME_LABELS, HEADING_LABELS, SUBHEADING_LABELS, blockStyleOf } from '../styles';

const PLACEMENT_LABELS: Record<Placement, string> = { hero: 'תמונה ראשית', side: 'בעמודה הצדדית', 'after-block': 'אחרי בלוק', 'in-step': 'בתוך שלב', gallery: 'בגלריה' };
const ASPECT_LABELS: Record<(typeof ASPECTS)[number], string> = { '1:1': 'ריבוע', '4:3': '4:3', '3:2': '3:2', '16:9': 'רחב 16:9', auto: 'כמו המקור' };
const ANCHOR_LABELS: Record<Anchor, string> = { 'top-start': 'למעלה מימין', 'top-end': 'למעלה משמאל', 'bottom-start': 'למטה מימין', 'bottom-end': 'למטה משמאל', center: 'במרכז' };
const HEADING_ANCHOR_LABELS: Record<Anchor, string> = { 'top-start': 'לפני הכותרת', 'top-end': 'אחרי הכותרת', 'bottom-start': 'לפני הכותרת, בתחתית', 'bottom-end': 'אחרי הכותרת, בתחתית', center: 'מעל הכותרת' };
const SIZE_LABELS = { s: 'קטן', m: 'בינוני', l: 'גדול' } as const;

const blockName = (b: LayoutBlock) => b.title?.trim() || BLOCK_LABELS[b.type];

function imageName(recipe: Recipe, img: Pick<PlacedImage, 'imageId' | 'source'>): string {
  if (img.source === 'cover') return 'התמונה הראשית';
  if (img.source === 'step') {
    const i = recipe.steps.findIndex((s) => s.imageId === img.imageId);
    return `תמונת שלב ${i + 1}`;
  }
  return `צילום המקור ${recipe.originalScanIds.indexOf(img.imageId) + 1}`;
}

// ---------- template and theme ----------
export function ThemePanel({ layout, onTemplate, onTheme }: { layout: RecipeLayout; onTemplate: (id: TemplateId) => void; onTheme: (t: RecipeLayout['theme']) => void }) {
  const t = layout.theme;
  const set = <K extends keyof RecipeLayout['theme']>(k: K, v: RecipeLayout['theme'][K]) => onTheme({ ...t, [k]: v });
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-lg font-bold">תבנית</legend>
        <div className="grid min-w-0 gap-2 @lg:grid-cols-2">
          {TEMPLATE_IDS.map((id) => (
            <label key={id} className={`flex min-h-11 min-w-0 cursor-pointer gap-2 rounded-xl border p-3 ${layout.templateId === id ? 'border-accent bg-sunken' : 'border-line'}`}>
              <input type="radio" name="template" value={id} checked={layout.templateId === id} onChange={() => onTemplate(id)} className="mt-1 size-5 shrink-0 accent-accent" />
              <span className="min-w-0">
                <span className="block font-semibold">{TEMPLATES[id].label}</span>
                <span className="block text-sm text-ink-muted">{TEMPLATES[id].description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-lg font-bold">צבע הדגשה</legend>
        <div className="flex min-w-0 flex-wrap gap-2">
          {PALETTE_IDS.map((id) => (
            <label key={id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 ${t.accentPaletteId === id ? 'border-accent bg-sunken' : 'border-line'}`}>
              <input type="radio" name="palette" value={id} checked={t.accentPaletteId === id} onChange={() => set('accentPaletteId', id)} className="size-5 accent-accent" />
              <span data-palette={id} aria-hidden="true" className="size-5 rounded-full bg-accent" />
              {PALETTES[id].label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
        <SelectField label="מסגרת" value={t.frameId} onChange={(e) => set('frameId', e.target.value as typeof t.frameId)}>
          {FRAME_IDS.map((id) => (
            <option key={id} value={id}>
              {FRAME_LABELS[id]}
            </option>
          ))}
        </SelectField>
        <SelectField label="סגנון כותרות" value={t.headingStyleId} onChange={(e) => set('headingStyleId', e.target.value as typeof t.headingStyleId)}>
          {HEADING_STYLE_IDS.map((id) => (
            <option key={id} value={id}>
              {HEADING_LABELS[id]}
            </option>
          ))}
        </SelectField>
        <SelectField label="כותרות משנה" value={t.subheadingStyleId} onChange={(e) => set('subheadingStyleId', e.target.value as typeof t.subheadingStyleId)}>
          {SUBHEADING_STYLE_IDS.map((id) => (
            <option key={id} value={id}>
              {SUBHEADING_LABELS[id]}
            </option>
          ))}
        </SelectField>
        <SelectField label="מפריד בין בלוקים" value={t.dividerId} onChange={(e) => set('dividerId', e.target.value as typeof t.dividerId)}>
          {DIVIDER_IDS.map((id) => (
            <option key={id} value={id}>
              {DIVIDER_LABELS[id]}
            </option>
          ))}
        </SelectField>
      </div>
    </div>
  );
}

// ---------- the selected block ----------
export function BlockSettings({ layout, block, onBlock, onRemove }: { layout: RecipeLayout; block: LayoutBlock; onBlock: (b: LayoutBlock) => void; onRemove: () => void }) {
  const hasBody = BODY_BLOCK_TYPES.includes(block.type);
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-accent p-4" data-testid="block-settings">
      <h3 className="text-lg font-bold">
        הגדרות: <bdi>{blockName(block)}</bdi>
      </h3>
      {block.type !== 'hero' && (
        <TextField
          label="כותרת הבלוק"
          hint={`ריק = "${BLOCK_LABELS[block.type]}". עד ${LAYOUT_LIMITS.blockTitle} תווים.`}
          value={block.title ?? ''}
          maxLength={LAYOUT_LIMITS.blockTitle}
          onChange={(e) => onBlock({ ...block, title: e.target.value })}
        />
      )}
      {hasBody && (
        <TextArea label="הטקסט" rows={5} maxLength={LAYOUT_LIMITS.blockBody} value={block.body ?? ''} onChange={(e) => onBlock({ ...block, body: e.target.value })} />
      )}
      {block.type !== 'hero' && (
        <SelectField label="סגנון הבלוק" value={blockStyleOf(layout.templateId, block.type, block.styleId)} onChange={(e) => onBlock({ ...block, styleId: e.target.value as BlockStyleId })}>
          {BLOCK_STYLE_IDS.map((id) => (
            <option key={id} value={id}>
              {BLOCK_STYLE_LABELS[id]}
            </option>
          ))}
        </SelectField>
      )}
      {block.type === 'text' && (
        <Button variant="danger" onClick={onRemove} className="self-start">
          <Trash2 aria-hidden="true" className="size-5" />
          מחיקת הבלוק
        </Button>
      )}
    </div>
  );
}

// ---------- photos: placement, aspect, focal point ----------
function FocalPicker({ img, name, onFocal }: { img: PlacedImage; name: string; onFocal: (x: number, y: number) => void }) {
  if (!photoConfig || !isValidPublicId(img.imageId)) return null;
  const src = imageUrl(photoConfig.cloudName, img.imageId, { width: 480, crop: 'limit' });
  const pick = (e: MouseEvent<HTMLButtonElement>) => {
    // The photo's own box: the button around it can be a little taller (line box, border).
    const r = (e.currentTarget.querySelector('img') ?? e.currentTarget).getBoundingClientRect();
    onFocal(Math.round(((e.clientX - r.left) / r.width) * 100) / 100, Math.round(((e.clientY - r.top) / r.height) * 100) / 100);
  };
  const nudge = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = 0.05;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    onFocal(c(img.focal.x + (d[0] ?? 0)), c(img.focal.y + (d[1] ?? 0)));
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="font-semibold">נקודת המיקוד</span>
      <button type="button" onClick={pick} onKeyDown={nudge} aria-label={`נקודת המיקוד של ${name}: ${Math.round(img.focal.x * 100)}% מהשמאל, ${Math.round(img.focal.y * 100)}% מלמעלה. לחיצה על התמונה או חצים כדי להזיז`} className="relative block w-full max-w-xs cursor-crosshair overflow-hidden rounded-xl border border-line">
        <img src={src} alt="" crossOrigin="anonymous" className="block w-full" />
        <span aria-hidden="true" className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[0.1875rem] border-on-scrim bg-accent shadow-card" style={{ left: `${img.focal.x * 100}%`, top: `${img.focal.y * 100}%` }} />
      </button>
      <span className="text-sm text-ink-muted">החיתוך שומר על הנקודה הזאת בכל יחס ובכל רוחב מסך.</span>
    </div>
  );
}

export function PhotosPanel({
  recipe,
  layout,
  images,
  onImage,
  onReset,
}: {
  recipe: Recipe;
  layout: RecipeLayout;
  images: PlacedImage[];
  onImage: (img: PlacedImage) => void;
  /** Back to the default place (a scan returns to the scans block). */
  onReset: (imageId: string) => void;
}) {
  const scans = recipe.originalScanIds.filter((id) => !images.some((i) => i.imageId === id));
  const all: PlacedImage[] = [...images, ...scans.map((id): PlacedImage => ({ imageId: id, placement: 'gallery', aspect: '4:3', focal: { x: 0.5, y: 0.5 }, source: 'scan' }))];
  if (!all.length) return <p className="text-ink-muted">אין עדיין תמונות במתכון. מוסיפים אותן בעריכת המתכון.</p>;
  const blocks = readingOrder(layout.blocks);
  return (
    <ul className="flex min-w-0 flex-col gap-4">
      {all.map((img) => {
        const name = imageName(recipe, img);
        const inScans = img.source === 'scan' && scans.includes(img.imageId);
        const placement = inScans ? 'scans' : img.placement;
        return (
          <li key={img.imageId} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line p-3" data-testid="photo-settings">
            <h3 className="font-bold">{name}</h3>
            <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
              <SelectField
                label={`מיקום: ${name}`}
                value={placement}
                onChange={(e) => {
                  if (e.target.value === 'scans') {
                    onReset(img.imageId);
                    return;
                  }
                  const v = e.target.value as Placement;
                  const next: PlacedImage = { imageId: img.imageId, source: img.source, placement: v, aspect: img.aspect, focal: img.focal };
                  if (v === 'after-block') next.blockId = blocks.find((b) => b.type !== 'hero')?.id ?? blocks[0]?.id;
                  if (v === 'in-step') next.stepId = recipe.steps.find((s) => s.imageId === img.imageId)?.id ?? recipe.steps[0]?.id;
                  onImage(next);
                }}
              >
                {img.source === 'scan' && <option value="scans">בבלוק "המתכון המקורי"</option>}
                {PLACEMENTS.filter((p) => p !== 'in-step' || recipe.steps.length > 0).map((p) => (
                  <option key={p} value={p}>
                    {PLACEMENT_LABELS[p]}
                  </option>
                ))}
              </SelectField>
              {!inScans && (
                <SelectField label={`יחס: ${name}`} value={img.aspect} onChange={(e) => onImage({ ...img, aspect: e.target.value as PlacedImage['aspect'] })}>
                  {ASPECTS.map((a) => (
                    <option key={a} value={a}>
                      {ASPECT_LABELS[a]}
                    </option>
                  ))}
                </SelectField>
              )}
              {img.placement === 'after-block' && !inScans && (
                <SelectField label={`אחרי הבלוק: ${name}`} value={img.blockId ?? ''} onChange={(e) => onImage({ ...img, blockId: e.target.value })}>
                  {blocks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {blockName(b)}
                    </option>
                  ))}
                </SelectField>
              )}
              {img.placement === 'in-step' && !inScans && (
                <SelectField label={`בתוך השלב: ${name}`} value={img.stepId ?? ''} onChange={(e) => onImage({ ...img, stepId: e.target.value })}>
                  {recipe.steps.map((s, i) => (
                    <option key={s.id} value={s.id}>
                      שלב {i + 1}
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
            {!inScans && <FocalPicker img={img} name={name} onFocal={(x, y) => onImage({ ...img, focal: { x, y } })} />}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- decorations ----------
type Target = { kind: 'image' | 'heading'; id: string; name: string };

/** Anchors a decoration may use on this target (never over the focal point or an overlaid title). */
function allowedAnchors(layout: RecipeLayout, images: PlacedImage[], target: Pick<Target, 'kind' | 'id'>, size: LayoutDecor['size']): Anchor[] {
  if (target.kind === 'heading') return [...ANCHORS];
  const img = images.find((i) => i.imageId === target.id);
  if (!img) return [];
  const blocked = img.placement === 'hero' ? blockedHeroAnchors(layout.templateId) : [];
  return ANCHORS.filter((a) => !blocked.includes(a) && !decorCoversFocal(a, size, img.aspect, img.focal));
}

export function DecorPanel({ recipe, layout, images, onDecor }: { recipe: Recipe; layout: RecipeLayout; images: PlacedImage[]; onDecor: (decor: LayoutDecor[]) => void }) {
  const targets: Target[] = [
    ...images.map((i): Target => ({ kind: 'image', id: i.imageId, name: imageName(recipe, i) })),
    ...readingOrder(layout.blocks)
      .filter((b) => b.type !== 'hero' && !b.hidden)
      .map((b): Target => ({ kind: 'heading', id: b.id, name: `הכותרת "${blockName(b)}"` })),
  ];
  const [decorationId, setDecorationId] = useState<DecorId>('lemon');
  const [targetKey, setTargetKey] = useState(() => (targets[0] ? `${targets[0].kind}:${targets[0].id}` : ''));
  const [size, setSize] = useState<LayoutDecor['size']>('m');
  const target = targets.find((t) => `${t.kind}:${t.id}` === targetKey) ?? targets[0];
  const anchors = target ? allowedAnchors(layout, images, target, size) : [];
  const [anchorPick, setAnchor] = useState<Anchor>('top-end');
  const anchor = anchors.includes(anchorPick) ? anchorPick : anchors[0];
  const full = layout.decor.length >= LAYOUT_LIMITS.decor;
  const targetName = (d: LayoutDecor) => targets.find((t) => t.kind === d.target.kind && t.id === d.target.id)?.name ?? '';
  const label = (id: DecorId) => DECOR_CATALOG.find((d) => d.id === id)?.label ?? id;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {layout.decor.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-2" aria-label="העיטורים בעמוד">
          {layout.decor.map((d, i) => (
            <li key={i} className="flex min-w-0 flex-col gap-2 rounded-xl border border-line p-3" data-testid="decor-row">
              <span className="font-semibold">
                {label(d.decorationId)} · <bdi>{targetName(d)}</bdi> · {(d.target.kind === 'heading' ? HEADING_ANCHOR_LABELS : ANCHOR_LABELS)[d.anchor]}
              </span>
              <label className="flex min-w-0 flex-wrap items-center gap-2">
                <span>סיבוב: {d.rotate}°</span>
                <input
                  type="range"
                  min={-LAYOUT_LIMITS.rotate}
                  max={LAYOUT_LIMITS.rotate}
                  value={d.rotate}
                  aria-label={`סיבוב: ${label(d.decorationId)}`}
                  onChange={(e) => onDecor(layout.decor.map((x, k) => (k === i ? { ...x, rotate: Number(e.target.value) } : x)))}
                  className="min-w-0 flex-1 accent-accent"
                />
              </label>
              <Button variant="danger" className="self-start" onClick={() => onDecor(layout.decor.filter((_, k) => k !== i))}>
                <Trash2 aria-hidden="true" className="size-5" />
                הסרה: {label(d.decorationId)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="flex min-w-0 flex-col gap-3 rounded-xl border border-line p-3" disabled={full || !target}>
        <legend className="px-1 font-bold">הוספת עיטור</legend>
        {full && <p className="text-ink-muted">אפשר עד {LAYOUT_LIMITS.decor} עיטורים בעמוד.</p>}
        <div role="radiogroup" aria-label="בחירת עיטור" className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(3rem,1fr))] gap-1">
          {DECOR_CATALOG.map((d) => (
            <label key={d.id} title={d.label} className={`grid aspect-square min-h-11 cursor-pointer place-items-center rounded-lg border text-accent ${decorationId === d.id ? 'border-accent bg-sunken' : 'border-line'}`}>
              <input type="radio" name="decor-pick" value={d.id} checked={decorationId === d.id} onChange={() => setDecorationId(d.id)} aria-label={d.label} className="sr-only" />
              {d.render('size-8')}
            </label>
          ))}
        </div>
        <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
          <SelectField label="על מה" value={target ? `${target.kind}:${target.id}` : ''} onChange={(e) => setTargetKey(e.target.value)}>
            {targets.map((t) => (
              <option key={`${t.kind}:${t.id}`} value={`${t.kind}:${t.id}`}>
                {t.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="גודל" value={size} onChange={(e) => setSize(e.target.value as LayoutDecor['size'])}>
            {DECOR_SIZES.map((s) => (
              <option key={s} value={s}>
                {SIZE_LABELS[s]}
              </option>
            ))}
          </SelectField>
          <SelectField label="מיקום" value={anchor ?? ''} onChange={(e) => setAnchor(e.target.value as Anchor)}>
            {anchors.map((a) => (
              <option key={a} value={a}>
                {(target?.kind === 'heading' ? HEADING_ANCHOR_LABELS : ANCHOR_LABELS)[a]}
              </option>
            ))}
          </SelectField>
        </div>
        {target?.kind === 'image' && anchors.length < ANCHORS.length && <p className="text-sm text-ink-muted">חלק מהמיקומים לא זמינים, כדי לא להסתיר את מרכז התמונה או את הכותרת.</p>}
        <Button
          className="self-start"
          disabled={!target || !anchor || full}
          onClick={() => target && anchor && onDecor([...layout.decor, { decorationId, target: { kind: target.kind, id: target.id }, anchor, size, rotate: 0 }])}
        >
          <Plus aria-hidden="true" className="size-5" />
          הוספת העיטור
        </Button>
      </fieldset>
    </div>
  );
}
