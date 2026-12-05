import AxeBuilder from '@axe-core/playwright';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { adminFamilyIdOf, adminGet, adminOptionLabelsInOrder, requestAndOpenLink, seedCreators, signIn } from './support/emulator';
import { runGuards } from './support/guards';
import { RECIPE_MENU, recipeAction } from './support/recipeMenu';

// Phase 2 flows against the emulators: recipe CRUD, trash, viewer, categories, diet, conflicts.
// Runs after family.spec.ts (its own project), so the emulators are not reset under it.
test.describe.configure({ mode: 'serial' });

const OWNER = 'ima.yafa@example.com';
const EDITOR = 'dod.moshe@example.com';
const VIEWER = 'neched.ari@example.co.il';

test.beforeAll(async () => {
  await seedCreators([OWNER]);
});

async function newPage(browser: Browser, watch: (ctx: BrowserContext) => Promise<void>): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'he-IL' });
  await watch(ctx);
  return ctx.newPage();
}

async function check(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .options({ preload: false })
    .analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
  expect(serious, label).toEqual([]);
}

const pressed = (l: Locator) => expect(l).toHaveAttribute('aria-pressed', 'true');
const notPressed = (l: Locator) => expect(l).toHaveAttribute('aria-pressed', 'false');

async function fillRow(page: Page, index: number, qty: string, name: string, unit?: string) {
  const row = page.getByTestId('ingredient-row').nth(index);
  await row.getByLabel('כמות').fill(qty);
  if (unit) await row.getByLabel('יחידה').selectOption({ label: unit });
  await row.getByRole('textbox', { name: 'רכיב', exact: true }).fill(name);
}

async function inviteLink(page: Page, email: string, role: 'editor' | 'viewer'): Promise<string> {
  await page.goto('/#/family');
  await page.getByLabel('המייל של המוזמן/ת').fill(email);
  await page.getByLabel('הרשאה', { exact: true }).selectOption(role);
  await page.getByRole('button', { name: 'יצירת קישור הזמנה' }).click();
  return ((await page.getByTestId('invite-link').textContent()) ?? '').trim();
}

async function join(browser: Browser, watch: (ctx: BrowserContext) => Promise<void>, link: string, email: string): Promise<Page> {
  const p = await newPage(browser, watch);
  await p.goto(link);
  await requestAndOpenLink(p, email);
  await p.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await p.getByRole('link', { name: 'לספר' }).click();
  return p;
}

