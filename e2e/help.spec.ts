import { expect, test } from './support/csp';

// The help page (src/pages/HelpPage.tsx): the "?" button in the header opens it, from anywhere,
// signed in or not. Its width × theme × text-size checks are in demo-matrix.spec.ts ("help").

test.describe('help page', () => {
  test('the "?" button in the header opens the help page and a section expands', async ({ page }) => {
    await page.goto('/#/demo');
    await expect(page.getByRole('heading', { level: 1, name: 'ספר לדוגמה' })).toBeVisible();

    const button = page.getByRole('link', { name: 'עזרה' });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await button.click();

    await expect(page).toHaveURL(/#\/help$/);
    await expect(page.getByRole('heading', { level: 1, name: 'עזרה' })).toBeVisible();

    // Every topic starts closed; opening one shows its short bullets.
    const section = page.locator('details#help-search');
    await expect(section).not.toHaveAttribute('open', '');
    const firstBullet = section.getByRole('listitem').first();
    await expect(firstBullet).toBeHidden();
    await section.getByRole('heading', { name: 'חיפוש וסינון' }).click();
    await expect(section).toHaveAttribute('open', '');
    await expect(firstBullet).toBeVisible();
    await expect(firstBullet).toContainText('בשורת החיפוש');

    // A second click on the title closes it again.
    await section.getByRole('heading', { name: 'חיפוש וסינון' }).click();
    await expect(firstBullet).toBeHidden();
  });

  test('works signed out and links on to the privacy page and the update check', async ({ page }) => {
    await page.goto('/#/help');
    await expect(page.getByRole('heading', { level: 1, name: 'עזרה' })).toBeVisible();
    await expect(page.getByTestId('help-version').getByRole('button', { name: 'בדיקת עדכון' })).toBeVisible();
    await page.getByRole('navigation', { name: 'פרטיות ומידע משפטי' }).getByRole('link', { name: 'מדיניות פרטיות' }).click();
    await expect(page).toHaveURL(/#\/privacy$/);
    await expect(page.getByRole('heading', { level: 1, name: 'מדיניות פרטיות' })).toBeVisible();
  });
});
