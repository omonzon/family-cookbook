import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { PRICES_ORIGIN } from '../scripts/hosting-headers.mjs';
import { formatViolations } from '../src/layout-guards/format';
import { fixtureFiles } from '../src/prices/fixtures';
import { expect, test } from './support/csp';
import { adminFamilyIdOf, adminListOptions, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// The shopping list's price card ("השוואת מחירים"): the public price files are faked at the network layer
// (page.route on the GitHub Pages origin, with CORS headers), so nothing real is contacted. The CSP
// watcher stays on: the card may only reach exactly that one origin.
test.describe.configure({ mode: 'serial' });

const OWNER = 'mehir.ima@example.com';
const VIEWER = 'mehir.saba@example.com';
const BASE_PATH = '/family-cookbook-prices/';
let familyId = '';
let uidSeed = 0;

interface Served {
  paths: string[];
}

/** Serves `files` (path under the base address -> JSON) for the price host; anything else is a 404 with CORS headers. */
async function serve(context: BrowserContext, files: Record<string, unknown>): Promise<Served> {
  const served: Served = { paths: [] };
  await context.route(`${PRICES_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const rel = url.pathname.startsWith(BASE_PATH) ? url.pathname.slice(BASE_PATH.length) : url.pathname;
    served.paths.push(rel);
    const body = Object.hasOwn(files, rel) ? JSON.stringify(files[rel]) : undefined;
    await route.fulfill({
      status: body === undefined ? 404 : 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': body === undefined ? 'text/plain' : 'application/json' },
      body: body ?? 'not found',
    });
  });
  return served;
}

async function check(page: Page, label: string) {
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}

/** Widths x (light 100%, dark 150%): display prefs live in users/{uid}. */
async function matrix(page: Page, label: string) {
  const uid = await uidOf(page);
  for (const [theme, size] of [
    ['light', 100],
    ['dark', 150],
  ] as const) {
    await adminMerge(`users/${uid}`, { theme, textScale: size, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await check(page, `${label} @${width}px ${theme} ${size}%`);
    }
  }
  await adminMerge(`users/${uid}`, { theme: 'light', textScale: 100, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function asViewer(page: Page) {
  await signIn(page, VIEWER);
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/members/${uid}`, { uid, email: VIEWER, displayName: 'saba', role: 'viewer', joinedAt: new Date() });
  await page.goto('/#/');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת המחירים' })).toBeVisible();
}

const card = (page: Page) => page.getByTestId('price-card');
async function openCard(page: Page) {
  await page.goto('/#/shopping');
  await expect(page.getByTestId('shopping-open')).toBeVisible();
  await card(page).locator('summary').click();
}
const chain = (page: Page, id: string) => page.locator(`[data-testid="price-chain"][data-chain="${id}"]`);

test('setup: a family with a shopping list of seven items', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת המחירים');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת המחירים' })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  const units = Object.fromEntries((await adminListOptions(familyId, 'unit')).filter((u) => u.systemKey).map((u) => [u.systemKey as string, u.id]));
  const listId = 'lPricesE2E0000000001';
  const now = new Date();
  await adminSet(`families/${familyId}/shoppingLists/${listId}`, { name: 'קניות לשבת', createdBy: 'uSeedPrices00000', createdAt: now, schemaVersion: 1 });
  const rows: [string, number | null, string | null][] = [
    ['קמח', 1.5, 'kg'],
    ['סוכר', 1.2, 'cup'],
    ['ביצים', 7, 'piece'],
    ['חמאה', 250, 'g'],
    ['טחינה', 1, 'cup'],
    ['לימון', 3, 'piece'],
    ['נייר אפייה', 1, 'piece'],
  ];
  for (const [name, qty, unit] of rows) {
    const id = `iPrices${++uidSeed}E2E${'0'.repeat(8)}`;
    await adminSet(`families/${familyId}/shoppingLists/${listId}/items/${id}`, { name, qty, unitId: unit ? (units[unit] ?? null) : null, aisleId: null, checked: false, fromRecipeIds: [], addedBy: 'uSeedPrices00000', addedAt: now, schemaVersion: 1 });
  }
});

test('the host is down (404): nothing is requested until the card is opened, then a short "no data" message', async ({ page, context }) => {
  const served = await serve(context, {});
  await signIn(page, OWNER);
  await page.goto('/#/shopping');
  await expect(page.getByTestId('shopping-open')).toBeVisible();
  await expect(card(page)).toBeVisible();
  await expect(card(page)).not.toHaveAttribute('open', '');
  await page.waitForTimeout(500);
  expect(served.paths).toEqual([]);
  await card(page).locator('summary').click();
  await expect(page.getByTestId('price-empty')).toContainText('אין כרגע נתוני מחירים');
  await expect(page.getByTestId('price-chain')).toHaveCount(0);
  expect(served.paths).toEqual(['stores.json']);
});

