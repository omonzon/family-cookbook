import AxeBuilder from '@axe-core/playwright';
import type { Browser, Locator, Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { fakeCloudinary } from './support/cloudinary';
import { adminFamilyIdOf, adminGet, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';
import { RECIPE_MENU, recipeAction } from './support/recipeMenu';

// Phase 4b: the page editor ("עריכת עמוד") end to end. Runs after recipes.spec (no reset).
test.describe.configure({ mode: 'serial' });

const OWNER = 'savta.amud@example.com';
const EDITOR = 'doda.amud@example.com';
const VIEWER = 'nechda.amud@example.com';
const RID = 'rLayoutEditor0000001';
let familyId = '';

async function check(page: Page, label: string) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  await page.evaluate(() => window.scrollTo(0, 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`), label).toEqual([]);
}

async function asUser(browser: Browser, email: string, watch: (ctx: import('@playwright/test').BrowserContext) => Promise<void>) {
  const ctx = await browser.newContext({ locale: 'he-IL' });
  await watch(ctx);
  await fakeCloudinary(ctx);
  const page = await ctx.newPage();
  await signIn(page, email);
  return page;
}

const rowIds = (page: Page, list: string) => page.locator(`[data-testid="${list}"] [data-testid="block-row"], [data-column="${list}"] [data-testid="block-row"]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-block-id')));
const pageOrder = (page: Page) => page.locator('[data-recipe-page] [data-block]').evaluateAll((els) => els.map((e) => e.getAttribute('data-block')));

/** dnd-kit's keyboard sensor measures between moves; give it a frame or two per key. */
async function keys(page: Page, ...list: string[]) {
  for (const k of list) {
    await page.keyboard.press(k);
    await page.waitForTimeout(150);
  }
}

/** A real pointer drag (dnd-kit's mouse sensor needs movement past its 4px threshold). */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('drag: element not visible');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 8, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 4, { steps: 20 });
  await page.mouse.up();
  // dnd-kit swallows clicks for 50 ms after a drop (so the drop isn't also a click).
  await page.waitForTimeout(100);
}

test('setup: a family with an owner, an editor, a viewer and a recipe with photos', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת עמוד');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת עמוד' })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  const now = new Date();
  for (const [email, role] of [
    [EDITOR, 'editor'],
    [VIEWER, 'viewer'],
  ] as const) {
    const ctx = await browser.newContext({ locale: 'he-IL' });
    const p = await ctx.newPage();
    await signIn(p, email);
    const uid = await uidOf(p);
    await adminSet(`families/${familyId}/members/${uid}`, { uid, email, displayName: email.split('@')[0], role, joinedAt: now });
    await adminMerge(`users/${uid}`, { theme: 'light', textScale: 100, lastFamilyId: familyId, updatedAt: now, schemaVersion: 1 });
    await ctx.close();
  }
  const uid = await uidOf(page);
  const img = (name: string) => `families/${familyId}/${name}`;
  await adminSet(`families/${familyId}/recipes/${RID}`, {
    title: 'עוּגַת הַגְּבִינָה של סבתא שושנה',
    story: 'סבתא שושנה הייתה אופה את העוגה הזאת לשבועות, ואת המתכון כתבה על גב מעטפה מ-1974.',
    fromPerson: 'סבתא שושנה',
    servings: 12,
    prepMin: 30,
    cookMin: 60,
    kashrut: 'dairy',
    ingredientGroups: [
      { id: 'gBase0000001', title: 'לבסיס', items: [{ id: 'iBase0000001', qty: 200, unitId: null, name: 'ביסקוויטים', note: '' }, { id: 'iBase0000002', qty: 100, unitId: null, name: 'חמאה', note: 'מומסת' }] },
      { id: 'gFill0000001', title: 'למילוי', items: [{ id: 'iFill0000001', qty: 750, unitId: null, name: 'גבינה לבנה 5%', note: '' }] },
    ],
    steps: [
      { id: 'sStep0000001', text: 'מועכים את הביסקוויטים עם החמאה ומשטחים בתבנית.', timerSec: null, imageId: img('e2e_tall_step') },
      { id: 'sStep0000002', text: 'מערבבים את הגבינה עם הסוכר והביצים.', timerSec: null, imageId: null },
      { id: 'sStep0000003', text: 'אופים 60 דקות ב־160 מעלות ומצננים בתנור הפתוח.', timerSec: 3600, imageId: null },
    ],
    dietIds: [], occasionIds: [], courseIds: [], mainIngredientIds: [], cuisineIds: [],
    shabbatKeepWarm: false, makeAhead: true, servedCold: true, passover: null,
    coverImageId: img('e2e_wide_cover'),
    originalScanIds: [img('e2e_scan_1')],
    source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
    searchText: '',
    createdBy: uid, createdAt: now, updatedBy: uid, updatedAt: now,
    version: 1, schemaVersion: 2, deletedAt: null, deletedBy: null,
  });
});

