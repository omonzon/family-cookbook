import { FileText } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Notice } from '../components/ui';
import { useSuppressBottomNav } from '../components/suppressBottomNav';
import type { PageWindow } from './book';
import type { BookRecipe } from './bookMerge';
import type { BookPages } from './bookPages';
import type { WindowOutcome } from './bookRunner';
import { bookSafetyHints, chosenRecipes, incompleteLabel, isChosen, missingCategory, pendingWindows, recipeKey, titleInBook, uncertainLabel, type StopReason } from './bookView';
import type { Lists } from './draft';
import { PagesText } from './PagesText';
import { AI_NOTICE, COOKING_SAFETY_NOTICE } from '../legal/content';

// IMPORT_PLAN F5: the review of a book scan. One row per recipe: a thumbnail, the title, its pages, chips for
// what needs a look, a box (ticked unless the recipe is incomplete or already in the book), and "פתיחה"
// for a read-only preview with the original pages beside it. On top: the pages that could not be read
// ("ניסיון חוזר"). At the bottom: a bar with what "שמירה" would save.

const chip = 'inline-flex min-h-6 items-center rounded-full border px-2 text-sm';
const NONE: ReadonlySet<string> = new Set();

/** Becomes true (and stays) when the element is near the screen, so a row draws its thumbnail only when it is about to be seen. */
function useNearScreen(): [React.RefObject<HTMLSpanElement | null>, boolean] {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [near]);
  return [ref, near];
}

function Thumb({ recipe, pages }: { recipe: BookRecipe; pages: BookPages }) {
  const [wrap, near] = useNearScreen();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    pages.thumb(recipe).then(
      (u) => alive && setUrl(u),
      () => alive && setUrl(null),
    );
    return () => {
      alive = false;
    };
  }, [near, pages, recipe]);
  return (
    <span ref={wrap} aria-hidden="true" className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-sunken">
      {url ? <img src={url} alt="" className="size-full object-cover" /> : <FileText className="size-6 text-ink-muted" />}
    </span>
  );
}

function PreviewPage({ n, pages }: { n: number; pages: BookPages }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    pages.page(n).then(
      (u) => alive && setUrl(u),
      () => alive && setUrl(null),
    );
    return () => {
      alive = false;
    };
  }, [n, pages]);
  return url ? (
    <img src={url} alt={`עמוד ${n} מהספר`} className="aspect-[3/4] w-full rounded-lg border border-line bg-sunken object-contain" data-aspect="3:4" />
  ) : (
    <div aria-hidden="true" className="aspect-[3/4] w-full rounded-lg border border-line bg-sunken" data-aspect="3:4" />
  );
}

