import type { User } from 'firebase/auth';
import { ArrowRight, CalendarPlus, ChefHat, LayoutTemplate, MessageCircleQuestion, Pencil, Printer, RotateCcw, Share2, ShoppingCart, Trash2 } from 'lucide-react';
import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { lazyWithReload } from '../pwa/lazyWithReload';
import { dataErrorMessage } from '../auth/errors';
import { OverflowMenu } from '../components/OverflowMenu';
import { Button, Notice } from '../components/ui';
import { RecipeLayoutView } from '../layout/RecipeLayoutView';
import { defaultLayout } from '../model/layout';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { forceNavigate } from '../router';
import { AddToPlanDialog } from '../planner/AddToPlanDialog';
import { confirmedRecipe, restoreRecipe, saveRecipeRatings, trashRecipe } from '../recipes/api';
import { deleteOnce, deleteWhenSettled, focusAfterDelete } from '../recipes/deleteWithUndo';
import { NutritionCard } from '../recipes/NutritionCard';
import { ClarityPanel } from '../recipes/ClarityPanel';
import { RecipeBadges } from '../recipes/RecipeBadges';
import { requestProfile } from '../recipes/profileRecompute';
import { canRecompute, requestNutrition } from '../recipes/recompute';
import { useRecomputeNutrition } from '../recipes/useRecomputeNutrition';
import { useRecomputeProfile } from '../recipes/useRecomputeProfile';
import { ImportError } from '../import/api';
import { idToken, photoConfig } from '../images/config';
import { useOnline } from '../pwa/online';
import { formatRecipeForWhatsApp, openRecipeWhatsAppShare } from '../recipes/shareRecipe';
import { ClickToLoadEmbed, OriginalText, SourceCredit } from '../import/SourcePanel';
import { viewOfSource } from '../import/sourceView';
import { VersionsPanel } from '../versions/VersionsPanel';
import type { Favorites } from '../community/api';
import { FavoriteButton, RecipeCommunity } from '../community/RecipeCommunity';
import { RecipeStars } from '../stars/RecipeStars';

// Lazy: the sheet brings the advisor's schema (Zod), which stays out of the recipe page's chunk.
const AskRecipeSheet = lazyWithReload(() => import('../advisor/AskRecipeSheet'));

/**
 * An in-page link. The app routes by hash, so a plain `#section` href would leave the recipe page:
 * the click scrolls (and moves focus to) the heading instead and keeps the route.
 */
function JumpLink({ targetId, children }: { targetId: string; children: string }) {
  return (
    <a
      href={`#${targetId}`}
      onClick={(e) => {
        // Always cancel the navigation: with hash routing a `#section` href would otherwise leave the
        // recipe page (also when the section is not on the page).
        e.preventDefault();
        const target = document.getElementById(targetId);
        if (!target) return;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }}
      className="inline-flex min-h-11 items-center font-semibold text-accent-strong underline"
    >
      {children}
    </a>
  );
}

