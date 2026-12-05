import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { formatViolations } from '../src/layout-guards/format';
import { LEGAL_VERSION } from '../src/legal/content';
import { expect, test } from './support/csp';
import { adminGet, adminMerge, requestAndOpenLink, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// Phase 8a (PLAN.md §13ג): version + update check, the advisor's scope, legal consent and the AI
// disclaimers, and the camera scan queue feeding the import.
test.describe.configure({ mode: 'serial' });

const VERSION_TEXT = /^v\d+\.\d+\.\d+ · (?:[0-9a-f]{7}|dev)$/;

async function check(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}

const NEWBIE = 'chadasha.p8@example.com'; // allowlisted creator, never accepted
const OWNER = 'ima.p8@example.com';
const INVITEE = 'banot.p8@example.com';

async function gateMatrix(page: Page, label: string) {
  const uid = await uidOf(page);
  for (const [theme, size] of [
    ['light', 100],
    ['dark', 150],
  ] as const) {
    // The app's own first-sign-in profile write can land after this admin write (CI flake: data-theme stayed null).
    // The merge is idempotent, so it is repeated until the page shows the theme: only the wait is more robust.
    await expect
      .poll(
        async () => {
          await adminMerge(`users/${uid}`, { theme, textScale: size, updatedAt: new Date(), schemaVersion: 1 });
          return page.locator('html').getAttribute('data-theme');
        },
        { timeout: 20_000, intervals: [500, 1000, 1500] },
      )
      .toBe(theme);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await check(page, `${label} @${width} ${theme} ${size}%`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

const consentBox = (page: Page) => page.getByLabel(/קראתי ואני מסכים\/ה/);
const acceptButton = (page: Page) => page.getByRole('button', { name: 'אישור והמשך' });

test.describe('legal consent (item 3)', () => {
  test.beforeAll(async () => {
    await seedCreators([NEWBIE, OWNER]);
  });

  test('a new user sees the consent screen first; "not now" signs out', async ({ page }) => {
    await signIn(page, NEWBIE, { consent: false });
    await expect(page.getByRole('heading', { level: 1, name: 'לפני שמתחילים' })).toBeVisible();
    // Nothing behind it yet: no family form, no book.
    await expect(page.getByLabel('שם המשפחה')).toHaveCount(0);
    await expect(acceptButton(page)).toBeDisabled();
    for (const name of ['תנאי שימוש', 'מדיניות פרטיות', 'הבינה המלאכותית באתר', 'הצהרת נגישות']) {
      await expect(page.locator('[data-consent-gate]').getByRole('link', { name })).toBeVisible();
    }
    await gateMatrix(page, 'consent screen');

    await page.getByRole('button', { name: 'לא עכשיו (התנתקות)' }).click();
    await expect(page.getByRole('button', { name: 'שלחו לי קישור כניסה' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'תצוגה' })).toBeVisible();
    const uid = await uidOf(page);
    expect(uid).toBe('');
  });

  test('accepting stores the version with the server time, then the family form opens', async ({ page }) => {
    await signIn(page, NEWBIE, { consent: false });
    await consentBox(page).check();
    const before = Date.now();
    await acceptButton(page).click();
    await expect(page.getByLabel('שם המשפחה')).toBeVisible();
    const uid = await uidOf(page);
    const doc = (await adminGet(`users/${uid}`)) as unknown as { legal?: { mapValue: { fields: { version: { stringValue: string }; acceptedAt: { timestampValue: string } } } } };
    const legal = doc.legal?.mapValue.fields;
    expect(legal?.version.stringValue).toBe(LEGAL_VERSION);
    expect(Math.abs(Date.parse(legal?.acceptedAt.timestampValue ?? '') - before)).toBeLessThan(60_000);
    // Reload: accepted once, not asked again.
    await page.reload();
    await expect(page.getByLabel('שם המשפחה')).toBeVisible();
    await expect(page.locator('[data-consent-gate]')).toHaveCount(0);
  });

  test('a new LEGAL_VERSION asks again (live); "my account" stays reachable meanwhile', async ({ page }) => {
    await signIn(page, NEWBIE);
    await expect(page.getByLabel('שם המשפחה')).toBeVisible();
    const uid = await uidOf(page);
    // As if the user had accepted an older version (the same as bumping LEGAL_VERSION in a build).
    await adminMerge(`users/${uid}`, { legal: { version: '2026-01-01', acceptedAt: new Date(Date.UTC(2026, 0, 1)) } });
    await expect(page.getByRole('heading', { level: 1, name: 'התנאים עודכנו' })).toBeVisible();
    await expect(page.getByLabel('שם המשפחה')).toHaveCount(0);
    await page.goto('/#/account');
    await expect(page.getByRole('heading', { level: 1, name: 'החשבון שלי' })).toBeVisible();
    await page.goto('/#/');
    await consentBox(page).check();
    await acceptButton(page).click();
    await expect(page.getByLabel('שם המשפחה')).toBeVisible();
  });

  test('an invite waits behind the consent screen', async ({ page, browser, csp }) => {
    await signIn(page, OWNER);
    await page.getByLabel('שם המשפחה').fill('משפחת התנאים');
    await page.getByRole('button', { name: 'יצירת הספר' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'משפחת התנאים' })).toBeVisible();
    await page.getByRole('link', { name: 'ניהול המשפחה' }).click();
    await page.getByLabel('המייל של המוזמן/ת').fill(INVITEE);
    await page.getByLabel('הרשאה', { exact: true }).selectOption('editor');
    await page.getByRole('button', { name: 'יצירת קישור הזמנה' }).click();
    const link = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';

    const ctx = await browser.newContext({ locale: 'he-IL', serviceWorkers: 'block' });
    await csp.watch(ctx);
    const invitee = await ctx.newPage();
    await invitee.goto(link);
    await expect(invitee.getByText('קיבלתם הזמנה לספר מתכונים משפחתי')).toBeVisible();
    await requestAndOpenLink(invitee, INVITEE, { consent: false });
    await expect(invitee.getByRole('heading', { level: 1, name: 'לפני שמתחילים' })).toBeVisible();
    await expect(invitee.getByRole('button', { name: 'הצטרפות לספר' })).toHaveCount(0);
    await consentBox(invitee).check();
    await acceptButton(invitee).click();
    await expect(invitee.getByText('להצטרף לספר')).toContainText('משפחת התנאים');
    await invitee.getByRole('button', { name: 'הצטרפות לספר' }).click();
    await invitee.getByRole('link', { name: 'לספר' }).click();
    await expect(invitee.getByRole('heading', { level: 1, name: 'משפחת התנאים' })).toBeVisible();
    await ctx.close();
  });
});

test.describe('version and update check (item 1)', () => {
  test('version.json is served past every cache', async ({ request }) => {
    const res = await request.get('/version.json');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('no-cache, no-store, max-age=0');
    const body = (await res.json()) as { version: string; sha: string };
    expect(`v${body.version} · ${body.sha}`).toMatch(VERSION_TEXT);
  });

  test('the menu shows the version; a newer version.json shows "גרסה X זמינה (אצלך Y)"', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'תצוגה' }).click();
    const info = page.getByTestId('version-info');
    const shown = (await info.locator('bdi').textContent())?.trim() ?? '';
    expect(shown).toMatch(VERSION_TEXT);
    const current = /^v(\S+)/.exec(shown)?.[1] ?? '';

    await info.getByRole('button', { name: 'בדיקת עדכון' }).click();
    await expect(info.getByRole('status')).toHaveText('זו הגרסה העדכנית.');
    await check(page, 'settings menu with the version');

    // A newer build is deployed: coming back to the window says so, and clicking the button a second time triggers a hard refresh.
    await page.route('**/version.json', (r) => r.fulfill({ json: { version: '9.9.9', sha: '1234567' }, headers: { 'Cache-Control': 'no-store' } }));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      window.dispatchEvent(new Event('focus'));
    });
    await expect(info.getByRole('status')).toHaveText(`גרסה 9.9.9 זמינה (אצלך ${current})`);
    await expect(page.getByTestId('update-banner')).toContainText(`גרסה 9.9.9 זמינה (אצלך ${current})`);
    await check(page, 'update banner');

    const navPromise = page.waitForEvent('framenavigated');
    await info.getByRole('button', { name: 'בדיקת עדכון' }).click();
    await navPromise;
  });

  test('coming back to the window re-reads version.json', async ({ page }) => {
    let hits = 0;
    await page.route('**/version.json', (r) => {
      hits += 1;
      return r.fulfill({ json: { version: '9.9.9', sha: '7654321' } });
    });
    // "#/import" is a page with work in it: the automatic update on entry (auto-update.spec.ts) leaves it alone,
    // so the banner is what is under test here.
    await page.goto('/#/import');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('update-banner')).toContainText('גרסה 9.9.9 זמינה');
    expect(hits).toBeGreaterThan(0);
  });
});