test('a viewer has no page editor', async ({ browser, csp }) => {
  const page = await asUser(browser, VIEWER, csp.watch);
  await page.goto(`/#/recipe/${RID}`);
  await expect(page.getByRole('heading', { level: 1, name: /עוּגַת הַגְּבִינָה/ })).toBeVisible();
  await expect(page.getByRole('button', { name: RECIPE_MENU })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'עריכת עמוד' })).toHaveCount(0);
  await page.goto(`/#/recipe/${RID}/layout`);
  await expect(page.getByRole('heading', { level: 1, name: 'אין הרשאת עריכה' })).toBeVisible();
  await expect(page.getByTestId('block-row')).toHaveCount(0);
  await page.context().close();
});

test('mouse drag on the phone preview reorders; the saved order shows on a phone', async ({ browser, csp }) => {
  const page = await asUser(browser, OWNER, csp.watch);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/recipe/${RID}`);
  await recipeAction(page, 'עריכת עמוד');
  await expect(page.getByRole('heading', { level: 1, name: /עריכת עמוד/ })).toBeVisible();
  await expect(page.locator('[data-preview-frame] [data-empty-slot][data-block="tips"]')).toBeVisible(); // empty: a dashed slot
  await check(page, 'editor 1280');
  expect((await rowIds(page, 'block-order')).slice(0, 4)).toEqual(['hero', 'story', 'ingredients', 'steps']);

  await drag(page, page.getByRole('button', { name: 'גרירה: אופן ההכנה' }), page.getByRole('button', { name: 'גרירה: תמונה ראשית' }));
  await expect.poll(() => rowIds(page, 'block-order')).toEqual(['steps', 'hero', 'story', 'ingredients', 'serving', 'tips', 'notes', 'scans', 'gallery']);
  await expect.poll(() => pageOrder(page)).toEqual(['steps', 'hero', 'story', 'ingredients', 'serving', 'tips', 'notes', 'scans', 'gallery']);
  await page.getByRole('button', { name: 'שמירת העמוד' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'העמוד נשמר' })).toBeVisible();
  await expect.poll(async () => (await adminGet(`families/${familyId}/recipes/${RID}`))?.version?.integerValue).toBe('2');

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/#/recipe/${RID}`);
  await expect(page.locator('[data-columns="1"]')).toBeVisible();
  await expect.poll(() => pageOrder(page)).toEqual(['steps', 'hero', 'story', 'ingredients', 'scans']);
  await expect(page.locator('[data-block="tips"]')).toHaveCount(0); // empty blocks are not shown
  await check(page, 'recipe 360 after drag');
  await page.context().close();
});

