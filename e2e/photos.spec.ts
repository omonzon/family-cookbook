import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { jpegExif, webpHasExif } from '../src/images/exif';
import { destroyedIds, fakeCloudinary, type CapturedUpload } from './support/cloudinary';
import { adminFamilyIdOf, adminSet, requestAndOpenLink, seedCreators, signIn } from './support/emulator';
import { runGuards } from './support/guards';
import { recipeAction } from './support/recipeMenu';

// Phase 3 photos end to end: app → local Worker (wrangler dev, emulator tokens, Firestore
// emulator for roles) → signed upload intercepted as Cloudinary; destroy reaches a fake
// Cloudinary admin API. Runs after recipes.spec (no emulator reset).
test.describe.configure({ mode: 'serial' });

const OWNER = 'ima.tmunot@example.com';
const VIEWER = 'saba.tsofe@example.com';
const GPS_PHOTO = 'e2e/fixtures/gps-photo.jpg';
const WIDE_PHOTO = 'e2e/fixtures/wide-photo.jpg';

let uploads: CapturedUpload[] = [];

test.beforeAll(async () => {
  await seedCreators([OWNER]);
});

async function check(page: Page, label: string) {
  // Photos are lazy: scroll through so every one loads, then check from the top.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  await page.evaluate(() => window.scrollTo(0, 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
  expect(serious, label).toEqual([]);
}

test('cover and step photos upload signed, without GPS, and show on the recipe', async ({ page, context }) => {
  uploads = await fakeCloudinary(context);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת תמונות');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת תמונות' })).toBeVisible();
  const familyId = await adminFamilyIdOf(OWNER);

  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('פשטידת תרד של אמא');
  // Buttons for camera and gallery, named for what they set.
  await expect(page.getByRole('button', { name: 'צילום התמונה הראשית' })).toBeVisible();
  await page.getByTestId('cover-photo-gallery').setInputFiles(GPS_PHOTO);
  await expect(page.getByTestId('cover-photo').getByRole('img', { name: 'התמונה הראשית' })).toBeVisible();

  // What reached "Cloudinary": signed, in the family folder, a re-encoded WebP with no EXIF/GPS.
  expect(uploads).toHaveLength(1);
  const cover = uploads[0] as CapturedUpload;
  expect(cover.fields.folder).toBe(`families/${familyId}`);
  expect(cover.fields.tags).toBe('cover');
  expect(cover.fields.allowed_formats).toBe('jpg,png,webp,heic');
  expect(cover.fields.signature).toMatch(/^[0-9a-f]{64}$/);
  expect(cover.fileType).toMatch(/image\/(webp|jpeg)/);
  if (cover.fileType === 'image/webp') expect(webpHasExif(new Uint8Array(cover.file))).toBe(false);
  else expect(jpegExif(new Uint8Array(cover.file)).hasGps).toBe(false);
  expect(cover.file.includes(Buffer.from('GPS'))).toBe(false);
  expect(cover.file.length).toBeLessThan(10 * 1024 * 1024);

  await page.getByRole('textbox', { name: 'שלב 1', exact: true }).fill('קוצצים את התרד ומערבבים עם הגבינות');
  await page.getByTestId('step-photo-1-camera').setInputFiles(WIDE_PHOTO);
  await expect(page.getByTestId('step-photo-1').getByRole('img', { name: 'תמונה לשלב 1' })).toBeVisible();
  expect(uploads.map((u) => u.fields.tags)).toEqual(['cover', 'step']);
  await check(page, 'editor with photos');

  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'פשטידת תרד של אמא' })).toBeVisible();
  const hero = page.getByRole('img', { name: 'פשטידת תרד של אמא' });
  await expect(hero).toBeVisible();
  const srcset = (await hero.getAttribute('srcset')) ?? '';
  // Recipe pages (Phase 4b) resize only; CSS crops to the layout's aspect around the focal point.
  expect(srcset).toContain('/image/upload/f_auto,q_auto,c_limit,w_320/');
  await expect(hero).toHaveAttribute('data-aspect', '3:2');
  expect(await hero.evaluate((img) => (img as HTMLImageElement).style.objectPosition)).toBe('50% 50%');
  expect(srcset).toContain(cover.publicId);
  expect(srcset.split(',').length).toBeGreaterThanOrEqual(5);
  await expect(page.getByRole('img', { name: 'שלב 1' })).toBeVisible();
  await check(page, 'recipe with photos');

  // Removing the cover and saving destroys it through the Worker.
  await recipeAction(page, 'עריכה');
  await page.getByRole('button', { name: 'הסרה: התמונה הראשית' }).click();
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'פשטידת תרד של אמא' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'פשטידת תרד של אמא' })).toHaveCount(0);
  await expect.poll(destroyedIds).toContain(cover.publicId);
  expect(await destroyedIds()).not.toContain(uploads[1]?.publicId);
});

