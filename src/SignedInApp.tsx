import type { User } from 'firebase/auth';
import { Suspense, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { dataErrorMessage } from './auth/errors';
import { peekReturnTo, takeReturnTo } from './auth/service';
import { BottomNav } from './components/BottomNav';
import { ListSkeleton, Loading, NotFound, ViewerOnly } from './components/states';
import { Button, Notice, SelectField } from './components/ui';
import { useFavorites } from './community/api';
import { selectFamily, type Family, type Member } from './families/api';
import { useLeavePageOfOldBook } from './families/bookSwitch';
import { useFamilies, useIsCreator, useMyMemberships } from './families/hooks';
import { ConsentGate } from './legal/ConsentGate';
import { needsLegalAcceptance } from './legal/content';
import { useOptions } from './options/hooks';
import { photoConfig } from './images/config';
import { FamilyHomePage } from './pages/FamilyHomePage';
import { FamilySettingsPage } from './pages/FamilySettingsPage';
import { BackfillSection } from './recipes/BackfillSection';
import { BookInvitePage } from './pages/BookInvitePage';
import { InvitePage } from './pages/InvitePage';
import { NewFamilyPage, NoFamilyPage } from './pages/NoFamilyPage';
import { FamilyMenuButton, FamilyMenuPanel } from './families/FamilyMenu';
import { RecipeViewPage } from './pages/RecipeViewPage';
import { ShabbatMenuPage } from './pages/ShabbatMenuPage';
import { TrashPage } from './pages/TrashPage';
import { useProfileSync } from './prefs/profile';
import { useProfile } from './prefs/profileStore';
import { lazyWithReload } from './pwa/lazyWithReload';
import { useOnline } from './pwa/online';
import { useRecipes } from './recipes/hooks';
import type { Route } from './router';
import { useTransferInbox } from './transfers/hooks';
import { TransfersBanner } from './transfers/TransferPanels';

// Everything that needs Firestore. Loaded after sign-in (and for invite links), so the initial
// bundle stays small (PLAN.md §8). Editors and the category manager are further lazy chunks.
const RecipeEditorPage = lazyWithReload(() => import('./pages/RecipeEditorPage').then((m) => ({ default: m.RecipeEditorPage })));
const CategoriesPage = lazyWithReload(() => import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })));
const PageEditorPage = lazyWithReload(() => import('./pages/PageEditorPage').then((m) => ({ default: m.PageEditorPage })));
const ImportPage = lazyWithReload(() => import('./pages/ImportPage').then((m) => ({ default: m.ImportPage })));
const CookModePage = lazyWithReload(() => import('./pages/CookModePage').then((m) => ({ default: m.CookModePage })));
const ShoppingPage = lazyWithReload(() => import('./pages/ShoppingPage').then((m) => ({ default: m.ShoppingPage })));
const AdvisorPage = lazyWithReload(() => import('./pages/AdvisorPage').then((m) => ({ default: m.AdvisorPage })));
const AccountPage = lazyWithReload(() => import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })));
const UsagePage = lazyWithReload(() => import('./pages/UsagePage').then((m) => ({ default: m.UsagePage })));
const BookPage = lazyWithReload(() => import('./pages/BookPage').then((m) => ({ default: m.BookPage })));
const PlannerPage = lazyWithReload(() => import('./pages/PlannerPage').then((m) => ({ default: m.PlannerPage })));
// Item 6: the receiving side's dialog (Zod for re-validating what another family sent).
const InboxDialog = lazyWithReload(() => import('./transfers/InboxDialog').then((m) => ({ default: m.InboxDialog })));

interface FamilyState {
  memberships: Member[] | null;
  families: Family[] | null;
  current: { family: Family; member: Member } | null;
  error: boolean;
  retry: () => void;
}

function useFamilyState(user: User | null, lastFamilyId: string | null | undefined): FamilyState {
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((n) => n + 1);
  const memberships = useMyMemberships(user?.uid ?? null);
  const ids = memberships.status === 'ready' ? memberships.data.map((m) => m.familyId).sort() : [];
  const families = useFamilies(ids, attempt);
  const error = memberships.status === 'error' || families.status === 'error';
  if (!user || memberships.status !== 'ready') return { memberships: null, families: null, current: null, error, retry };
  if (families.status !== 'ready') return { memberships: memberships.data, families: null, current: null, error, retry };
  const list = families.data;
  const family = list.find((f) => f.id === lastFamilyId) ?? list[0];
  const member = family && memberships.data.find((m) => m.familyId === family.id);
  return { memberships: memberships.data, families: list, current: family && member ? { family, member } : null, error, retry };
}

