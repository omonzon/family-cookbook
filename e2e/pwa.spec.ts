import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { parseRoute } from '../src/router';
import { seedCreators, signIn } from './support/emulator';
import { runGuards } from './support/guards';

// PWA (PLAN.md §4 item 7): installable manifest, offline app shell from the service worker,
// and a recipe seen once still opens offline (Firestore's persistent cache).
test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: 'allow' });

const OWNER = 'offline.ima@example.com';

test('the manifest is Hebrew, RTL and installable', async ({ request }) => {
  const res = await request.get('/manifest.webmanifest');
  expect(res.status()).toBe(200);
  const m = (await res.json()) as { lang: string; dir: string; display: string; start_url: string; icons: { sizes: string; purpose?: string }[] };
  expect(m).toMatchObject({ lang: 'he', dir: 'rtl', display: 'standalone', start_url: '/' });
  expect(m.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  // Every manifest icon resolves and is a PNG of its declared size (scripts/gen-icons.mjs).
  const icons = m.icons as { src: string; sizes: string; type: string; purpose?: string }[];
  expect(icons.map((i) => i.purpose ?? 'any').sort()).toEqual(['any', 'any', 'maskable']);
  for (const icon of icons) {
    const r = await request.get(icon.src);
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()['content-type'], icon.src).toContain('image/png');
    const png = await r.body();
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    expect(`${w}x${h}`, icon.src).toBe(icon.sizes);
  }
});

test('the manifest has three app icon shortcuts that open known routes (UX A5)', async ({ request }) => {
  const m = (await (await request.get('/manifest.webmanifest')).json()) as {
    scope: string;
    shortcuts?: { name: string; short_name: string; url: string; icons: { src: string; sizes: string; type: string }[] }[];
  };
  expect(m.shortcuts?.map((s) => s.name)).toEqual(['מתכון חדש', 'רשימת קניות', 'תכנון שבועי']);
  const routes = (m.shortcuts ?? []).map((s) => {
    const u = new URL(s.url, `https://example.test${m.scope}`);
    expect(u.pathname, `${s.name} stays inside the app scope`).toBe('/');
    return parseRoute(u.hash).name;
  });
  expect(routes).toEqual(['recipeNew', 'shopping', 'planner']);
  for (const s of m.shortcuts ?? []) {
    expect(s.short_name.length, s.name).toBeGreaterThan(0);
    expect(s.short_name.length, `${s.name}: a short label`).toBeLessThanOrEqual(12);
    expect(s.icons).toEqual([{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }]);
    const r = await request.get(s.icons[0]?.src ?? '');
    expect(r.status()).toBe(200);
  }
});

test('the page links a favicon and an apple-touch-icon that resolve (ui-1113)', async ({ page, request }) => {
  await page.goto('/');
  const hrefs = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  expect(hrefs).toEqual(expect.arrayContaining(['/icons/favicon.ico', '/icons/favicon-32.png', '/icons/apple-touch-icon.png']));
  for (const href of hrefs) expect((await request.get(href)).status(), href).toBe(200);
});

test('a recipe viewed once opens again offline, with an offline notice', async ({ page, context }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת אופליין');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת אופליין' })).toBeVisible();
  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('מרק אפונה של סבתא');
  await page.getByRole('textbox', { name: 'שלב 1', exact: true }).fill('מבשלים שעה על אש נמוכה');
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'מרק אפונה של סבתא' })).toBeVisible();
  const recipeUrl = page.url();

  // The service worker takes control and precaches the app shell (every lazy chunk included).
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect(page.getByRole('heading', { level: 1, name: 'מרק אפונה של סבתא' })).toBeVisible();

  await context.setOffline(true);
  await page.goto(recipeUrl); // a full reload with no network
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'מרק אפונה של סבתא' })).toBeVisible();
  await expect(page.getByText('מבשלים שעה על אש נמוכה')).toBeVisible();
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await expect(page.getByRole('link', { name: 'מרק אפונה של סבתא' })).toBeVisible();

  const report = await runGuards(page);
  expect(report.violations, formatViolations(report.violations)).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  await context.setOffline(false);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
});

test('"בדיקת עדכון" asks the service worker to update and never deletes a cache (Phase 8a)', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __cacheDeletes: string[] };
    w.__cacheDeletes = [];
    const original = CacheStorage.prototype.delete;
    CacheStorage.prototype.delete = function (name: string) {
      w.__cacheDeletes.push(name);
      return original.call(this, name);
    };
  });
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const snapshot = () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).sort();
      const sizes = await Promise.all(names.map(async (n) => (await (await caches.open(n)).keys()).length));
      return names.map((n, i) => `${n}:${sizes[i]}`);
    });
  const before = await snapshot();
  expect(before.some((c) => c.startsWith('workbox-precache'))).toBe(true);

  await page.getByRole('button', { name: /^(?:תצוגה|הגדרות)$/ }).click();
  const info = page.getByTestId('version-info');
  await info.getByRole('button', { name: 'בדיקת עדכון' }).click();
  await expect(info.getByRole('status')).toHaveText('זו הגרסה העדכנית.');
  expect(await page.evaluate(() => (window as unknown as { __cacheDeletes: string[] }).__cacheDeletes)).toEqual([]);
  expect(await snapshot()).toEqual(before);
});