test('keyboard: Space, arrows, Space; on two columns → moves to the column on its right; undo and redo', async ({ browser, csp }) => {
  const page = await asUser(browser, OWNER, csp.watch);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/recipe/${RID}/layout`);
  const order = () => rowIds(page, 'block-order');
  await expect.poll(order).toEqual(['steps', 'hero', 'story', 'ingredients', 'serving', 'tips', 'notes', 'scans', 'gallery']);

  // One list (phone): ↑ moves earlier, ←/→ do nothing.
  await page.getByRole('button', { name: 'גרירה: רכיבים' }).focus();
  await keys(page, 'Space');
  await keys(page, 'ArrowRight');
  await keys(page, 'ArrowUp');
  await keys(page, 'Space');
  await expect.poll(order).toEqual(['steps', 'hero', 'ingredients', 'story', 'serving', 'tips', 'notes', 'scans', 'gallery']);

  // Two columns (desktop preview). Classic puts the side column on the start side: the right.
  await page.getByRole('group', { name: 'גודל התצוגה' }).getByRole('button', { name: 'מחשב' }).click();
  await expect(page.getByTestId('block-columns')).toBeVisible();
  await expect.poll(() => rowIds(page, 'col-main')).toContain('steps');
  const side = await page.locator('[data-column="col-side"]').boundingBox();
  const main = await page.locator('[data-column="col-main"]').boundingBox();
  expect((side?.x ?? 0) > (main?.x ?? 0)).toBe(true); // RTL: the side column is on the right
  await page.getByRole('button', { name: 'גרירה: אופן ההכנה' }).focus();
  await keys(page, 'Space');
  await keys(page, 'ArrowRight');
  await keys(page, 'Space');
  await expect.poll(() => rowIds(page, 'col-side')).toContain('steps');
  await expect(page.locator('[data-preview-frame] [data-columns="2"]')).toBeVisible();

  await page.getByRole('button', { name: 'ביטול הפעולה האחרונה' }).click();
  await expect.poll(() => rowIds(page, 'col-main')).toContain('steps');
  await page.getByRole('button', { name: 'שחזור הפעולה' }).click();
  await expect.poll(() => rowIds(page, 'col-side')).toContain('steps');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+z');
  await expect.poll(() => rowIds(page, 'col-main')).toContain('steps');
  await page.keyboard.press('Control+z');
  await page.getByRole('group', { name: 'גודל התצוגה' }).getByRole('button', { name: 'טלפון' }).click();
  await expect.poll(order).toEqual(['steps', 'hero', 'story', 'ingredients', 'serving', 'tips', 'notes', 'scans', 'gallery']);
  await page.context().close();
});

test('hide, block titles, template, palette, aspect, focal point and a decoration; saved and shown', async ({ browser, csp }) => {
  const page = await asUser(browser, OWNER, csp.watch);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/recipe/${RID}/layout`);
  await page.getByRole('button', { name: 'הגדרות: רכיבים' }).click();
  await page.getByTestId('block-settings').getByLabel('כותרת הבלוק').fill('מה צריך');
  await page.getByRole('button', { name: 'הסתרה: הסיפור' }).click();
  await page.getByRole('button', { name: 'הגדרות: טיפים' }).click();
  await page.getByTestId('block-settings').getByLabel('הטקסט').fill('לא לפתוח את התנור באמצע, ו-2 כפות סוכר וניל בסוף.');

  await page.getByRole('button', { name: 'תבנית ועיצוב' }).click();
  await page.getByRole('radio', { name: /מגזין/ }).check();
  await page.getByRole('radio', { name: 'ים', exact: true }).check();

  await page.getByRole('button', { name: 'תמונות' }).click();
  await page.getByLabel('יחס: התמונה הראשית').selectOption('16:9');
  const picker = page.getByRole('button', { name: /נקודת המיקוד של התמונה הראשית/ });
  const photo = picker.locator('img');
  await expect(photo).toHaveJSProperty('complete', true);
  const box = await photo.boundingBox();
  if (!box) throw new Error('no focal picker');
  await photo.click({ position: { x: box.width * 0.2, y: box.height * 0.3 } });
  await expect(picker).toHaveAccessibleName(/(19|20|21)% מהשמאל, (29|30|31)% מלמעלה/); // ±1 px rounding of the click
  const [, fx, fy] = /(\d+)% מהשמאל, (\d+)% מלמעלה/.exec((await picker.getAttribute('aria-label')) ?? '') ?? [];

  await page.getByRole('button', { name: 'עיטורים' }).click();
  await page.getByRole('radio', { name: 'רימון', exact: true }).check({ force: true });
  await page.getByLabel('על מה').selectOption({ label: 'התמונה הראשית' });
  // On the magazine hero only the top corners are allowed (the title band is at the bottom), and
  // with the focal point at the top left, only the top right one is left.
  await expect(page.getByLabel('מיקום').locator('option')).toHaveText(['למעלה מימין']);
  await page.getByRole('button', { name: 'הוספת העיטור' }).click();
  await page.getByLabel('על מה').selectOption({ label: 'הכותרת "מה צריך"' });
  await page.getByRole('radio', { name: 'פרוסת עוגה', exact: true }).check({ force: true });
  await page.getByRole('button', { name: 'הוספת העיטור' }).click();
  await expect(page.getByTestId('decor-row')).toHaveCount(2);
  await check(page, 'editor with design');

  await page.getByRole('button', { name: 'שמירת העמוד' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'העמוד נשמר' })).toBeVisible();

  for (const width of [360, 1440]) {
    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`/#/recipe/${RID}`);
      const root = page.locator('[data-recipe-page]');
      await expect(root).toHaveAttribute('data-template', 'magazine');
      await expect(root).toHaveAttribute('data-palette', 'teal');
      await expect(page.locator('[data-over-image] [data-scrim] h1')).toContainText('עוּגַת הַגְּבִינָה');
      await expect(page.getByRole('heading', { name: 'מה צריך' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'הסיפור' })).toHaveCount(0);
      await expect(page.getByText('לא לפתוח את התנור באמצע')).toBeVisible();
      await expect(page.locator('[data-over-image] [data-decor]')).toHaveCount(1);
      await expect(page.locator('[data-block="ingredients"] [data-decor]')).toHaveCount(1);
      const hero = page.locator('[data-over-image] img');
      expect(await hero.evaluate((i) => (i as HTMLImageElement).style.objectPosition)).toBe(`${fx}% ${fy}%`);
      await check(page, `recipe ${width} ${theme}`);
    }
  }
  await page.context().close();
});