test('an upload can be cancelled, and leaving without saving destroys what was uploaded', async ({ page, context }) => {
  uploads = await fakeCloudinary(context);
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('טיוטה עם תמונה');
  await page.getByTestId('cover-photo-gallery').setInputFiles(GPS_PHOTO);
  await expect(page.getByTestId('cover-photo').getByRole('img', { name: 'התמונה הראשית' })).toBeVisible();
  const abandoned = uploads[0]?.publicId ?? '';
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect.poll(destroyedIds).toContain(abandoned);
});

test('a viewer sees photos but no upload buttons', async ({ page, browser, csp }) => {
  await signIn(page, OWNER);
  await page.goto('/#/family');
  await page.getByLabel('המייל של המוזמן/ת').fill(VIEWER);
  await page.getByLabel('הרשאה', { exact: true }).selectOption('viewer');
  await page.getByRole('button', { name: 'יצירת קישור הזמנה' }).click();
  const link = ((await page.getByTestId('invite-link').textContent()) ?? '').trim();

  const ctx = await browser.newContext({ locale: 'he-IL' });
  await csp.watch(ctx);
  await fakeCloudinary(ctx);
  const viewer = await ctx.newPage();
  await viewer.goto(link);
  await requestAndOpenLink(viewer, VIEWER);
  await viewer.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await viewer.getByRole('link', { name: 'לספר' }).click();
  await viewer.getByRole('link', { name: 'פשטידת תרד של אמא' }).click();
  await expect(viewer.getByRole('img', { name: 'שלב 1' })).toBeVisible();
  await expect(viewer.getByRole('button', { name: /צילום|מהגלריה|הסרה|החלפה/ })).toHaveCount(0);
  await expect(viewer.locator('input[type=file]')).toHaveCount(0);
  await viewer.goto(viewer.url().replace(/\/?$/, '/edit'));
  await expect(viewer.getByRole('heading', { level: 1, name: 'אין הרשאת עריכה' })).toBeVisible();
  await expect(viewer.locator('input[type=file]')).toHaveCount(0);
});

test.describe('very tall and very wide originals keep the page layout', () => {
  for (const width of [360, 768, 1440]) {
    test(`recipe and book @${width}px`, async ({ page, context }) => {
      await fakeCloudinary(context);
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, OWNER);
      const familyId = await adminFamilyIdOf(OWNER);
      const now = new Date();
      const img = (name: string) => `families/${familyId}/${name}`;
      await adminSet(`families/${familyId}/recipes/rExtremeAspect01`, {
        title: 'עוגת שכבות גבוהה מאוד Tall Layer Cake',
        story: '',
        fromPerson: '',
        servings: 8,
        prepMin: 30,
        cookMin: 45,
        kashrut: 'dairy',
        ingredientGroups: [],
        steps: [
          { id: 's1aaaaaaaaaa', text: 'אופים שכבה רחבה מאוד', timerSec: null, imageId: img('wide_step_1') },
          { id: 's2aaaaaaaaaa', text: 'מרכיבים מגדל גבוה', timerSec: null, imageId: img('tall_step_2') },
        ],
        dietIds: [],
        occasionIds: [],
        courseIds: [],
        mainIngredientIds: [],
        cuisineIds: [],
        shabbatKeepWarm: false,
        makeAhead: false,
        servedCold: false,
        passover: null,
        coverImageId: img('tall_cover'),
        originalScanIds: [img('wide_scan_1'), img('tall_scan_2')],
        source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
        searchText: '',
        createdBy: 'uSeedAdmin000000',
        createdAt: now,
        updatedBy: 'uSeedAdmin000000',
        updatedAt: now,
        version: 1,
        schemaVersion: 2,
        deletedAt: null,
        deletedBy: null,
      });
      await page.goto('/#/recipe/rExtremeAspect01');
      await expect(page.getByRole('heading', { name: 'המתכון המקורי' })).toBeVisible();
      await expect(page.getByRole('img', { name: 'צילום המתכון המקורי 2' })).toBeAttached();
      await check(page, `extreme aspects recipe @${width}`);
      await page.goto('/#/');
      await expect(page.getByTestId('recipe-card').first()).toBeVisible();
      await check(page, `extreme aspects book @${width}`);
    });
  }
});