export function RecipeViewPage({
  user,
  familyId,
  recipe,
  options,
  canEdit,
  related = [],
  community,
}: {
  user: User;
  familyId: string;
  recipe: Recipe;
  options: OptionLists;
  canEdit: boolean;
  /** The family's recipes, to show versions (Phase 6): its original and versions made from it. */
  related?: readonly Recipe[];
  /** Phase 7: "הכנתי את זה", comments and my favourites (not for recipes in the trash). */
  community?: { myName: string; isOwner: boolean; favorites: Favorites };
}) {
  const parent = recipe.parentRecipeId ? related.find((r) => r.id === recipe.parentRecipeId && !r.deletedAt) : undefined;
  const versions = related.filter((r) => r.parentRecipeId === recipe.id && !r.deletedAt);
  const [busy, setBusy] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inTrash = recipe.deletedAt !== null;
  // "חשב מחדש": only for people who can save, on a live recipe, where the Worker exists. The save is the
  // recipe's normal one (a new version by an editor), so the Rules decide who may.
  const online = useOnline();
  const recompute = useRecomputeNutrition({
    enabled: canRecompute({ canEdit, inTrash, workerConfigured: photoConfig !== null }),
    online,
    familyId,
    recipe,
    units: options.unit,
    deps: {
      call: (req) => (photoConfig ? requestNutrition({ workerUrl: photoConfig.workerUrl, getToken: idToken }, req) : Promise.reject(new ImportError('ai_unavailable', 503, 'no worker'))),
      // A ratings-only write (the rules' budget: a full save with the nutrition extras may not fit).
      save: (r, nutrition) => saveRecipeRatings(user, familyId, r, { nutrition }, r.version),
    },
  });
  // "חישוב מדדים": the AI's ratings (difficulty, allergens, waiting…), saved as a ratings-only write too.
  const recomputeRatings = useRecomputeProfile({
    enabled: canRecompute({ canEdit, inTrash, workerConfigured: photoConfig !== null }),
    online,
    familyId,
    recipe,
    units: options.unit,
    deps: {
      call: (req) => (photoConfig ? requestProfile({ workerUrl: photoConfig.workerUrl, getToken: idToken }, req) : Promise.reject(new ImportError('ai_unavailable', 503, 'no worker'))),
      save: (r, profile) => saveRecipeRatings(user, familyId, r, { profile }, r.version),
    },
  });
  // Imported recipes always show their creator credit (PLAN.md §13ב).
  const source = viewOfSource(recipe.source);
  const imported = recipe.source.kind !== 'manual' || !!recipe.source.originalText;

  // Scroll to the top / main heading of the recipe whenever entering a recipe (prevents phone scroll position carrying over from the recipe list).
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [recipe.id]);

  async function run(action: () => Promise<void>, after?: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (after) window.location.hash = after;
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  /**
   * UX C3: no confirm step (see recipes/deleteWithUndo.ts). The trash write made version + 1; the
   * undo builds on that one, because the rules need exactly the next version.
   */
  const deleting = useRef(false);
  function deleteNow() {
    // Chosen from the keyboard (the menu item shows a focus ring): the undo bar gets the focus afterwards (L3).
    let viaKeyboard = false;
    try {
      viaKeyboard = document.activeElement?.matches(':focus-visible') ?? false;
    } catch {
      /* no :focus-visible: treated as a pointer */
    }
    // A recipe created a moment ago waits for the server's confirmation first ("מוחקים…"); see deleteWhenSettled.
    // A second press during that wait does nothing (deleteOnce).
    void deleteOnce(deleting, () => deleteWhenSettled({
      recipe,
      waitForServer: () => confirmedRecipe(familyId, recipe.id),
      stillHere: () => {
        const h = window.location.hash;
        return h === `#/recipe/${recipe.id}` || h.startsWith(`#/recipe/${recipe.id}?`);
      },
      steps: (gone) => ({
        trash: () => trashRecipe(user, familyId, gone),
        restore: () => restoreRecipe(user, familyId, { ...gone, title: gone.title.trim() ? gone.title : 'ללא שם', version: gone.version + 1, deletedAt: new Date(), deletedBy: user.uid }),
        navigate: () => {
          forceNavigate('#/');
          focusAfterDelete(viaKeyboard);
        },
      }),
    }));
  }

  // In-page links to the two sections, only when the section is shown (not hidden, not empty).
  const layout = recipe.layout ?? defaultLayout();
  const blockShown = (type: 'ingredients' | 'steps') => layout.blocks.some((b) => b.type === type && !b.hidden);
  const hasIngredientsBlock = blockShown('ingredients') && recipe.ingredientGroups.some((g) => g.items.length > 0);
  const hasStepsBlock = blockShown('steps') && recipe.steps.length > 0;
  const pill = 'inline-flex min-h-11 items-center gap-2 rounded-full border px-5 font-semibold no-underline';
  const actionsFor = (cookServings: number | null) => (
    <>
      {!inTrash && <RecipeBadges recipe={recipe} factor={cookServings !== null && recipe.servings ? cookServings / recipe.servings : 1} {...(recomputeRatings ? { recompute: recomputeRatings } : {})} />}
      {!inTrash && canEdit && <ClarityPanel clarity={recipe.profile?.clarity} />}
      {!inTrash && (
        <div className="flex min-w-0 flex-wrap gap-3" data-print-hide data-testid="recipe-actions">
          {recipe.steps.length > 0 && (
            <a href={`#/recipe/${recipe.id}/cook${cookServings !== null && cookServings >= 1 && cookServings <= 200 ? `?s=${cookServings}` : ''}`} className={`${pill} w-fit border-accent bg-accent text-on-accent hover:bg-accent-strong`}>
              <ChefHat aria-hidden="true" className="size-5 shrink-0" />
              מצב בישול
            </a>
          )}
          {recipe.ingredientGroups.some((g) => g.items.length > 0) && (
            <a href={`#/shopping/add/${recipe.id}`} className={`${pill} w-fit border-line bg-surface text-ink hover:border-accent`}>
              <ShoppingCart aria-hidden="true" className="size-5 shrink-0" />
              לרשימת הקניות
            </a>
          )}
          <button
            type="button"
            onClick={() => {
              const url = `${window.location.origin}/#/recipe/${recipe.id}`;
              openRecipeWhatsAppShare(formatRecipeForWhatsApp(recipe, options, cookServings, url));
            }}
            className={`${pill} w-fit cursor-pointer border-line bg-surface text-ink hover:border-accent`}
            data-testid="share-recipe-whatsapp"
          >
            <Share2 aria-hidden="true" className="size-5 shrink-0" />
            שיתוף ב-WhatsApp
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className={`${pill} w-fit cursor-pointer border-line bg-surface text-ink hover:border-accent`}
            data-testid="print-recipe-btn"
          >
            <Printer aria-hidden="true" className="size-5 shrink-0" />
            הדפסה / PDF
          </button>
          {photoConfig !== null && (
            // "שאל על המתכון": every member, viewers too; needs the network.
            <button
              type="button"
              onClick={() => setAskOpen(true)}
              disabled={!online}
              title={online ? undefined : 'צריך חיבור לרשת'}
              className={`${pill} w-fit cursor-pointer border-line bg-surface text-ink hover:border-accent disabled:cursor-not-allowed disabled:opacity-60`}
              data-testid="ask-recipe-btn"
            >
              <MessageCircleQuestion aria-hidden="true" className="size-5 shrink-0" />
              שאל על המתכון
            </button>
          )}
        </div>
      )}
      {recipe.fromPerson && (
        <p className="text-lg break-words text-ink-muted">
          המתכון של <bdi className="font-semibold text-ink">{recipe.fromPerson}</bdi>
        </p>
      )}
      {imported && <SourceCredit source={source} />}
      {recipe.source.kind === 'ai-generated' && (
        // 1113b item 4: a recipe the advisor wrote and a person approved.
        <p className="break-words text-ink-muted" data-testid="ai-generated-credit">
          מקור: נוצר בעזרת AI ונבדק לפני השמירה. כדאי לבדוק טמפרטורות, זמנים ואלרגנים לפני שמבשלים.
        </p>
      )}
      {parent && (
        <p className="break-words" data-testid="version-of">
          גרסה של{' '}
          <a href={`#/recipe/${parent.id}`} className="font-semibold text-accent-strong underline">
            {parent.title}
          </a>
        </p>
      )}
      {versions.length > 0 && (
        <p className="break-words" data-print-hide>
          <JumpLink targetId="versions-h">{versions.length === 1 ? 'יש גרסה נוספת' : `יש ${versions.length} גרסאות נוספות`}</JumpLink>
        </p>
      )}
      {(hasIngredientsBlock || hasStepsBlock) && (
        <nav aria-label="קפיצה בעמוד" className="flex min-w-0 flex-wrap gap-x-5" data-print-hide>
          {hasIngredientsBlock && <JumpLink targetId="recipe-ingredients-h">לרכיבים</JumpLink>}
          {hasStepsBlock && <JumpLink targetId="recipe-steps-h">להכנה</JumpLink>}
        </nav>
      )}
      <NutritionCard recipe={recipe} options={options} currentServings={cookServings ?? recipe.servings} {...(recompute ? { recompute } : {})} />
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
  // UX C5: cook mode starts from the servings chosen on this page (only when they differ from the recipe's own).
  const actions = (servings: number) => actionsFor(recipe.servings !== null && servings !== recipe.servings ? servings : null);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="relative flex min-w-0 flex-wrap items-start justify-between gap-3" data-print-hide>
        <a href={inTrash ? '#/trash' : '#/'} className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
          <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
          {inTrash ? 'חזרה לסל המחזור' : 'חזרה לספר'}
        </a>
        <div className="flex min-w-0 items-center gap-2">
          {community && !inTrash && <FavoriteButton familyId={familyId} uid={user.uid} recipeId={recipe.id} recipeTitle={recipe.title} favorites={community.favorites} />}
          {canEdit && !inTrash && (
            <OverflowMenu
              label="פעולות נוספות"
              entries={[
                { key: 'edit', label: 'עריכה', href: `#/recipe/${recipe.id}/edit`, icon: <Pencil aria-hidden="true" className="size-5 shrink-0" /> },
                { key: 'layout', label: 'עריכת עמוד', href: `#/recipe/${recipe.id}/layout`, icon: <LayoutTemplate aria-hidden="true" className="size-5 shrink-0" /> },
                { key: 'plan', label: 'הוספה לתכנון השבועי', onSelect: () => setPlanOpen(true), icon: <CalendarPlus aria-hidden="true" className="size-5 shrink-0" /> },
                { key: 'delete', label: 'מחיקה', onSelect: deleteNow, tone: 'danger', icon: <Trash2 aria-hidden="true" className="size-5 shrink-0" /> },
              ]}
            />
          )}
        </div>
      </div>

      {inTrash && (
        <Notice>
          המתכון הזה בסל המחזור.
          {canEdit && (
            <Button className="ms-3" disabled={busy} onClick={() => void run(() => restoreRecipe(user, familyId, recipe))}>
              <RotateCcw aria-hidden="true" className="size-5" />
              שחזור
            </Button>
          )}
        </Notice>
      )}

      <RecipeLayoutView recipe={recipe} options={options} layout={layout} actions={actions} headingIdPrefix="recipe" />

      {askOpen && !inTrash && (
        <Suspense fallback={null}>
          <AskRecipeSheet familyId={familyId} recipe={recipe} options={options} online={online} onClose={() => setAskOpen(false)} />
        </Suspense>
      )}

      {planOpen && <AddToPlanDialog user={user} familyId={familyId} recipeId={recipe.id} meals={options.meal} onClose={() => setPlanOpen(false)} />}

      {!inTrash && <RecipeStars key={`s-${recipe.id}`} uid={user.uid} familyId={familyId} recipeId={recipe.id} />}

      {community && !inTrash && (
        <RecipeCommunity key={`c-${recipe.id}`} user={user} familyId={familyId} recipeId={recipe.id} recipeTitle={recipe.title} myName={community.myName} isOwner={community.isOwner} />
      )}

      <VersionsPanel key={recipe.id} user={user} familyId={familyId} recipe={recipe} related={related} options={options} canEdit={canEdit} />

      {imported && (source.url || source.originalText) && (
        <section aria-labelledby="source-h" data-print-hide className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card" data-testid="recipe-source">
          <h2 id="source-h" className="text-2xl font-bold">
            המקור
          </h2>
          {source.url && <ClickToLoadEmbed url={source.url} platform={source.platform} />}
          <OriginalText text={source.originalText} />
        </section>
      )}
    </div>
  );
}