test('live layout guards: a warning names the problem and highlights it; saving is still allowed', async ({ browser, csp }) => {
  const page = await asUser(browser, OWNER, csp.watch);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/recipe/${RID}/layout`);
  await expect(page.getByRole('status').filter({ hasText: 'לא נמצאו בעיות' })).toBeVisible();
  // Simulate a layout bug inside the preview: a heading pushed past the frame.
  await page.evaluate(() => {
    const h = document.createElement('h3');
    h.textContent = 'כותרת שבורה שחורגת מהמסגרת';
    h.style.marginInlineStart = '-30rem';
    document.querySelector('[data-preview-frame] [data-recipe-page]')?.append(h);
  });
  await page.getByRole('button', { name: 'הסתרה: הערות' }).click(); // any change re-runs the guards
  const warnings = page.getByTestId('layout-warnings');
  await expect(warnings).toContainText('הכותרת חורגת מהמסגרת בטלפון');
  await expect(page.locator('[data-preview-frame] h3[data-guard-hit]')).toHaveCount(1);
  await page.getByRole('button', { name: 'שמירת העמוד' }).click();
  await expect(page.getByRole('status').filter({ hasText: /העמוד נשמר, עם/ })).toBeVisible();
  await expect(page.getByTestId('save-warnings')).toContainText('הכותרת חורגת מהמסגרת במחשב'); // all three sizes are checked when saving
  await page.context().close();
});

test('two editors at once: the second sees "העמוד השתנה, לרענן?" instead of overwriting', async ({ browser, csp }) => {
  const mine = await asUser(browser, OWNER, csp.watch);
  await mine.goto(`/#/recipe/${RID}/layout`);
  await mine.getByRole('button', { name: 'הסתרה: גלריה' }).click();

  const theirs = await asUser(browser, EDITOR, csp.watch);
  await theirs.goto(`/#/recipe/${RID}/layout`);
  await theirs.getByRole('button', { name: 'הצגה: הסיפור' }).click();
  await theirs.getByRole('button', { name: 'שמירת העמוד' }).click();
  await expect(theirs.getByRole('status').filter({ hasText: 'העמוד נשמר' })).toBeVisible();

  await expect(mine.getByRole('alert').filter({ hasText: 'העמוד השתנה, לרענן?' })).toBeVisible();
  await mine.getByRole('button', { name: 'רענון לגרסה שלהם' }).click();
  await expect(mine.getByRole('alert').filter({ hasText: 'העמוד השתנה' })).toHaveCount(0);
  await expect(mine.getByRole('button', { name: 'הסתרה: הסיפור' })).toBeVisible(); // their change
  await expect(mine.getByRole('button', { name: 'הסתרה: גלריה' })).toBeVisible(); // mine dropped
  await mine.context().close();
  await theirs.context().close();
});

test('print: A4, photos kept whole and no orphan headings; the app chrome is hidden', async ({ browser, csp }) => {
  const page = await asUser(browser, OWNER, csp.watch);
  await page.setViewportSize({ width: 703, height: 1031 }); // A4 minus 12 mm margins, at 96 dpi
  await page.goto(`/#/recipe/${RID}`);
  await expect(page.locator('[data-recipe-page]')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByRole('button', { name: RECIPE_MENU })).toBeHidden();
  await expect(page.locator('[data-columns="2"]')).toBeVisible(); // the template's two columns fit A4 at 100%
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const report = await runGuards(page, { print: { pageHeightPx: 1031 } });
  expect(report.violations, formatViolations(report.violations)).toEqual([]);
  const pdf = await page.pdf({ format: 'A4', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
  expect(pdf.byteLength).toBeGreaterThan(10_000);
  await page.context().close();
});

// Hand-over screenshots (not assertions): `SCREENS_DIR=<folder> npx playwright test --project=page-editor`.
test('screenshots for the hand-over at three widths', async ({ browser, csp }) => {
  const dir = process.env.SCREENS_DIR;
  test.skip(!dir, 'only when SCREENS_DIR is set');
  const page = await asUser(browser, OWNER, csp.watch);
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/#/recipe/${RID}/layout`);
    await expect(page.locator('[data-preview-frame] [data-recipe-page]')).toBeVisible();
    if (width === 1440) await page.getByRole('group', { name: 'גודל התצוגה' }).getByRole('button', { name: 'מחשב' }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/editor-${width}.png`, fullPage: true });
    await page.goto(`/#/recipe/${RID}`);
    await expect(page.locator('[data-recipe-page]')).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/recipe-${width}.png` });
  }
  await page.context().close();
});