/** The recipe as the AI read it, read-only, with the pages it came from beside it. */
function Preview({ id, recipe, pages, unitLabel, lists }: { id: string; recipe: BookRecipe; pages: BookPages; unitLabel: (id: string) => string | null; lists: Lists }) {
  const hints = bookSafetyHints(recipe, lists);
  const shown = Array.from({ length: Math.min(3, recipe.pages.to - recipe.pages.from + 1) }, (_, i) => recipe.pages.from + i);
  const facts = [recipe.servings ? `${recipe.servings} מנות` : '', recipe.prepMin ? `הכנה ${recipe.prepMin} דק׳` : '', recipe.cookMin ? `בישול ${recipe.cookMin} דק׳` : ''].filter(Boolean).join(' · ');
  return (
    <div id={id} data-testid="book-preview" className="grid min-w-0 gap-4 border-t border-line p-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        {facts && <p className="text-ink-muted">{facts}</p>}
        {(hints.temperatures.length > 0 || hints.allergens.length > 0) && (
          <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-sunken px-3 py-2">
            {hints.temperatures.length > 0 && <p data-testid="ai-notice-temperatures">טמפרטורות במתכון: {hints.temperatures.join(', ')}. כדאי לוודא אותן מול המקור.</p>}
            {hints.allergens.length > 0 && <p data-testid="ai-notice-allergens">אלרגנים אפשריים: {hints.allergens.join(', ')}.</p>}
          </div>
        )}
        {recipe.story && (
          <p dir="auto" className="break-words">
            {recipe.story}
          </p>
        )}
        {recipe.groups.map((g, gi) => (
          <div key={gi} className="flex min-w-0 flex-col gap-1">
            {g.title && <p className="font-semibold break-words">{g.title}</p>}
            <ul className="flex min-w-0 flex-col gap-1">
              {g.items.map((it, ii) => (
                <li key={ii} dir="auto" className="min-w-0 break-words">
                  {[it.qty === null ? '' : String(it.qty), (it.unitId ? unitLabel(it.unitId) : null) ?? it.unitText, it.name].filter(Boolean).join(' ')}
                  {it.note ? ` (${it.note})` : ''}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {recipe.steps.length > 0 && (
          <ol className="flex min-w-0 list-decimal flex-col gap-2 ps-6">
            {recipe.steps.map((s, si) => (
              <li key={si} dir="auto" className="min-w-0 break-words">
                {s.text}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        {shown.map((n) => (
          <PreviewPage key={n} n={n} pages={pages} />
        ))}
      </div>
    </div>
  );
}

function Row({ recipe, ticked, onTick, existing, saved, pages, unitLabel, lists }: { recipe: BookRecipe; ticked: boolean; onTick: (on: boolean) => void; existing: ReadonlySet<string>; saved: boolean; pages: BookPages; unitLabel: (id: string) => string | null; lists: Lists }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const missing = incompleteLabel(recipe);
  const unsure = uncertainLabel(recipe);
  const already = titleInBook(recipe, existing);
  return (
    <li data-testid="book-row" className="flex min-w-0 flex-col rounded-xl border border-line bg-surface">
      <label className="flex min-w-0 cursor-pointer items-start gap-3 p-3">
        <input type="checkbox" checked={ticked} disabled={saved} onChange={(e) => onTick(e.target.checked)} className="mt-1 size-5 shrink-0 accent-accent" />
        <Thumb recipe={recipe} pages={pages} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <bdi data-testid="book-row-title" className="font-semibold break-words">
            {recipe.title || recipe.titleOriginal || 'מתכון'}
          </bdi>
          <span className="text-sm text-ink-muted">
            <PagesText from={recipe.pages.from} to={recipe.pages.to} short />
          </span>
          {(saved || missing || unsure || already || missingCategory(recipe)) && (
            <span className="flex min-w-0 flex-wrap gap-1.5">
              {saved && <span className={`${chip} border-accent bg-sunken font-semibold text-accent-strong`}>נשמר בספר</span>}
              {missing && <span className={`${chip} border-danger bg-danger-soft`}>{missing}</span>}
              {unsure && <span className={`${chip} border-accent bg-sunken font-semibold text-accent-strong`}>{unsure}</span>}
              {already && <span className={`${chip} border-line bg-sunken`}>כבר בספר</span>}
              {missingCategory(recipe) && <span className={`${chip} border-line bg-sunken`}>בלי קטגוריה</span>}
            </span>
          )}
        </span>
      </label>
      <div className="px-3 pb-3">
        <Button aria-label={`${open ? 'סגירה' : 'פתיחה'}: ${recipe.title || recipe.titleOriginal || 'מתכון'}`} aria-expanded={open} aria-controls={open ? `${uid}-preview` : undefined} onClick={() => setOpen((v) => !v)}>
          {open ? 'סגירה' : 'פתיחה'}
        </Button>
      </div>
      {open && <Preview id={`${uid}-preview`} recipe={recipe} pages={pages} unitLabel={unitLabel} lists={lists} />}
    </li>
  );
}

export function BookReview({
  planned,
  outcomes,
  recipes,
  stop,
  existing,
  saved = NONE,
  choices,
  onChoices,
  pages,
  unitLabel,
  lists,
  onSave,
  onRetry,
  onExit,
}: {
  planned: readonly PageWindow[];
  outcomes: readonly WindowOutcome[];
  recipes: readonly BookRecipe[];
  stop: StopReason;
  /** The titles of the recipes already in the book (as `existingTitleKeys` makes them). */
  existing: ReadonlySet<string>;
  /** `recipeKey` of the recipes already saved from this scan (back from a partial save): marked, never ticked again. */
  saved?: ReadonlySet<string>;
  /** What the person ticked or unticked, by `recipeKey`; anything not in it follows the default. */
  choices: Readonly<Record<string, boolean>>;
  onChoices: (choices: Record<string, boolean>) => void;
  pages: BookPages;
  unitLabel: (id: string) => string | null;
  /** The family's option lists: the preview's hints are worked out from the recipe as it would be saved. */
  lists: Lists;
  onSave: (chosen: BookRecipe[]) => void;
  onRetry: (windows: PageWindow[]) => void;
  onExit: () => void;
}) {
  // The bar owns the bottom edge of the screen: the bottom navigation steps aside and toasts rise above it.
  useSuppressBottomNav();
  // The run is over: the heading ("נמצאו N מתכונים") is where a screen reader's attention goes.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const pending = pendingWindows(planned, outcomes);
  const chosen = chosenRecipes(recipes, choices, existing, saved);
  const setAll = (on: boolean) => onChoices({ ...choices, ...Object.fromEntries(recipes.filter((r) => !saved.has(recipeKey(r))).map((r) => [recipeKey(r), on])) });
  return (
    <section aria-labelledby="book-review-h" className="flex min-w-0 flex-col gap-4" data-testid="book-review">
      <h2 id="book-review-h" ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
        {recipes.length === 0 ? 'לא נמצאו מתכונים בספר' : `נמצאו ${recipes.length} מתכונים בספר`}
      </h2>
      {stop?.kind === 'user' && <Notice>עצרתם את הסריקה. מה שנמצא עד כאן מוצג כאן.</Notice>}
      {stop?.kind === 'hard' && <Notice tone="error">{stop.message}</Notice>}
      {pending.length > 0 && (
        <div data-testid="book-failed" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-danger bg-danger-soft p-4">
          <p className="font-semibold">לא נסרקו:</p>
          <ul className="flex min-w-0 flex-col gap-1">
            {pending.map((w) => (
              <li key={w.start} data-testid="book-failed-range">
                <PagesText from={w.start} to={w.end} />
              </li>
            ))}
          </ul>
          <Button className="self-start" onClick={() => onRetry(pending)}>
            ניסיון חוזר
          </Button>
        </div>
      )}
      {recipes.length === 0 ? (
        <>
          <p className="text-ink-muted">לא מצאנו בעמודים שנסרקו מתכון עם רכיבים או שלבים. אפשר לנסות טווח עמודים אחר.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onExit}>ייבוא אחר</Button>
          </div>
        </>
      ) : (
        <>
          <div role="note" className="flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-sunken px-4 py-3" data-testid="ai-notice">
            <p className="font-semibold">{AI_NOTICE}</p>
            <p>{COOKING_SAFETY_NOTICE}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAll(true)}>בחירת הכול</Button>
            <Button onClick={() => setAll(false)}>ניקוי הבחירה</Button>
          </div>
          <ul data-testid="book-recipes" className="grid min-w-0 items-start gap-3 lg:grid-cols-2">
            {recipes.map((r) => (
              <Row key={recipeKey(r)} recipe={r} ticked={isChosen(r, choices, existing, saved)} onTick={(on) => onChoices({ ...choices, [recipeKey(r)]: on })} existing={existing} saved={saved.has(recipeKey(r))} pages={pages} unitLabel={unitLabel} lists={lists} />
            ))}
          </ul>
          <div data-overlay data-save-bar className="sticky bottom-0 z-10 -mx-4 flex min-w-0 flex-wrap items-center gap-3 border-t border-line bg-paper px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button variant="primary" data-testid="book-save" disabled={chosen.length === 0} onClick={() => onSave(chosen)}>
              {chosen.length === 1 ? 'שמירת מתכון אחד' : `שמירת ${chosen.length} מתכונים`}
            </Button>
            <Button onClick={onExit}>ייבוא אחר</Button>
          </div>
        </>
      )}
    </section>
  );
}