test('owner creates, views, edits, trashes, restores and purges a recipe', async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת אברהם');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת אברהם' })).toBeVisible();
  await expect(page.getByText('עדיין אין מתכונים בספר')).toBeVisible();

  // The family's option lists were seeded with generated IDs and system keys.
  const familyId = await adminFamilyIdOf(OWNER);
  expect(await adminGet(`families/${familyId}/options/diet`)).not.toBeNull();

  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'מתכון חדש' })).toBeVisible();
  await check(page, 'editor (new)');

  // Saving without a title shows the error summary and focuses it.
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'צריך לתת למתכון שם' })).toBeVisible();

  await page.getByLabel('שם המתכון').fill('קוּבֶּה סֶלֶק של סבתא');
  await page.getByLabel('ממי הגיע המתכון').fill('סבתא נעימה');
  await page.getByLabel('מנות').fill('8');
  await page.getByLabel('שם הקבוצה (לא חובה)').fill('לבצק');
  await fillRow(page, 0, '2', 'סולת', 'כוס');
  await page.getByRole('button', { name: 'הוספת רכיב' }).click();
  await expect(page.getByTestId('ingredient-row').nth(1).getByRole('textbox', { name: 'רכיב', exact: true })).toBeFocused();
  await fillRow(page, 1, '1½', 'מים', 'כוס');
  await page.getByRole('button', { name: 'קבוצת רכיבים חדשה' }).click();
  await page.getByLabel('שם הקבוצה (לא חובה)').nth(1).fill('למילוי');
  await fillRow(page, 2, '500', 'בשר בקר טחון', 'גרם');
  const step = (n: number) => page.getByRole('textbox', { name: `שלב ${n}`, exact: true });
  await step(1).fill('לשים בצק רך מהסולת והמים');
  await page.getByRole('button', { name: 'הוספת שלב' }).click();
  await step(2).fill('ממלאים ומבשלים במרק הסלק');
  await page.getByLabel('טיימר (דקות, לא חובה)').nth(1).fill('40');
  // Reorder steps with the buttons.
  await page.getByRole('button', { name: 'הזזה למעלה: שלב 2' }).click();
  await expect(step(1)).toHaveValue('ממלאים ומבשלים במרק הסלק');
  await page.getByRole('button', { name: 'הזזה למטה: שלב 1' }).click();
  await page.getByRole('button', { name: 'בשרי' }).click();
  await page.getByRole('button', { name: 'מרקים' }).click();
  await page.getByRole('button', { name: 'עיראקי' }).click();
  await page.getByRole('button', { name: 'ערב שבת' }).click();
  await page.getByLabel('מתאים לפלטה או לבלך (נשאר חם בשבת)').check();
  await check(page, 'editor (filled)');
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'קוּבֶּה סֶלֶק של סבתא' })).toBeVisible();
  const tags = page.getByRole('list', { name: 'תגיות' });
  for (const t of ['בשרי', 'מרקים', 'עיראקי', 'ערב שבת', 'מתאים לפלטה']) await expect(tags).toContainText(t);
  await expect(page.getByRole('heading', { name: 'למילוי' })).toBeVisible();
  const ingredients = page.getByRole('region', { name: 'רכיבים' });
  await expect(ingredients.getByRole('listitem').first()).toHaveText(/2 כוס\s*סולת/);
  await expect(ingredients.getByRole('listitem').nth(1)).toContainText('1½ כוס');
  await expect(page.getByRole('region', { name: 'אופן ההכנה' }).getByRole('listitem').first()).toContainText('לשים בצק רך');
  await check(page, 'recipe page');

  // Edit: title change, version goes to 2.
  await recipeAction(page, 'עריכה');
  await page.getByLabel('שם המתכון').fill('קובה סלק של סבתא נעימה');
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'קובה סלק של סבתא נעימה' })).toBeVisible();
  const recipeId = page.url().split('/').pop() ?? '';
  // The save is instant (C3): the page shows the new title before the server has the write.
  await expect.poll(async () => (await adminGet(`families/${familyId}/recipes/${recipeId}`))?.version?.integerValue).toBe('2');

  // Home list with chips and combined filters across axes.
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await expect(page.getByTestId('recipe-card')).toHaveCount(1);
  await page.getByText('סינון').click();
  await page.getByRole('button', { name: 'מרקים' }).click();
  await page.getByRole('button', { name: 'פרווה' }).click();
  await expect(page.getByTestId('recipe-card')).toHaveCount(0);
  await page.getByRole('button', { name: 'פרווה' }).click();
  await page.getByRole('button', { name: 'בשרי' }).click();
  await expect(page.getByTestId('recipe-card')).toHaveCount(1);
  // UX B2 caps the open filter panel to the window, so the guard runs at the 720 px window itself
  // (A6 had to give it a 1100 px one).
  await check(page, 'home with filters');
  await page.getByRole('button', { name: 'ניקוי הסינון' }).click();

  // Delete = move to the trash, then restore, then purge (owner).
  await page.getByRole('link', { name: 'קובה סלק של סבתא נעימה' }).click();
  await recipeAction(page, 'מחיקה'); // UX C3: no confirm step, an undo bar instead
  await expect(page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' })).toBeVisible();
  await expect(page.getByText('עדיין אין מתכונים בספר')).toBeVisible();
  await page.getByRole('link', { name: 'סל המחזור' }).click();
  await expect(page.getByTestId('trash-row')).toContainText('יימחק לגמרי בעוד 30 ימים');
  await check(page, 'trash');
  await page.getByRole('button', { name: 'שחזור: קובה סלק של סבתא נעימה' }).click();
  await expect(page.getByText('סל המחזור ריק.')).toBeVisible();
  await page.goto(`/#/recipe/${recipeId}`);
  await recipeAction(page, 'מחיקה');
  await expect(page.getByText('עדיין אין מתכונים בספר')).toBeVisible();
  await page.goto('/#/trash');
  await page.getByRole('button', { name: 'מחיקה לצמיתות: קובה סלק של סבתא נעימה' }).click();
  await page.getByRole('button', { name: 'כן, למחוק' }).click();
  await expect(page.getByText('סל המחזור ריק.')).toBeVisible();
  // The list empties from Firestore's local cache (latency compensation) before the delete reaches
  // the server, so wait for the server to confirm instead of reading it once (a race on slow CI).
  await expect.poll(() => adminGet(`families/${familyId}/recipes/${recipeId}`)).toBeNull();
});

