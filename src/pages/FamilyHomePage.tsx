import type { User } from 'firebase/auth';
import { Baby, BookOpenText, CalendarDays, CookingPot, Eye, Filter, Heart, MessageCircleQuestion, Plus, Send, Settings, ShoppingCart, Sparkles, Tags, Trash2, X } from 'lucide-react';
import { CloudImage } from '../images/CloudImage';
import { LIST_WIDTHS } from '../images/cloudinary';
import { photoConfig } from '../images/config';
import { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { lazyWithReload } from '../pwa/lazyWithReload';
import { createIndexCache } from '../search/indexCache';
import { OccasionWidget } from '../recipes/OccasionWidget';
import { dataErrorMessage } from '../auth/errors';
import { ListSkeleton } from '../components/states';
import { Button, Notice, ToggleChip } from '../components/ui';
import { ROLE_LABELS, type Family, type Role } from '../families/api';
import type { Live } from '../families/hooks';
import { LIST_LABELS, type ListId } from '../model/options';
import { KASHRUT, KASHRUT_LABELS, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { useOnline } from '../pwa/online';
import { prefetchFavoritePhotos, requestPersistentStorage } from '../pwa/offlinePhotos';
import { RecipeTile } from '../recipes/RecipeTile';
import { ScrollRow } from '../components/ScrollRow';
import { EMPTY_FILTER, TIME_BUCKETS, TIME_BUCKET_LABELS, activeFilterCount, filterRecipes, hasActiveFilter, toggle, toggleRating, type RecipeFilter, type TagAxis } from '../recipes/filter';
import { ALLERGEN_LABELS, ALLERGENS, DIFFICULTY_LABELS, DIFFICULTY_LEVELS, SPICE_LABELS, SPICE_LEVELS } from '../model/profile';
import { byNewest } from '../recipes/hooks';

const AXES: { axis: TagAxis; list: ListId }[] = [
  { axis: 'courseIds', list: 'course' },
  { axis: 'mainIngredientIds', list: 'mainIngredient' },
  { axis: 'cuisineIds', list: 'cuisine' },
  { axis: 'dietIds', list: 'diet' },
  { axis: 'occasionIds', list: 'occasion' },
];

/** Matched search terms are joined with this to tell "the same words" from "other words" (no term contains it). */
const TERM_SEPARATOR = '\u0000';
const NO_TERMS: string[] = [];
/** Tiles from this one on are skipped by the browser until they scroll near (content-visibility). */
const FIRST_SCREEN_TILES = 12;

function recentBadge(r: Recipe): string {
  if (r.version <= 1) return 'חדש בספר';
  if (r.createdAt && r.updatedAt && r.updatedAt.getTime() - r.createdAt.getTime() < 60_000) return 'חדש בספר';
  return 'עודכן לאחרונה';
}

const linkBase = 'inline-flex min-h-11 min-w-0 items-center gap-2 rounded-full border px-5 font-semibold no-underline';
const linkBtn = `${linkBase} border-line bg-surface text-ink hover:border-accent`;
const linkPrimary = `${linkBase} border-accent bg-accent text-on-accent hover:bg-accent-strong`;
// UX B1: below 64rem the bottom bar has these four (new recipe, advisor, shopping, planner).
const phoneBar = 'max-lg:hidden';
// Item 6: sending recipes to another family's book (Zod only loads with the dialog).
const SendDialog = lazyWithReload(() => import('../transfers/SendDialog').then((m) => ({ default: m.SendDialog })));

function FilterPopover({
  filter,
  setFilter,
  options,
  onClose,
}: {
  filter: RecipeFilter;
  setFilter: (f: RecipeFilter) => void;
  options: OptionLists;
  onClose: () => void;
}) {
  const count = activeFilterCount(filter);
  const panelRef = useRef<HTMLDivElement>(null);

  // B2: the panel hangs from the search row, so its room is the window below that row (minus the
  // phone's bottom bar), not a share of the window: 75vh from a row that is already 200 px down
  // ran out of the viewport on short windows. The row sits at a different height while the page
  // scrolls under the sticky header and when the window or text size changes, so measure then.
  // It is set as a CSS variable on the element (CSSOM, not an inline style attribute: CSP).
  useEffect(() => {
    const panel = panelRef.current;
    const anchor = panel?.parentElement;
    if (!panel || !anchor) return;
    const fit = () => {
      const bar = document.querySelector('nav[data-bottom-nav-bar]')?.getBoundingClientRect();
      const reserved = bar && bar.height > 0 ? window.innerHeight - bar.top : 0;
      const room = window.innerHeight - anchor.getBoundingClientRect().top - reserved - 8;
      panel.style.setProperty('--filter-max-h', `${Math.max(192, Math.floor(room))}px`);
    };
    fit();
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="סינון מתכונים"
      data-overlay
      data-testid="filter-popover"
      className="absolute top-0 end-0 z-30 flex max-h-[min(75vh,var(--filter-max-h,75vh))] w-full max-w-xl min-w-0 flex-col gap-4 overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-card"
    >
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-line pb-3">
        <div className="flex min-w-0 items-center gap-2 text-lg font-bold">
          <Filter aria-hidden="true" className="size-5 shrink-0 text-accent" />
          <span>סינון מתכונים{count > 0 ? ` (${count})` : ''}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="סגירת סינון"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:border-accent"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-base font-semibold">כשרות</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {KASHRUT.map((k) => (
              <ToggleChip key={k} pressed={filter.kashrut.includes(k)} onClick={() => setFilter(toggle(filter, 'kashrut', k))}>
                {KASHRUT_LABELS[k]}
              </ToggleChip>
            ))}
          </div>
        </fieldset>
        {AXES.map(({ axis, list }) => {
          const items = options[list].filter((i) => !i.archived || filter[axis].includes(i.id));
          if (!items.length) return null;
          return (
            <fieldset key={axis} className="min-w-0">
              <legend className="mb-2 text-base font-semibold">{LIST_LABELS[list]}</legend>
              <div className="flex min-w-0 flex-wrap gap-2">
                {items.map((i) => (
                  <ToggleChip key={i.id} pressed={filter[axis].includes(i.id)} onClick={() => setFilter(toggle(filter, axis, i.id))}>
                    {i.label}
                  </ToggleChip>
                ))}
              </div>
            </fieldset>
          );
        })}
        {/* Ratings (src/model/profile.ts): recipes without the rating asked for are left out, because unknown is not a yes. */}
        <fieldset className="min-w-0" data-testid="filter-difficulty">
          <legend className="mb-2 text-base font-semibold">רמת קושי</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {DIFFICULTY_LEVELS.map((d) => (
              <ToggleChip key={d} pressed={filter.difficulty.includes(d)} onClick={() => setFilter(toggleRating(filter, 'difficulty', d))}>
                {DIFFICULTY_LABELS[d].label}
              </ToggleChip>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0" data-testid="filter-time">
          <legend className="mb-2 text-base font-semibold">זמן כולל (הכנה ובישול)</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {TIME_BUCKETS.map((b) => (
              <ToggleChip key={b} pressed={filter.time.includes(b)} onClick={() => setFilter(toggleRating(filter, 'time', b))}>
                {TIME_BUCKET_LABELS[b]}
              </ToggleChip>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0" data-testid="filter-kids">
          <legend className="mb-2 text-base font-semibold">ילדים</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            <ToggleChip pressed={filter.kidsCanHelp} onClick={() => setFilter({ ...filter, kidsCanHelp: !filter.kidsCanHelp })} icon={<Baby aria-hidden="true" className="size-5 shrink-0" />}>
              ילדים יכולים לעזור
            </ToggleChip>
          </div>
        </fieldset>
        <fieldset className="min-w-0" data-testid="filter-spice">
          <legend className="mb-2 text-base font-semibold">חריפות</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {SPICE_LEVELS.map((sp) => (
              <ToggleChip key={sp} pressed={filter.spice.includes(sp)} onClick={() => setFilter(toggleRating(filter, 'spice', sp))}>
                {SPICE_LABELS[sp]}
              </ToggleChip>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0" data-testid="filter-allergens">
          <legend className="mb-2 text-base font-semibold">ללא אלרגן</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {ALLERGENS.map((a) => (
              <ToggleChip key={a} pressed={filter.withoutAllergens.includes(a)} onClick={() => setFilter(toggleRating(filter, 'withoutAllergens', a))}>
                {ALLERGEN_LABELS[a]}
              </ToggleChip>
            ))}
          </div>
          {filter.withoutAllergens.length > 0 && (
            <p data-testid="filter-allergens-note" className="mt-1.5 text-sm text-ink-muted">
              ה-AI עלול לטעות, בדקו אלרגנים בעצמכם. מתכונים בלי מדדי אלרגנים, או עם מדדים שלא מעודכנים, לא מוצגים, כי לא ידוע מה יש בהם.
            </p>
          )}
        </fieldset>
        {(filter.difficulty.length > 0 || filter.kidsCanHelp || filter.spice.length > 0) && (
          <p data-testid="filter-ratings-note" className="text-sm text-ink-muted">
            מתכונים שעדיין אין להם מדדים לא יופיעו בסינון הזה.
          </p>
        )}
        {count > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <Button onClick={() => setFilter({ ...EMPTY_FILTER, favoritesOnly: filter.favoritesOnly })} className="self-start">
              <X aria-hidden="true" className="size-5" />
              ניקוי הסינון
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function FamilyHomePage({
  user = null,
  family,
  role,
  recipes,
  options,
  favorites = null,
}: {
  /** Item 6: needed to send recipes to another book (the action is left out without it). */
  user?: User | null;
  family: Family;
  role: Role;
  recipes: Live<Recipe[]>;
  options: Live<OptionLists>;
  /** My favourite recipe ids, or null while they are not (or cannot be) loaded: the chip is then left out. */
  favorites?: readonly string[] | null;
}) {
  const [filter, setFilter] = useState<RecipeFilter>(EMPTY_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sendOpen, setSendOpen] = useState(false);
  const online = useOnline();
  const canEdit = (role === 'owner' || role === 'editor') && online;
  const filterCount = activeFilterCount(filter);

  // Local search over the cached recipes (no Firestore reads): title, ingredients, story,
  // fromPerson and category labels, looked up by ID. UX D4: rebuilt only when the recipes' ids,
  // versions or update times, or the tag labels, actually change, not on every listener callback.
  const liveList = useMemo(() => (recipes.status === 'ready' ? recipes.data.filter((r) => !r.deletedAt) : []), [recipes]);

  useEffect(() => {
    if (recipes.status !== 'ready' || !favorites || favorites.length === 0) return;
    void requestPersistentStorage();
    prefetchFavoritePhotos(recipes.data, favorites, photoConfig?.cloudName ?? null);
  }, [recipes, favorites]);
  const [indexCache] = useState(createIndexCache);
  const index = useMemo(() => indexCache.get(liveList, options.status === 'ready' ? options.data : null), [indexCache, liveList, options]);
  // The input stays immediate; the filtering below follows the deferred query, so a keystroke never
  // waits for the list to re-render.
  const deferredQuery = useDeferredValue(query);
  const hits = useMemo(() => (index && deferredQuery.trim() ? index.search(deferredQuery) : null), [index, deferredQuery]);
  // The highlight terms are the same array for the same words, so tiles whose recipe did not change
  // keep their props (and, being memoised, are not re-rendered) while the person types on.
  const termsKey = useMemo(() => [...new Set(hits?.flatMap((h) => h.terms) ?? [])].join(TERM_SEPARATOR), [hits]);
  const terms = useMemo(() => (termsKey ? termsKey.split(TERM_SEPARATOR) : NO_TERMS), [termsKey]);

  function body() {
    if (recipes.status === 'error') return <Notice tone="error">{dataErrorMessage(recipes.error)}</Notice>;
    if (options.status === 'error') return <Notice tone="error">{dataErrorMessage(options.error)}</Notice>;
    if (recipes.status === 'loading' || options.status === 'loading') return <ListSkeleton />;
    const live = recipes.data.filter((r) => !r.deletedAt);
    if (!live.length) {
      return (
        <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-dashed border-line p-6">
          <h2 className="text-2xl font-bold">עדיין אין מתכונים בספר</h2>
          <p className="text-ink-muted">{canEdit ? 'התחילו עם המתכון שכולם מבקשים בכל ארוחה משפחתית.' : 'כשמישהו במשפחה יוסיף מתכון, הוא יופיע כאן.'}</p>
          {canEdit && (
            // UX B4: the first recipe is one tap away, on a phone too (the bottom bar's "+" is easy to miss).
            <div className="flex min-w-0 flex-wrap gap-3">
              <a href="#/recipe/new" className={linkPrimary}>
                <Plus aria-hidden="true" className="size-5 shrink-0" />
                הוסיפו מתכון ראשון
              </a>
              {photoConfig && (
                <a href="#/import" className={linkBtn}>
                  <Sparkles aria-hidden="true" className="size-5 shrink-0" />
                  ייבוא מקישור או מצילום
                </a>
              )}
            </div>
          )}
        </div>
      );
    }
    const filtered = filterRecipes(live, filter, {
      occasions: options.data.occasion,
      kitniyotOnPassover: family.kitniyotOnPassover ?? false,
      favorites: favorites ?? [],
    });
    // Search narrows the axis filters' result and orders it by relevance.
    const rank = hits ? new Map(hits.map((h, i) => [h.id, i])) : null;
    const shown = rank ? filtered.filter((r) => rank.has(r.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)) : filtered.sort(byNewest);
    const showRecentStrip = !query.trim() && !hasActiveFilter(filter) && (live.length >= 3 || live.some((r) => Boolean(r.coverImageId)));
    const recentRecipes = showRecentStrip ? [...live].sort(byNewest).slice(0, 4) : [];
    return (
      <div className="flex min-w-0 flex-col gap-3 sm:gap-6">
        {/* The holiday card and the Friday greeting are for browsing: out of the way while searching or filtering. */}
        {!deferredQuery.trim() && !hasActiveFilter(filter) && <OccasionWidget recipes={live} options={options.data} kitniyotOk={family.kitniyotOnPassover ?? false} canEdit={canEdit} />}
        {recentRecipes.length > 0 && (
          <section aria-label="נוספו ועודכנו לאחרונה" data-testid="recent-recipes-strip" className="flex min-w-0 flex-col gap-2">
            <h2 className="flex min-w-0 items-center gap-1.5 text-base font-bold text-ink-muted">
              <Sparkles aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <span>נוספו ועודכנו לאחרונה</span>
            </h2>
            <div data-scroll-row className="flex min-w-0 gap-3 overflow-x-auto pb-1">
              {recentRecipes.map((r) => {
                const hasPhoto = Boolean(r.coverImageId && photoConfig);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      window.location.hash = `#/recipe/${r.id}`;
                    }}
                    className="flex min-h-11 w-56 max-w-[75vw] shrink-0 cursor-pointer items-center gap-3 rounded-2xl border border-line bg-surface p-2.5 text-start text-ink shadow-card transition-colors hover:border-accent sm:w-60"
                  >
                    {hasPhoto ? (
                      <div className="size-12 shrink-0 overflow-hidden rounded-xl">
                        <CloudImage publicId={r.coverImageId} alt="" aspect={[1, 1]} widths={LIST_WIDTHS} sizes="48px" />
                      </div>
                    ) : (
                      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-sunken text-ink-muted" aria-hidden="true">
                        <CookingPot className="size-5" strokeWidth={1.5} />
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="w-fit rounded-full bg-sunken px-2 py-0.5 text-xs font-semibold text-accent-strong">
                        {recentBadge(r)}
                      </span>
                      <span data-clamp className="line-clamp-2 text-sm font-bold break-words text-ink">
                        <bdi>{r.title || 'ללא שם'}</bdi>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p role="status" className="min-w-0 text-base text-ink-muted">
            {shown.length === live.length ? `${live.length} מתכונים בספר` : `נמצאו ${shown.length} מתוך ${live.length} מתכונים`}
          </p>
          {/* Also while it is on and the favourites went away (offline, an error): it can always be turned off. */}
          {(favorites || filter.favoritesOnly) && (
            <ToggleChip pressed={filter.favoritesOnly} onClick={() => setFilter({ ...filter, favoritesOnly: !filter.favoritesOnly })} icon={<Heart aria-hidden="true" className="size-5 shrink-0" />}>
              מועדפים
            </ToggleChip>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="text-lg">{filter.favoritesOnly && !favorites?.length ? 'עדיין לא סימנתם מועדפים. אפשר לסמן מתכון כמועדף בעמוד שלו.' : hits ? 'לא מצאנו מתכון שמתאים לחיפוש ולסינונים. נסו מילה אחרת או הסירו סינון.' : 'אין מתכונים שמתאימים לכל הסינונים. נסו להסיר אחד מהם.'}</p>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3 sm:gap-6" aria-label="רשימת מתכונים">
            {shown.map((r, i) => (
              <li key={r.id} className={`flex min-w-0 ${i >= FIRST_SCREEN_TILES ? 'tile-lazy' : ''}`}>
                <RecipeTile recipe={r} options={options.data} terms={terms} />
              </li>
            ))}
          </ul>
        )}
        {sendOpen && user && canEdit && (
          <Suspense fallback={null}>
            <SendDialog
              user={user}
              familyId={family.id}
              candidates={shown}
              options={options.data}
              heading={shown.length === live.length ? 'המתכונים בספר' : 'המתכונים שמוצגים לפי החיפוש והסינון'}
              onClose={() => setSendOpen(false)}
            />
          </Suspense>
        )}
      </div>
    );
  }

  const showSearchAndFilter = recipes.status === 'ready' && options.status === 'ready' && liveList.length > 0;

  // B2 (review): below sm only the search row sticks. The block stays one sticky element, with a
  // negative top equal to the header above the search row (title, role, actions), so that part
  // scrolls away and the search row stops at the top. The header's height follows the text size, so
  // it is measured and set as a CSS variable on the block (CSSOM, not an inline style: CSP).
  const headRef = useRef<HTMLElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const head = headRef.current;
    const block = blockRef.current;
    if (!head || !block || typeof ResizeObserver !== 'function') return;
    const set = () => block.style.setProperty('--home-head-h', `${Math.ceil(head.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(head);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-3 sm:gap-6">
      <div
        ref={blockRef}
        data-overlay
        data-testid="home-head"
        className={`z-20 flex min-w-0 flex-col gap-2 border-b border-line bg-paper/95 py-2 backdrop-blur-sm sm:gap-4 sm:py-3 ${
          // Nothing to stick to on a phone without a search row (an empty or loading book).
          showSearchAndFilter ? 'sticky top-0 max-sm:top-[calc(-1*var(--home-head-h,0px)_-_0.5rem)]' : 'sticky top-0 max-sm:static'
        }`}
      >
        <header ref={headRef} className="flex min-w-0 flex-col gap-2 sm:gap-3">
          {/* B2: on a phone the role sits under the name (muted, small), so the title row is two short lines, not a wrapping one. */}
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-2">
            <h1 className="font-display text-3xl font-black break-words sm:text-4xl">{family.name}</h1>
            <p className="text-sm text-ink-muted sm:text-base">
              התפקיד שלך: <span className="font-semibold text-ink">{ROLE_LABELS[role]}</span>
            </p>
          </div>
          <ScrollRow label="פעולות בספר" testId="home-actions">
            {canEdit && (
              <a href="#/recipe/new" className={`${linkPrimary} ${phoneBar}`}>
                <Plus aria-hidden="true" className="size-5 shrink-0" />
                מתכון חדש
              </a>
            )}
            {canEdit && photoConfig && (
              <a href="#/import" className={linkBtn}>
                <Sparkles aria-hidden="true" className="size-5 shrink-0" />
                ייבוא מתכון
              </a>
            )}
            {photoConfig && (
              <a href="#/advisor" className={`${linkBtn} ${phoneBar}`}>
                <MessageCircleQuestion aria-hidden="true" className="size-5 shrink-0" />
                יועץ
              </a>
            )}
            <a href="#/shopping" className={`${linkBtn} ${phoneBar}`}>
              <ShoppingCart aria-hidden="true" className="size-5 shrink-0" />
              רשימת קניות
            </a>
            <a href="#/planner" className={`${linkBtn} ${phoneBar}`}>
              <CalendarDays aria-hidden="true" className="size-5 shrink-0" />
              תכנון שבועי
            </a>
            {canEdit && user && liveList.length > 0 && (
              <button type="button" onClick={() => setSendOpen(true)} className={linkBtn}>
                <Send aria-hidden="true" className="size-5 shrink-0" />
                שליחה לספר אחר
              </button>
            )}
            <a href="#/book" className={linkBtn}>
              <BookOpenText aria-hidden="true" className="size-5 shrink-0" />
              ספר להדפסה
            </a>
            <a href="#/categories" className={linkBtn}>
              <Tags aria-hidden="true" className="size-5 shrink-0" />
              {canEdit ? 'ניהול קטגוריות' : 'קטגוריות'}
            </a>
            <a href="#/trash" className={linkBtn}>
              <Trash2 aria-hidden="true" className="size-5 shrink-0" />
              סל המחזור
            </a>
            <a href="#/family" className={linkBtn}>
              <Settings aria-hidden="true" className="size-5 shrink-0" />
              {role === 'owner' ? 'ניהול המשפחה' : 'חברי המשפחה'}
            </a>
          </ScrollRow>
        </header>

        {showSearchAndFilter && options.status === 'ready' && (
          <div className="relative flex min-w-0 items-center gap-2">
            <div role="search" className="min-w-0 flex-1">
              <input
                type="search"
                aria-label="חיפוש במתכונים (שם, רכיב, סיפור או קטגוריה)"
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="חיפוש: שם, רכיב, קטגוריה…"
                className="h-11 min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink placeholder:text-ink-muted"
              />
            </div>
            <button
              type="button"
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen((o) => !o)}
              className={`inline-flex h-11 min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-base font-bold ${
                filterCount > 0
                  ? 'border-accent bg-accent text-on-accent'
                  : 'border-line bg-surface text-ink hover:border-accent'
              }`}
            >
              <Filter aria-hidden="true" className="size-5 shrink-0" />
              <span>סינון{filterCount > 0 ? ` (${filterCount})` : ''}</span>
            </button>
            {filterOpen && (
              <FilterPopover
                filter={filter}
                setFilter={setFilter}
                options={options.data}
                onClose={() => setFilterOpen(false)}
              />
            )}
          </div>
        )}
      </div>

      {!canEdit && (
        <Notice>
          <span className="inline-flex items-center gap-2">
            <Eye aria-hidden="true" className="size-5 shrink-0" />
            יש לך הרשאת צפייה בספר הזה. כדי להוסיף או לערוך מתכונים, בקשו ממנהל הספר הרשאת עריכה.
          </span>
        </Notice>
      )}

      {body()}
    </div>
  );
}
