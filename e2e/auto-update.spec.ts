import { expect, test } from './support/csp';

// Automatic update on entry (src/pwa/useAutoUpdate.ts): with a newer /version.json, the app
// reloads by itself once when it is opened, and never on a page with work in it. No service
// worker runs in e2e (playwright.config.ts), so this is the "newer version.json" path.

const NEWER = { version: '9.9.9', sha: '1234567' };

test.describe('automatic update on entry', () => {
  test('a newer version is taken once on opening, then the banner stays if the page still looks old', async ({ page }) => {
    let loads = 0;
    page.on('load', () => (loads += 1));
    await page.route('**/version.json', (r) => r.fulfill({ json: NEWER, headers: { 'Cache-Control': 'no-store' } }));

    await page.goto('/#/demo');
    // The page reloads itself (loads = 2) and, still seeing a newer version, only shows the banner (the loop guard).
    await expect.poll(() => loads).toBe(2);
    await expect(page.getByTestId('update-banner')).toContainText('גרסה 9.9.9 זמינה');
    await page.waitForTimeout(1500);
    expect(loads).toBe(2);
  });

  test('on a page with work in it the banner is shown and nothing reloads', async ({ page }) => {
    let loads = 0;
    page.on('load', () => (loads += 1));
    await page.route('**/version.json', (r) => r.fulfill({ json: NEWER, headers: { 'Cache-Control': 'no-store' } }));

    await page.goto('/#/import');
    await expect(page.getByTestId('update-banner')).toContainText('גרסה 9.9.9 זמינה');
    await page.waitForTimeout(1500);
    expect(loads).toBe(1);
  });

  test('without a newer version nothing happens', async ({ page }) => {
    let loads = 0;
    page.on('load', () => (loads += 1));
    await page.goto('/#/demo');
    await expect(page.getByRole('heading', { level: 1, name: 'ספר לדוגמה' })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(loads).toBe(1);
    await expect(page.getByTestId('update-banner')).toHaveCount(0);
  });
});