test('unsaved changes are guarded', async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('טיוטה');
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('יש שינויים שלא נשמרו');
  await page.getByRole('button', { name: 'המשך עריכה' }).click();
  await expect(page.getByLabel('שם המתכון')).toHaveValue('טיוטה');
  await page.getByRole('link', { name: 'ביטול' }).click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת אברהם' })).toBeVisible();
});

test('diet is suggested from the ingredients and never overrides a choice', async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('סלט עגבניות');
  const hint = page.getByTestId('diet-suggestion');
  await expect(page.getByText('כשתוסיפו רכיבים')).toBeVisible();
  await fillRow(page, 0, '4', 'עַגְבָנִיּוֹת');
  await page.getByRole('button', { name: 'הוספת רכיב' }).click();
  await fillRow(page, 1, '2', 'Olive oil', 'כף');
  await expect(hint).toContainText('טבעוני');
  const vegan = page.getByRole('button', { name: 'טבעוני' });
  const vegetarian = page.getByRole('button', { name: 'צמחוני' });
  await notPressed(vegan); // suggestion only, never applied by itself
  await page.getByRole('button', { name: 'סימון לפי ההצעה' }).click();
  await pressed(vegan);
  await pressed(vegetarian); // vegan ⇒ vegetarian

  // An unknown ingredient makes the answer "unknown", without guessing.
  await page.getByRole('button', { name: 'הוספת רכיב' }).click();
  await fillRow(page, 2, '1', 'תערובת קרמבל זהב');
  await expect(hint).toContainText('תערובת קרמבל זהב');

  // Adding an egg: the hint changes, the person's choice stays, and a contradiction is flagged.
  await page.getByRole('button', { name: 'הוספת רכיב' }).click();
  await fillRow(page, 3, '2', 'ביצים');
  await expect(hint).toContainText('לא טבעוני');
  await expect(hint).toContainText('הבחירה שלכם נשמרת');
  await pressed(vegan);

  // Kashrut conflict: vegan marked dairy.
  await page.getByRole('button', { name: 'חלבי' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'טבעוני' })).toBeVisible();
  await page.getByRole('button', { name: 'פרווה' }).click();
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'סלט עגבניות' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'תגיות' })).toContainText('טבעוני');
  // UX C3: the page shows the recipe before the server has it. The categories test below uses this
  // salad from a new browser context, so wait for the server (closing the page first can drop the write).
  const salad = page.url().split('/').pop() ?? '';
  const familyId = await adminFamilyIdOf(OWNER);
  await expect.poll(() => adminGet(`families/${familyId}/recipes/${salad}`), { timeout: 30_000 }).not.toBeNull();
});