test('three chains by city: totals, "נמצאו X מתוך Y", the cheapest highlighted in words, the date note; remembered for next time', async ({ page, context }) => {
  await serve(context, fixtureFiles());
  await signIn(page, OWNER);
  await openCard(page);
  await expect(page.getByTestId('price-geo')).toBeVisible();
  await page.getByTestId('price-city').selectOption('תל אביב');
  await expect(page.getByTestId('price-chain')).toHaveCount(3);
  await expect(chain(page, 'shufersal').getByTestId('price-total')).toContainText('81.47');
  await expect(chain(page, 'ramilevi').getByTestId('price-total')).toContainText('73.32');
  await expect(chain(page, 'victory').getByTestId('price-total')).toContainText('57.07');
  await expect(chain(page, 'shufersal').getByTestId('price-found')).toHaveText('נמצאו 6 מתוך 7');
  await expect(chain(page, 'ramilevi').getByTestId('price-found')).toHaveText('נמצאו 6 מתוך 7');
  await expect(chain(page, 'victory').getByTestId('price-found')).toHaveText('נמצאו 5 מתוך 7');
  // Victory has the lowest sum but found fewer items: Rami Levy, the cheapest of the comparable ones, is marked.
  await expect(page.getByTestId('price-cheapest')).toHaveCount(1);
  await expect(chain(page, 'ramilevi').getByTestId('price-cheapest')).toHaveText('הכי זולה');
  await expect(chain(page, 'victory')).toContainText('לא להשוואה');
  await expect(chain(page, 'ramilevi')).toContainText('רמי לוי שיווק השקמה יגאל אלון');
  // Per item, and the item nobody sells.
  await chain(page, 'ramilevi').locator('summary', { hasText: 'מחיר לכל פריט' }).click();
  await expect(chain(page, 'ramilevi').locator('tbody tr')).toHaveCount(6);
  await expect(chain(page, 'ramilevi').getByTestId('price-missing')).toContainText('נייר אפייה');
  await expect(page.getByTestId('price-note')).toHaveText('מחירי מדף מהרשתות, מעודכנים ל-6.12.2026. מבצעים ומחירי מועדון לא כלולים. המחיר בחנות עשוי להיות שונה.');
  // The city is remembered on this device: after a reload the card opens on the same results.
  await page.reload();
  await card(page).locator('summary').click();
  await expect(page.getByTestId('price-chain')).toHaveCount(3);
  await expect(page.getByTestId('price-city')).toHaveValue('תל אביב');
  // A city where a chain has two branches lets the person pick one; a store with no coordinates is reachable here.
  await page.getByTestId('price-city').selectOption('חיפה');
  await expect(chain(page, 'victory')).toContainText('ויקטורי קריית אליעזר');
  await expect(chain(page, 'ramilevi')).toHaveCount(0);
});

test('location refused: a short message and the city picker still works; nothing is stored about the position', async ({ page, context }) => {
  await serve(context, fixtureFiles());
  await context.clearPermissions();
  await signIn(page, OWNER);
  await openCard(page);
  await page.getByTestId('price-geo').click();
  await expect(card(page)).toContainText('לא קיבלנו הרשאה למיקום. אפשר לבחור עיר.');
  await expect(page.getByTestId('price-chain')).toHaveCount(0);
  await page.getByTestId('price-city').selectOption('תל אביב');
  await expect(page.getByTestId('price-chain')).toHaveCount(3);
});

test('location allowed: the nearest branch of each chain with its distance; the position is not stored and not in any request', async ({ page, context }) => {
  const served = await serve(context, fixtureFiles());
  await context.grantPermissions(['geolocation'], { origin: e2eOrigin(E2E_PORTS.hosting) });
  await context.setGeolocation({ latitude: 32.7941, longitude: 34.9896 }); // Haifa
  await signIn(page, OWNER);
  await openCard(page);
  await page.getByTestId('price-geo').click();
  await expect(page.getByTestId('price-chain')).toHaveCount(3);
  await expect(chain(page, 'shufersal')).toContainText('שופרסל שלי הדר');
  await expect(chain(page, 'shufersal')).toContainText('ק״מ');
  await expect(chain(page, 'ramilevi')).toContainText('רמי לוי שיווק השקמה יגאל אלון');
  await expect(chain(page, 'victory')).toContainText('ויקטורי דיזנגוף'); // the Haifa branch has no coordinates, so it is never "nearest"
  // Only the fixed public files were asked for: no coordinates in any address, none in storage.
  expect(served.paths.every((p) => /^(stores\.json|prices\/[a-z]+\/[0-9A-Za-z]+\.json)$/.test(p))).toBe(true);
  const stored = await page.evaluate(() => JSON.stringify({ ...window.localStorage }));
  expect(stored).not.toMatch(/32\.79|34\.98/);
});

test('a viewer sees the card too', async ({ browser, csp }) => {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' });
  await csp.watch(ctx);
  await serve(ctx, fixtureFiles());
  const viewer = await ctx.newPage();
  await asViewer(viewer);
  await openCard(viewer);
  await viewer.getByTestId('price-city').selectOption('תל אביב');
  await expect(viewer.getByTestId('price-chain')).toHaveCount(3);
  await expect(viewer.getByLabel('פריט נוסף')).toHaveCount(0); // still a viewer
  await ctx.close();
});

test('price card: guards and axe across widths, light and dark 150%', async ({ page, context }) => {
  await serve(context, fixtureFiles());
  await signIn(page, OWNER);
  await openCard(page);
  await page.getByTestId('price-city').selectOption('תל אביב');
  await expect(page.getByTestId('price-chain')).toHaveCount(3);
  for (const s of await page.locator('[data-testid="price-chain"] summary').all()) await s.click();
  await matrix(page, 'price card');
});

test('price card with no data: guards and axe', async ({ page, context }) => {
  await serve(context, {});
  await signIn(page, OWNER);
  await openCard(page);
  await expect(page.getByTestId('price-empty')).toBeVisible();
  await matrix(page, 'price card (no data)');
});