export default function SignedInApp({
  user,
  route,
  switcherSlot,
  familyPanelSlot = null,
}: {
  user: User | null;
  route: Route;
  switcherSlot: HTMLElement | null;
  familyPanelSlot?: HTMLElement | null;
}) {
  const [menu, setMenu] = useState<{ open: boolean; hash: string }>({ open: false, hash: '' });
  const menuId = useId();
  useProfileSync(user?.uid ?? null);
  const online = useOnline();
  const profile = useProfile(user?.uid ?? null);
  const fam = useFamilyState(user, profile?.lastFamilyId);
  const isCreator = useIsCreator(user?.email ?? null);
  const currentFamilyId = fam.current?.family.id ?? null;
  useLeavePageOfOldBook(currentFamilyId, route.name);
  const recipes = useRecipes(currentFamilyId);
  const options = useOptions(currentFamilyId, fam.current ? fam.current.member.role !== 'viewer' && online : false);
  const favorites = useFavorites(currentFamilyId, user?.uid ?? null);
  // Item 6: recipes other families sent (owners and editors of the open book; owners for their address).
  const inbox = useTransferInbox(user, fam.memberships, fam.current?.member ?? null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [joiningFamilyId, setJoiningFamilyId] = useState<string | null>(null);
  const ownedBooks = (fam.families ?? []).filter((f) => fam.memberships?.some((m) => m.familyId === f.id && m.role === 'owner'));

  if (joiningFamilyId && fam.current?.family.id === joiningFamilyId) {
    setJoiningFamilyId(null);
  }

  // If Google OAuth redirect or an in-app browser (e.g. WhatsApp on iOS) stripped the `#/invite/...`
  // hash during sign-in, restore it as soon as the user is signed in and past the consent gate.
  const pendingReturn = user && route.name === 'home' ? peekReturnTo() : null;
  useEffect(() => {
    if (!user || route.name !== 'home') return;
    const saved = takeReturnTo();
    if (saved && (saved.startsWith('#/invite/') || saved.startsWith('#/book-invite/'))) {
      window.location.hash = saved;
    }
  }, [user, route.name]);

  // 1113b item 3: the family menu, for everyone signed in with their families loaded. It closes
  // when the route changes (adjusting state during render, no effect).
  const routeKey = JSON.stringify(route);
  if (menu.open && menu.hash !== routeKey) setMenu({ open: false, hash: routeKey });
  const menuReady = Boolean(user && fam.families && fam.memberships);
  const menuButton = menuReady ? <FamilyMenuButton open={menu.open} onToggle={() => setMenu({ open: !menu.open, hash: routeKey })} panelId={menuId} badge={inbox.count} /> : null;
  const menuPanel =
    menuReady && menu.open ? (
      <FamilyMenuPanel
        panelId={menuId}
        family={fam.current?.family ?? null}
        role={fam.current?.member.role ?? null}
        familyCount={fam.families?.length ?? 0}
        canCreate={isCreator}
        onClose={() => setMenu({ open: false, hash: routeKey })}
        transfers={{ count: inbox.count, onOpen: () => setInboxOpen(true) }}
      />
    ) : null;

  // UX B1: the phone's bottom bar, for someone signed in with a book, who has accepted the current
  // terms (not behind the consent screen, the invite page or the sign-in). Which pages hide it
  // (cook mode, the editors) is decided by navItems.
  const showNav = Boolean(user && profile && !needsLegalAcceptance(profile) && !fam.error && fam.current);

  const switcher =
    user && fam.families && fam.families.length > 1 && fam.current ? (
      <div className="w-56 max-w-full min-w-0">
        <SelectField label="ספר משפחתי" value={fam.current.family.id} onChange={(e) => void selectFamily(user.uid, e.target.value)}>
          {fam.families.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </SelectField>
      </div>
    ) : null;

  function content() {
    // Phase 8a: the current terms come first, before families and invites. "My account" stays
    // reachable, so someone who won't accept new terms can still delete their data.
    if (user && route.name !== 'account') {
      if (!profile) return <Loading />;
      if (needsLegalAcceptance(profile)) return <ConsentGate uid={user.uid} previousVersion={profile.legalVersion} />;
    }
    if (route.name === 'invite') {
      return (
        <InvitePage
          user={user}
          familyId={route.familyId}
          inviteId={route.inviteId}
          memberOf={(f) => fam.memberships?.some((m) => m.familyId === f) ?? false}
          onJoined={(f) => {
            setJoiningFamilyId(f);
            fam.retry();
          }}
        />
      );
    }
    if (route.name === 'bookInvite') return <BookInvitePage user={user} inviteId={route.inviteId} />;
    if (!user || pendingReturn) return <Loading />;
    if (fam.error) {
      return (
        <div className="flex flex-col gap-4">
          <h1 className="font-display text-3xl font-bold">לא הצלחנו לטעון את הספר</h1>
          <Notice tone="error">ייתכן שאין חיבור לרשת. נסו שוב בעוד רגע.</Notice>
          <Button variant="primary" onClick={fam.retry} className="self-start">
            ניסיון נוסף
          </Button>
        </div>
      );
    }
    if (!fam.families || !fam.memberships) return <Loading />;
    // Before the family checks: deleting the account removes memberships while the page runs.
    if (route.name === 'account') {
      return (
        <Suspense fallback={<Loading />}>
          <AccountPage user={user} memberships={fam.memberships} families={fam.families} />
        </Suspense>
      );
    }
    if (route.name === 'familyNew') return <NewFamilyPage user={user} canCreate={isCreator} current={fam.current?.family.name ?? null} />;
    if (!fam.current) {
      if (joiningFamilyId) return <Loading />;
      return <NoFamilyPage user={user} canCreate={isCreator} />;
    }
    const { family, member } = fam.current;
    const canEdit = member.role !== 'viewer' && online;
    if (route.name === 'family') {
      return (
        <>
          {inbox.count > 0 && (
            <div className="mb-3 min-w-0">
              <TransfersBanner count={inbox.count} onOpen={() => setInboxOpen(true)} />
            </div>
          )}
          <FamilySettingsPage
            user={user}
            family={family}
            role={member.role}
            onFamilyChanged={fam.retry}
            canCreate={isCreator}
            {...(member.role !== 'viewer' && recipes.status === 'ready' && options.status === 'ready'
              ? { extra: <BackfillSection user={user} familyId={family.id} recipes={recipes.data.filter((r) => !r.deletedAt)} units={options.data.unit} online={online} /> }
              : {})}
          />
        </>
      );
    }
    if (route.name === 'home') {
      return (
        <>
          {inbox.count > 0 && (
            <div className="mb-3 min-w-0">
              <TransfersBanner count={inbox.count} onOpen={() => setInboxOpen(true)} />
            </div>
          )}
          <FamilyHomePage key={family.id} user={user} family={family} role={member.role} recipes={recipes} options={options} favorites={favorites.status === 'ready' ? favorites.ids : null} />
        </>
      );
    }

    // Pages below need the recipes and option lists loaded.
    if (recipes.status === 'error') return <Notice tone="error">{dataErrorMessage(recipes.error)}</Notice>;
    if (options.status === 'error') return <Notice tone="error">{dataErrorMessage(options.error)}</Notice>;
    // B4: the lists that show recipes wait behind tile-shaped placeholders, the other pages behind the plain heading.
    if (recipes.status !== 'ready' || options.status !== 'ready') return route.name === 'shopping' || route.name === 'planner' ? <ListSkeleton /> : <Loading />;
    const list = recipes.data;
    const opts = options.data;

    if (route.name === 'trash') return <TrashPage user={user} familyId={family.id} role={member.role} recipes={list} />;
    if (route.name === 'categories') {
      return (
        <Suspense fallback={<Loading />}>
          <CategoriesPage familyId={family.id} canEdit={canEdit} options={opts} recipes={list} />
        </Suspense>
      );
    }
    if (route.name === 'recipeNew') {
      if (!canEdit) return <ViewerOnly />;
      return (
        <Suspense fallback={<Loading />}>
          <RecipeEditorPage key={route.draftId ? `new-${route.draftId}` : 'new'} user={user} familyId={family.id} options={opts} live={null} knownRecipes={list} {...(route.draftId ? { draftId: route.draftId } : {})} />
        </Suspense>
      );
    }
    if (route.name === 'import') {
      if (!canEdit) return <ViewerOnly />;
      return (
        <Suspense fallback={<Loading />}>
          <ImportPage key={family.id} user={user} familyId={family.id} options={opts} recipes={list} />
        </Suspense>
      );
    }
    if (route.name === 'shopping') {
      return (
        <Suspense fallback={<ListSkeleton />}>
          <ShoppingPage key={family.id} user={user} familyId={family.id} recipes={list} options={opts} canEdit={canEdit} listId={route.listId} addRecipeId={route.addRecipeId} />
        </Suspense>
      );
    }
    if (route.name === 'advisor') {
      // Every member, viewers included: the advisor only reads. Saving a version is editors-only.
      return (
        <Suspense fallback={<Loading />}>
          <AdvisorPage key={family.id} user={user} familyId={family.id} recipes={list} options={opts} canEdit={canEdit} isOwner={member.role === 'owner'} online={online} />
        </Suspense>
      );
    }
    if (route.name === 'planner') {
      return (
        <Suspense fallback={<ListSkeleton />}>
          <PlannerPage key={family.id} user={user} familyId={family.id} recipes={list} options={opts} canEdit={canEdit} weekId={route.weekId} favorites={favorites.status === 'ready' ? favorites.ids : []} />
        </Suspense>
      );
    }
    if (route.name === 'usage') {
      if (member.role !== 'owner') return <NotFound />;
      return (
        <Suspense fallback={<Loading />}>
          <UsagePage key={family.id} familyId={family.id} recipes={list} />
        </Suspense>
      );
    }
    if (route.name === 'book') {
      return (
        <Suspense fallback={<Loading />}>
          <BookPage key={family.id} familyName={family.name} recipes={list} options={opts} favorites={favorites.status === 'ready' ? favorites.ids : []} />
        </Suspense>
      );
    }
    if (route.name === 'shabbat') return <ShabbatMenuPage recipes={list} options={opts} />;
    const recipe = 'id' in route ? list.find((r) => r.id === route.id) : undefined;
    if (!recipe) return <NotFound what="המתכון" />;
    if (route.name === 'cook') {
      return (
        <Suspense fallback={<Loading />}>
          <CookModePage
            key={`${recipe.id}:${route.servings ?? ''}`}
            recipe={recipe}
            options={opts}
            familyId={family.id}
            canAsk={photoConfig !== null && !recipe.deletedAt}
            {...(route.servings !== undefined ? { servings: route.servings } : {})}
            {...(recipe.deletedAt ? {} : { madeIt: { user, familyId: family.id, myName: member.displayName ?? '' } })}
          />
        </Suspense>
      );
    }
    if (route.name === 'layoutEdit') {
      if (!canEdit) return <ViewerOnly />;
      if (recipe.deletedAt) return <RecipeViewPage user={user} familyId={family.id} recipe={recipe} options={opts} canEdit={canEdit} related={list} />;
      return (
        <Suspense fallback={<Loading />}>
          <PageEditorPage key={recipe.id} user={user} familyId={family.id} options={opts} live={recipe} />
        </Suspense>
      );
    }
    if (route.name === 'recipeEdit') {
      if (!canEdit) return <ViewerOnly />;
      if (recipe.deletedAt) return <RecipeViewPage user={user} familyId={family.id} recipe={recipe} options={opts} canEdit={canEdit} related={list} />;
      return (
        <Suspense fallback={<Loading />}>
          <RecipeEditorPage key={recipe.id} user={user} familyId={family.id} options={opts} live={recipe} knownRecipes={list} />
        </Suspense>
      );
    }
    return (
      <RecipeViewPage
        user={user}
        familyId={family.id}
        recipe={recipe}
        options={opts}
        canEdit={canEdit}
        related={list}
        community={{ myName: member.displayName ?? '', isOwner: member.role === 'owner', favorites }}
      />
    );
  }

  return (
    <>
      {switcherSlot && (switcher || menuButton) && createPortal(
        <>
          {switcher}
          {menuButton}
        </>,
        switcherSlot,
      )}
      {menuPanel && familyPanelSlot && createPortal(menuPanel, familyPanelSlot)}
      {content()}
      {inboxOpen && user && fam.current && (
        <Suspense fallback={null}>
          <InboxDialog
            user={user}
            family={fam.current.family}
            role={fam.current.member.role}
            ownedBooks={ownedBooks}
            unclaimed={inbox.unclaimed}
            book={inbox.book}
            options={options.status === 'ready' ? options.data : null}
            onClose={() => setInboxOpen(false)}
          />
        </Suspense>
      )}
      {showNav && fam.current && <BottomNav route={route} canEdit={fam.current.member.role !== 'viewer' && online} hasAdvisor={photoConfig !== null} />}
    </>
  );
}