test('categories: add, duplicates after normalisation, rename, archive when in use', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/categories');
  await expect(page.getByRole('heading', { level: 1, name: 'ניהול קטגוריות' })).toBeVisible();
  await check(page, 'categories');
  const add = page.getByLabel('ערך חדש');
  await add.fill('פשטידות');
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(page.getByTestId('option-row').last()).toContainText('פשטידות');

  // "מָרָק" collides with the seeded "מרקים" after normalisation.
  await add.fill('מָרָק');
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('כבר יש ברשימה ערך כזה');
  await expect(page.getByTestId('option-row').filter({ hasText: 'מָרָק' })).toHaveCount(0);

  // Rename.
  await page.getByRole('button', { name: 'שינוי שם: פשטידות' }).click();
  await page.getByLabel('שם חדש').fill('פשטידות וקישים');
  await page.getByRole('button', { name: 'שמירה' }).click();
  await expect(page.getByTestId('option-row').filter({ hasText: 'פשטידות וקישים' })).toHaveCount(1);

  // Keyboard reorder with the move buttons; the order persists after reload.
  await page.getByRole('button', { name: 'הזזה למעלה: פשטידות וקישים' }).click();
  const labels = async () => page.getByTestId('option-label').allTextContents();
  const before = await labels();
  // The move is applied from the local cache first; reloading before the server has it can drop
  // the queued write (seen on Linux CI, run 42435609723). Wait for the server's order, then reload.
  const familyId = await adminFamilyIdOf(OWNER);
  await expect.poll(() => adminOptionLabelsInOrder(familyId, 'course')).toEqual(before);
  await page.reload();
  await expect.poll(labels).toEqual(before);

  // Unused, no system key: deleted after confirmation.
  await page.getByRole('button', { name: 'הסרה: פשטידות וקישים' }).click();
  await page.getByRole('button', { name: 'מחיקה לצמיתות: פשטידות וקישים' }).click();
  await expect(page.getByTestId('option-row').filter({ hasText: 'פשטידות וקישים' })).toHaveCount(0);

  // In use ("סלטים" isn't used, so tag the salad first): archived, still shown on the recipe.
  await page.goto('/#/');
  await page.getByRole('link', { name: 'סלט עגבניות' }).click();
  await recipeAction(page, 'עריכה');
  await page.getByRole('button', { name: 'סלטים' }).click();
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('list', { name: 'תגיות' })).toContainText('סלטים');
  await page.goto('/#/categories');
  await page.getByRole('button', { name: 'הסרה: סלטים' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'הועבר לארכיון' })).toBeVisible();
  await page.getByTestId('archive').locator('summary').click();
  await expect(page.getByTestId('archived-row')).toContainText('סלטים');
  // Re-adding an archived label is a duplicate too.
  await add.fill('סלט');
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('בארכיון');
  await page.goto('/#/');
  await page.getByRole('link', { name: 'סלט עגבניות' }).click();
  await expect(page.getByRole('list', { name: 'תגיות' })).toContainText('סלטים');
});

test('a viewer reads but cannot create, edit, delete or manage categories', async ({ page, browser, csp }) => {
  await signIn(page, OWNER);
  const link = await inviteLink(page, VIEWER, 'viewer');
  const viewer = await join(browser, csp.watch, link, VIEWER);
  await expect(viewer.getByTestId('recipe-card')).toHaveCount(1);
  await expect(viewer.getByRole('link', { name: 'מתכון חדש' })).toHaveCount(0);
  await viewer.getByRole('link', { name: 'סלט עגבניות' }).click();
  await expect(viewer.getByRole('heading', { level: 1, name: 'סלט עגבניות' })).toBeVisible();
  await expect(viewer.getByRole('button', { name: RECIPE_MENU })).toHaveCount(0);
  await expect(viewer.getByRole('link', { name: 'עריכה' })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'מחיקה' })).toHaveCount(0);
  await check(viewer, 'viewer recipe page');
  const id = viewer.url().split('/').pop() ?? '';
  await viewer.goto(`/#/recipe/${id}/edit`);
  await expect(viewer.getByRole('heading', { level: 1, name: 'אין הרשאת עריכה' })).toBeVisible();
  await viewer.goto('/#/recipe/new');
  await expect(viewer.getByRole('heading', { level: 1, name: 'אין הרשאת עריכה' })).toBeVisible();
  await viewer.goto('/#/categories');
  await expect(viewer.getByText('רק בעלים ועורכים יכולים לערוך')).toBeVisible();
  await expect(viewer.getByLabel('ערך חדש')).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: /^הסרה:/ })).toHaveCount(0);
  await check(viewer, 'viewer categories');
});

