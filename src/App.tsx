import { Suspense, useLayoutEffect, useState } from 'react';
import { useAuth } from './auth/AuthContext';
import { FinishSignIn } from './auth/FinishSignIn';
import { SignInPage } from './auth/SignInPage';
import { authErrorMessage, isSilentAuthError } from './auth/errors';
import { connectGoogle, hasGoogle, isEmailLinkInUrl, rememberReturnTo, signOut } from './auth/service';
import { AppHeader, type AccountInfo } from './components/AppHeader';
import { useBareChromeActive } from './components/bareChrome';
import { RecipeCard } from './components/RecipeCard';
import { RecipePage } from './components/RecipePage';
import { Loading, NotFound } from './components/states';
import { Toasts } from './components/Toasts';
import { RECIPES } from './demo/fixtures';
import { useProfile } from './prefs/profileStore';
import { useDisplayPrefs } from './prefs/useDisplayPrefs';
import { ChunkErrorBoundary, lazyWithReload } from './pwa/lazyWithReload';
import { PwaBanners } from './pwa/PwaBanners';
import { parseRoute, useHash, type Route } from './router';

// The app shell: auth, header, display prefs, demo pages and sign-in. It never imports Firestore;
// everything signed-in loads as one lazy chunk (bundle budget, PLAN.md §8).
const SignedInApp = lazyWithReload(() => import('./SignedInApp'));
// Calculators work signed out too (no data).
const CalculatorsPage = lazyWithReload(() => import('./pages/CalculatorsPage').then((m) => ({ default: m.CalculatorsPage })));
// Phase 7/8a: public, so they can be read before signing in, from the consent screen and after
// deleting an account. All texts live in src/legal/content.ts.
const LegalPage = lazyWithReload(() => import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })));
// The help page (src/help/content.ts): public too, its own small chunk.
const HelpPage = lazyWithReload(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })));

function DemoBook() {
  return (
    <>
      <h1 className="mb-2 font-display text-4xl font-black">ספר לדוגמה</h1>
      <p className="mb-6 text-lg text-ink-muted">מתכונים לדוגמה שמראים איך ייראה הספר. הם לא נשמרים.</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-6">
        {RECIPES.map((r) => (
          <li key={r.id} className="flex min-w-0">
            <RecipeCard recipe={r} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function App() {
  const auth = useAuth();
  const user = auth.user;
  const profile = useProfile(user?.uid ?? null);
  const prefs = useDisplayPrefs(user?.uid ?? null, profile);
  const hash = useHash();
  const route: Route = parseRoute(hash);
  useLayoutEffect(() => {
    if (route.name === 'invite' || route.name === 'bookInvite') {
      rememberReturnTo(hash);
    }
    if (route.name === 'recipe' || route.name === 'demoRecipe' || route.name === 'cook') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }, [hash, route.name]);
  const [finishingLink, setFinishingLink] = useState(isEmailLinkInUrl);
  const [accountMsg, setAccountMsg] = useState<string | null>(null);
  // The family switcher (signed-in chunk) renders into this header slot through a portal.
  const [switcherSlot, setSwitcherSlot] = useState<HTMLElement | null>(null);
  // 1113b: and the family menu's panel into this one, below the header row.
  const [familyPanelSlot, setFamilyPanelSlot] = useState<HTMLElement | null>(null);

  const account: AccountInfo | undefined = user
    ? {
        email: user.email ?? '',
        hasGoogle: hasGoogle(user),
        message: accountMsg,
        onSignOut: () => {
          setAccountMsg(null);
          void signOut().then(() => {
            window.location.hash = '#/';
          });
        },
        onConnectGoogle: () => {
          setAccountMsg(null);
          connectGoogle()
            .then(() => setAccountMsg('חשבון Google חובר. מעכשיו אפשר להיכנס גם איתו.'))
            .catch((e: unknown) => !isSilentAuthError(e) && setAccountMsg(authErrorMessage(e)));
        },
      }
    : undefined;

  function content() {
    if (finishingLink) return <FinishSignIn onDone={() => setFinishingLink(false)} />;
    if (route.name === 'demo') return <DemoBook />;
    if (route.name === 'demoRecipe') {
      const recipe = RECIPES.find((r) => r.id === route.id);
      return recipe ? <RecipePage recipe={recipe} /> : <NotFound what="המתכון" />;
    }
    if (route.name === 'notFound') return <NotFound />;
    if (route.name === 'calculators') {
      return (
        <Suspense fallback={<Loading />}>
          <CalculatorsPage />
        </Suspense>
      );
    }
    if (route.name === 'help') {
      return (
        <Suspense fallback={<Loading />}>
          <HelpPage />
        </Suspense>
      );
    }
    if (route.name === 'legal') {
      return (
        <Suspense fallback={<Loading />}>
          <LegalPage doc={route.doc} />
        </Suspense>
      );
    }
    if (auth.status === 'loading') return <Loading />;
    if (!user && route.name !== 'invite' && route.name !== 'bookInvite') return <SignInPage />;
    return (
      <Suspense fallback={<Loading />}>
        <SignedInApp user={user} route={route} switcherSlot={switcherSlot} familyPanelSlot={familyPanelSlot} />
      </Suspense>
    );
  }

  // UX C5: cook mode owns the whole screen: no app header, footer or bottom bar (the page has its own slim bar).
  // L5: only while the cook page itself is mounted (`useBareChrome`); its loading, missing-recipe, error and
  // consent states on the same route keep the normal header and padding.
  const bare = useBareChromeActive() && route.name === 'cook' && user !== null && !finishingLink;

  return (
    <div data-page-frame className="flex min-h-dvh min-w-0 flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-10 focus:rounded focus:bg-surface focus:p-2"
      >
        דילוג לתוכן
      </a>
      {!bare && (
      <AppHeader
        theme={prefs.theme}
        onTheme={prefs.setTheme}
        textSize={prefs.textSize}
        onTextSize={prefs.setTextSize}
        switcher={user ? <div ref={setSwitcherSlot} className="contents" /> : undefined}
        familyPanel={user ? <div ref={setFamilyPanelSlot} className="contents" /> : undefined}
        account={account}
      />
      )}
      <PwaBanners />
      <Toasts />
      <main id="main" className={bare ? 'w-full min-w-0 flex-1' : 'mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 py-8'}>
        <ChunkErrorBoundary resetKey={hash}>{content()}</ChunkErrorBoundary>
      </main>
      {!bare && (
      <footer data-print-hide className="flex flex-wrap items-center justify-center gap-x-4 border-t border-line px-4 py-2 text-center text-sm text-ink-muted print:hidden">
        <span>ספר המתכונים של המשפחה · נגיש רק לבני המשפחה שהוזמנו</span>
        <nav aria-label="מידע על האתר" className="flex flex-wrap justify-center gap-x-4">
          <a href="#/terms" className="inline-flex min-h-11 items-center text-ink underline">
            תנאי שימוש
          </a>
          <a href="#/privacy" className="inline-flex min-h-11 items-center text-ink underline">
            מדיניות פרטיות
          </a>
          <a href="#/ai" className="inline-flex min-h-11 items-center text-ink underline">
            על הבינה המלאכותית
          </a>
          <a href="#/accessibility" className="inline-flex min-h-11 items-center text-ink underline">
            הצהרת נגישות
          </a>
        </nav>
      </footer>
      )}
    </div>
  );
}