// UX D2: the signed-in chunk (SignedInApp-*.js, about 218 KB gzip) is fetched at start-up when a
// non-sensitive hint says this device had a signed-in person, instead of waiting behind Firebase
// Auth's start-up check (a persisted session is validated with accounts:lookup before auth reports).
test.describe('D2: preloading the signed-in chunk', () => {
  test.use({ serviceWorkers: 'block' }); // a service worker would answer from its cache before Playwright sees the request
  const D2_OWNER = 'ima.preload@example.com';

  /** Cold start with Auth's accounts:lookup held; reports whether the chunk was requested while it was held. */
  async function coldStart(page: import('@playwright/test').Page, hint: boolean) {
    await page.goto('/');
    // Wait until the app has settled (its own auth callback sets the hint again), then set the state to test.
    await expect(page.getByRole('button', { name: 'הגדרות' })).toBeVisible({ timeout: 20_000 });
    if (hint) await page.evaluate(() => localStorage.setItem('cookbook.wasSignedIn', '1'));
    else await page.evaluate(() => localStorage.removeItem('cookbook.wasSignedIn'));
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    let authAnswered = false;
    const chunk: { whileAuthHeld: boolean }[] = [];
    const lookups: string[] = [];
    await page.route('**/accounts:lookup*', async (route) => {
      lookups.push(route.request().url());
      await held;
      await route.continue();
    });
    page.on('request', (r) => {
      if (/\/assets\/SignedInApp-[^/]*\.js(\?|$)/.test(r.url())) chunk.push({ whileAuthHeld: !authAnswered });
    });
    await page.reload();
    return {
      chunk,
      lookups,
      releaseAuth: () => {
        authAnswered = true;
        release();
      },
    };
  }

  test('with the hint the chunk is requested before Auth answers; without it, only after', async ({ page }) => {
    test.setTimeout(60_000);
    await seedCreators([D2_OWNER]);
    await signIn(page, D2_OWNER);
    // Sign-in set the hint (and nothing but "1").
    expect(await page.evaluate(() => localStorage.getItem('cookbook.wasSignedIn'))).toBe('1');

    // Without the hint (a first visit on this device, or after sign-out): nothing is fetched early.
    const cold = await coldStart(page, false);
    await expect.poll(() => cold.lookups.length, { timeout: 15_000 }).toBeGreaterThan(0); // Auth is waiting on its check
    await page.waitForTimeout(2500);
    expect(cold.chunk, 'no hint: the chunk waits for Auth').toEqual([]);
    cold.releaseAuth();
    await expect(page.getByRole('button', { name: 'הגדרות' })).toBeVisible({ timeout: 20_000 });
    expect(cold.chunk.map((c) => c.whileAuthHeld)).toEqual([false]);
    expect(await page.evaluate(() => localStorage.getItem('cookbook.wasSignedIn'))).toBe('1'); // set again by the sign-in

    // With the hint: requested at start-up, while Auth is still checking.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    page.removeAllListeners('request');
    const warm = await coldStart(page, true);
    await expect.poll(() => warm.chunk.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(warm.chunk[0]?.whileAuthHeld, 'hint: requested before Auth answered').toBe(true);
    expect(warm.chunk).toHaveLength(1); // one request: the app's own lazy import reuses it
    warm.releaseAuth();
    await expect(page.getByRole('button', { name: 'הגדרות' })).toBeVisible({ timeout: 20_000 });
    expect(warm.chunk).toHaveLength(1);
  });

  test('signing out removes the hint (a signed-out start fetches nothing early)', async ({ page }) => {
    await signIn(page, D2_OWNER);
    expect(await page.evaluate(() => localStorage.getItem('cookbook.wasSignedIn'))).toBe('1');
    await page.getByRole('button', { name: 'הגדרות' }).click();
    await page.getByRole('button', { name: 'התנתקות' }).click();
    await expect(page.getByRole('button', { name: 'הגדרות' })).toHaveCount(0, { timeout: 20_000 }); // signed out for real
    await expect.poll(() => page.evaluate(() => localStorage.getItem('cookbook.wasSignedIn'))).toBeNull();
    const chunks: string[] = [];
    page.on('request', (r) => {
      if (/\/assets\/SignedInApp-[^/]*\.js(\?|$)/.test(r.url())) chunks.push(r.url());
    });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForTimeout(1500);
    expect(chunks).toEqual([]);
  });
});