test('two editors: the second save gets a conflict warning instead of overwriting', async ({ page, browser, csp }) => {
  await signIn(page, OWNER);
  const link = await inviteLink(page, EDITOR, 'editor');
  const editor = await join(browser, csp.watch, link, EDITOR);

  await page.goto('/#/');
  await page.getByRole('link', { name: 'סלט עגבניות' }).click();
  const id = page.url().split('/').pop() ?? '';
  await recipeAction(page, 'עריכה');
  await page.getByLabel('ממי הגיע המתכון').fill('אמא יפה');

  await editor.goto(`/#/recipe/${id}/edit`);
  await editor.getByLabel('ממי הגיע המתכון').fill('דוד משה');
  await editor.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(editor.getByText('המתכון של')).toContainText('דוד משה');

  // The owner is still editing an older version: warned live.
  const warn = page.getByRole('alert').filter({ hasText: 'מישהו אחר במשפחה שמר שינויים' });
  await expect(warn).toBeVisible();
  await page.getByRole('button', { name: 'שמירת הגרסה שלי בכל זאת' }).click();
  await expect(page.getByText('המתכון של')).toContainText('אמא יפה');
});

test('home actions: one swipeable row on phones, wrapping on wide screens (ui-1113)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page, OWNER);
  const row = page.getByRole('navigation', { name: 'פעולות בספר' });
  // UX B1: "מתכון חדש", "יועץ", "רשימת קניות" and "תכנון שבועי" moved to the bottom bar on phones.
  const first = row.getByRole('link', { name: 'ייבוא מתכון' });
  const last = row.getByRole('link', { name: 'ניהול המשפחה' });
  await expect(first).toBeInViewport();
  // One line: every action sits on the first action's row, and the row scrolls inside itself.
  const tops = await row.getByRole('link').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  const m = await row.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, fadeEnd: el.hasAttribute('data-fade-end'), fadeStart: el.hasAttribute('data-fade-start') }));
  expect(m.sw).toBeGreaterThan(m.cw);
  expect(m).toMatchObject({ fadeEnd: true, fadeStart: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  for (const link of await row.getByRole('link').all()) {
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(last).not.toBeInViewport({ ratio: 1 });
  // Keyboard: focusing the last action scrolls it into view.
  await last.focus();
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(row).toHaveAttribute('data-fade-start', '');
  await check(page, 'home actions 360 scrolled');

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(row).not.toHaveAttribute('data-fade-end');
  expect(await row.evaluate((el) => getComputedStyle(el).flexWrap)).toBe('wrap');

  // Opt-in evidence for reviews: UI_SHOTS=<dir> saves the top of the home page per width and theme.
  const shots = process.env.UI_SHOTS;
  if (shots) {
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [360, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await row.evaluate((el) => el.scrollTo({ left: 0 }));
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${shots}/home-actions-${width}-${theme}.png` });
        await check(page, `home actions ${width} ${theme}`);
      }
    }
    await page.setViewportSize({ width: 360, height: 800 });
    await first.focus(); // last is still focused from above; move away so focusing it scrolls again
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${shots}/home-actions-360-dark-scrolled-end.png` });
  }
});

test('a slow phone: an edit saved right after navigating is saved and shown at once (ui-1113, CI 43407944977)', async ({ page }) => {
  // Before the fix, each navigation remounted the signed-in app and fed the pages from the local
  // snapshot copy (Timestamps as plain maps) until Firestore answered; on a slow CPU the save came
  // first and the rules refused it ("אין לכם הרשאה"). 6x CPU throttling reproduces it every time.
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('עוגת תפוזים של דודה רחל');
  await page.getByRole('textbox', { name: 'שלב 1', exact: true }).fill('מערבבים ואופים 40 דקות');
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת תפוזים של דודה רחל' })).toBeVisible();
  const recipeId = page.url().split('/').pop() ?? '';
  const familyId = await adminFamilyIdOf(OWNER);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await recipeAction(page, 'עריכה');
  await page.getByLabel('שם המתכון').fill('עוגת תפוזים של דודה רחל, בלי סוכר');
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת תפוזים של דודה רחל, בלי סוכר' })).toBeVisible({ timeout: 15_000 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  // CI 43589050351: on a slow runner the create could still be unconfirmed when the edit was saved; the
  // edit wrote createdAt = null and was refused (the error bar showed, the server kept version 1). The
  // editor now waits for the create first. The server's answer may take a while on that runner.
  await expect.poll(async () => (await adminGet(`families/${familyId}/recipes/${recipeId}`))?.version?.integerValue, { timeout: 30_000 }).toBe('2');
  await expect(page.getByTestId('toast'), 'no "השמירה נכשלה" bar').toHaveCount(0);
});
