import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { formatViolations } from '../src/layout-guards/format';
import { expect, test } from './support/csp';
import { adminDelete, adminFamilyIdOf, adminGet, adminListOptions, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { fakeCloudinary } from './support/cloudinary';
import { DAYS, addWeeks, defaultMealId, mealsForDay, weekIdOf } from '../src/planner/week';
import { FEEDBACK_TONES, MELODY_NOTES, MELODY_REPEATS } from '../src/cook/alarm';
import { SPEAKING_TAIL_MS } from '../src/cook/speakingGate';
import { runGuards } from './support/guards';
import { RECIPE_MENU, openRecipeMenu, recipeAction } from './support/recipeMenu';

// UX package A (UX_PLAN.md): quantity order, the recipe page action menu, the advisor's folded
// privacy note, the shared link starting the import, app icon shortcuts, home tweaks.
// UX package B: the bottom navigation bar (B1), the compact home (B2).
// Every test ends with the layout guards at 390x844 and 1280x800 (see `guards`).
test.describe.configure({ mode: 'serial' });

// Cook mode reads its steps aloud and prefetches the next ones through the Worker's /ai/tts. It has its own
// per-user budgets (TTS_LIMITER, 30 a minute, and a daily cap), apart from the import's, but every signed-in test
// here is the same user, so the many cook-mode pages of this file would still use the readout's budget up.
// Cook-mode tests that do not test the readout therefore get a short audio answer without touching the Worker;
// the voice tests use the Worker and the fake Gemini (`trackReadout`).
const TTS_URL = '**/ai/tts';
const TTS_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
test.beforeEach(async ({ page }) => {
  await page.route(TTS_URL, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: TTS_CORS })
      : route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: TTS_CORS,
          body: JSON.stringify({ audio: Buffer.alloc(2 * 1200).toString('base64'), mimeType: 'audio/L16;codec=pcm;rate=24000', sampleRate: 24000 }),
        }),
  );
});

// A full run starts this file twice at once against the same emulators: the chromium `ux` project
// and the `webkit` project. Each project has its own people (and so its own books), or the second
// one to sign in finds the first one's book and never sees the "new book" form.
let who = '';
const person = (local: string): string => `${local}${who}@example.com`;
let OWNER = '';
let VIEWER = '';
// eslint-disable-next-line no-empty-pattern -- Playwright reads fixtures from the first argument
test.beforeAll(({}, info) => {
  who = info.project.name === 'ux' ? '' : `-${info.project.name}`;
  OWNER = person('ima.sefer-ux');
  VIEWER = person('saba.sefer-ux');
});
const FAMILY = 'משפחת לוי הרחבה';
const R = {
  chamin: 'rChaminUXE2E00000001',
  salad: 'rSaladUXE2E000000001',
  long: 'rLongUXE2E000000000001',
  kugel: 'rKugelUXE2E000000001',
  soup: 'rSoupUXE2E0000000001',
};
let familyId = '';
let units: Record<string, string> = {};

/** Layout guards at a phone and a desktop size, on the current page. */
async function guards(page: Page, label: string) {
  const before = page.viewportSize();
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    // A rendering update at the bottom before going back up: a `content-visibility: auto` tile (UX D4)
    // keeps the size it last had on screen while it is off screen, and only one drawn at THIS width
    // has the right one. WebKit's check above is true at once, so without the frames it scrolled back
    // first and the last tile kept its phone height at 1280 px (its card text then measured as cut off).
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await page.evaluate(() => window.scrollTo(0, 0));
    const report = await runGuards(page);
    expect(report.violations, `${label} @${size.width}px\n${formatViolations(report.violations)}`).toEqual([]);
  }
  // Back to the size the test was using (the bottom bar exists on a phone only).
  if (before) await page.setViewportSize(before);
}

let n = 0;
const item = (qty: number | null, unit: string | null, name: string, note = '') => ({ id: `i${++n}ux${'x'.repeat(9)}`, qty, unitId: unit ? (units[unit] ?? null) : null, name, note });
const group = (items: unknown[]) => [{ id: `g${++n}ux000000`, title: '', items }];
const step = (text: string) => ({ id: `s${++n}ux000000`, text, timerSec: null, imageId: null });
function recipe(title: string, extra: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    title,
    story: '',
    fromPerson: '',
    servings: 6,
    prepMin: null,
    cookMin: null,
    kashrut: null,
    ingredientGroups: [],
    steps: [],
    dietIds: [],
    occasionIds: [],
    courseIds: [],
    mainIngredientIds: [],
    cuisineIds: [],
    shabbatKeepWarm: false,
    makeAhead: false,
    servedCold: false,
    passover: null,
    coverImageId: null,
    originalScanIds: [],
    source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
    searchText: '',
    createdBy: 'uSeedUxPackageA0000',
    createdAt: now,
    updatedBy: 'uSeedUxPackageA0000',
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  };
}

/** A member of the main family, signed in in their own browser context. */
async function memberPage(browser: Browser, csp: { watch: (c: BrowserContext) => Promise<void> }, email: string, role: 'viewer' | 'editor', name: string) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' });
  await csp.watch(ctx);
  const page = await ctx.newPage();
  await signIn(page, email);
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/members/${uid}`, { uid, email, displayName: name, role, joinedAt: new Date() });
  await page.goto('/#/');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: FAMILY })).toBeVisible();
  return { ctx, page, uid };
}

test('setup: a family with recipes', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill(FAMILY);
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: FAMILY })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  units = Object.fromEntries((await adminListOptions(familyId, 'unit')).filter((u) => u.systemKey).map((u) => [u.systemKey as string, u.id]));
  const base = `families/${familyId}/recipes`;
  await adminSet(`${base}/${R.chamin}`, recipe('חמין של שבת', {
    fromPerson: 'סבתא רבקה',
    servings: 8,
    ingredientGroups: group([item(1, 'kg', 'בשר בקר'), item(6, 'piece', 'ביצים'), item(0.5, 'cup', 'Tahini'), item(2, 'tbsp', 'שמן זית', 'לטיגון')]),
    steps: [step('מסדרים בסיר את כל המצרכים.'), step('מבשלים כל הלילה על הפלטה.')],
  }));
  await adminSet(`${base}/${R.salad}`, recipe('סלט חצילים של אמא', { ingredientGroups: group([item(2, 'piece', 'חצילים')]), steps: [step('קולים את החצילים.')] }));
  // Two more, so the home page of this family has five photo-less recipes (B2: three must fit a phone screen).
  await adminSet(`${base}/${R.kugel}`, recipe('קוגל תפוחי אדמה', { kashrut: 'parve', prepMin: 20, cookMin: 75, servings: 10, ingredientGroups: group([item(1, 'kg', 'תפוחי אדמה')]), steps: [step('מערבבים ואופים.')] }));
  await adminSet(`${base}/${R.soup}`, recipe('מרק עוף של סבתא', { kashrut: 'meat', prepMin: 30, cookMin: 120, ingredientGroups: group([item(1, 'piece', 'עוף שלם')]), steps: [step('מבשלים שעתיים.')] }));
  // A long story pushes the ingredients and the steps below the fold (the jump links have work to do).
  await adminSet(`${base}/${R.long}`, recipe('עוגת מרציפן של סבתא רוחמה', {
    story: 'בכל יום שישי בבוקר הבית התמלא בריח של שקדים וסוכר. '.repeat(60),
    ingredientGroups: group([item(250, 'g', 'שקדים טחונים'), item(3, 'piece', 'ביצים')]),
    steps: [step('טוחנים את השקדים.'), step('אופים 40 דקות.')],
  }));
  await page.reload();
  await expect(page.getByRole('link', { name: /חמין של שבת/ })).toBeVisible();
});

test('A1: the recipe page reads "1 ק״ג בשר בקר" (quantity right of unit), the count unit is not shown', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}`);
  const rows = page.locator('[data-block="ingredients"] li');
  await expect(rows.first()).toContainText('בשר בקר');
  const qty = rows.first().locator('[data-qty]');
  const unit = qty.locator('xpath=following-sibling::bdi[1]');
  await expect(unit).toHaveText('ק״ג');
  const qBox = await qty.boundingBox();
  const uBox = await unit.boundingBox();
  if (!qBox || !uBox) throw new Error('no boxes');
  expect(qBox.x, 'RTL row: the quantity comes first, so its box starts after the unit box on the x axis').toBeGreaterThan(uBox.x);
  // "6 ביצים": the plain count unit adds no word.
  await expect(rows.nth(1)).toHaveText('6ביצים');
  // The English name keeps its own direction.
  await expect(rows.nth(2).locator('[data-qty]')).toHaveText('½');
  await guards(page, 'recipe page');
});

test('A2: cook mode is the first (primary) action, the other actions live in one overflow menu', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}`);
  const actions = page.getByTestId('recipe-actions');
  await expect(actions.getByRole('link').first()).toHaveText('מצב בישול');
  await expect(actions.getByRole('link', { name: 'מצב בישול' })).toHaveClass(/bg-accent/);
  await expect(actions.getByRole('link', { name: 'לרשימת הקניות' })).toBeVisible();
  // The old direct buttons are gone from the page.
  await expect(page.getByRole('link', { name: 'עריכה', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'מחיקה', exact: true })).toHaveCount(0);

  const trigger = page.getByRole('button', { name: RECIPE_MENU });
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect((await trigger.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const menu = page.getByRole('menu', { name: RECIPE_MENU });
  await expect(menu.getByRole('menuitem')).toHaveText(['עריכה', 'עריכת עמוד', 'הוספה לתכנון השבועי', 'מחיקה']);
  // The menu stays inside the phone's viewport.
  const box = await menu.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // At the largest text size the button row wraps, yet the menu still stays on the screen.
  const uid = await uidOf(page);
  await adminMerge(`users/${uid}`, { textScale: 150, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  await trigger.click();
  const big = await menu.boundingBox();
  expect(big && big.x >= 0 && big.x + big.width <= 390, `menu box ${JSON.stringify(big)}`).toBe(true);
  await page.keyboard.press('Escape');
  await adminMerge(`users/${uid}`, { textScale: 100, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '16px');

  await trigger.click();
  await page.mouse.click(4, 600); // the page gutter: outside the menu (which covers the title while open)
  await expect(menu).toHaveCount(0);

  // "מחיקה" has no confirm step since C3: it moves the recipe to the bin and offers an undo (see the C3 tests).
  await openRecipeMenu(page);
  await page.getByRole('menuitem', { name: 'עריכת עמוד' }).click();
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.chamin}/layout$`));
  await page.goto(`/#/recipe/${R.chamin}`);
  await guards(page, 'recipe page with the menu');
});

test('A2: a viewer sees no overflow menu', async ({ browser, csp }) => {
  const v = await memberPage(browser, csp, VIEWER, 'viewer', 'סבא משה');
  await v.page.setViewportSize({ width: 390, height: 844 });
  await v.page.goto(`/#/recipe/${R.chamin}`);
  await expect(v.page.getByRole('heading', { level: 1, name: 'חמין של שבת' })).toBeVisible();
  await expect(v.page.getByTestId('recipe-actions').getByRole('link', { name: 'מצב בישול' })).toBeVisible();
  await expect(v.page.getByRole('button', { name: RECIPE_MENU })).toHaveCount(0);
  await guards(v.page, 'viewer recipe page');
  await v.ctx.close();
});

test('A2: the jump links "לרכיבים" and "להכנה" scroll their sections into view', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.long}`);
  const ingredients = page.getByRole('heading', { level: 2, name: 'רכיבים', exact: true });
  const steps = page.getByRole('heading', { level: 2, name: 'אופן ההכנה' });
  await expect(ingredients).toHaveAttribute('id', 'recipe-ingredients-h');
  await expect(steps).toHaveAttribute('id', 'recipe-steps-h');
  await expect(ingredients).not.toBeInViewport();
  const jump = page.getByRole('navigation', { name: 'קפיצה בעמוד' });
  await jump.getByRole('link', { name: 'לרכיבים' }).click();
  await expect(ingredients).toBeInViewport();
  await jump.getByRole('link', { name: 'להכנה' }).click();
  await expect(steps).toBeInViewport();
  // The route did not change (hash routing: an anchor must not leave the recipe page).
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.long}$`));
  await page.evaluate(() => window.scrollTo(0, 0));
  await guards(page, 'long recipe page');
});

test('A2: the "more versions" link on a recipe page scrolls to the versions panel and keeps the route', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  // A version of the long recipe, soft-deleted again at the end so the other tests' lists stay as they were.
  const versionPath = `families/${familyId}/recipes/rLongVersionUXE2E0001`;
  await adminSet(versionPath, recipe('עוגת מרציפן בלי גלוטן', { parentRecipeId: R.long, story: '', steps: [step('אופים 40 דקות.')] }));
  try {
    await page.goto(`/#/recipe/${R.long}`);
    const link = page.getByRole('link', { name: 'יש גרסה נוספת' });
    await expect(link).toBeVisible();
    await expect(page.locator('#versions-h')).not.toBeInViewport();
    await link.click();
    await expect(page.locator('#versions-h')).toBeInViewport();
    // Hash routing: the anchor must not leave the recipe page.
    await expect(page).toHaveURL(new RegExp(`#/recipe/${R.long}$`));
  } finally {
    await adminMerge(versionPath, { deletedAt: new Date(), deletedBy: 'uSeedUxPackageA0000' });
  }
});

test('A3: the advisor privacy note is open the first time and folded afterwards; the photo is up front', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/advisor');
  await expect(page.getByRole('heading', { level: 1, name: 'יועץ המטבח' })).toBeVisible();
  const note = page.getByTestId('advisor-privacy');
  const summary = note.locator('summary');
  await expect(summary).toHaveText('מה נשלח ל-AI? השאלה, תוכן המתכונים והתמונה שתצרפו, בלי שמות אנשים או פרטים אישיים. לפרטים המלאים');
  // The disclosure is a heading with a visible chevron (the native marker is hidden); the chevron turns when open.
  await expect(summary.getByRole('heading', { level: 2 })).toBeVisible();
  const chevron = summary.locator('svg').last();
  await expect(chevron).toBeVisible();
  // First visit on this device: open, with the full text.
  await expect(note).toHaveJSProperty('open', true);
  await expect(note).toContainText('לא נשלחים שמות, מיילים, טלפונים');
  await expect(note).toContainText('השיחה נשמרת רק בלשונית הזו');

  // Next visit: folded, the summary still visible, the full text one tap away.
  await page.reload();
  await expect(summary).toBeVisible();
  await expect(note).toHaveJSProperty('open', false);
  await expect(note.getByText('לא נשלחים שמות, מיילים, טלפונים')).toBeHidden();
  await summary.click();
  await expect(note).toHaveJSProperty('open', true);
  await expect(note.getByText('לא נשלחים שמות, מיילים, טלפונים')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('cookbook.advisorPrivacySeen'))).toBe('1');
  await summary.click();

  // The photo button is there without choosing a mode first, between the chips and the text field.
  const photo = page.getByLabel('צילום המקרר (לא חובה)');
  await expect(photo).toBeAttached();
  const chips = page.getByRole('group', { name: 'סוג השאלה' });
  const chipsBox = await chips.boundingBox();
  const photoBox = await page.locator('label', { has: photo }).boundingBox();
  const textBox = await page.getByLabel('מה מתחשק לכם?').boundingBox();
  if (!chipsBox || !photoBox || !textBox) throw new Error('missing boxes');
  expect(photoBox.y).toBeGreaterThan(chipsBox.y + chipsBox.height - 1);
  expect(photoBox.y + photoBox.height).toBeLessThanOrEqual(textBox.y);

  // Attaching a photo moves to the mode that accepts it; the request of a photo-less mode never carries it.
  await photo.setInputFiles('e2e/fixtures/wide-photo.jpg');
  await expect(page.getByRole('radio', { name: 'מה אפשר לבשל?' })).toBeChecked();
  await expect(page.getByRole('img', { name: 'התמונה שצירפתם' })).toBeVisible();
  // The automatic switch is announced in a status region.
  await expect(page.getByRole('status').filter({ hasText: 'עברנו ל״מה אפשר לבשל?״ כי צירפתם תמונה' })).toBeVisible();
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/ai/advise') && r.method() === 'POST') bodies.push(r.postData() ?? '');
  });
  await page.getByRole('radio', { name: 'חיפוש לפי רעיון' }).check();
  await page.getByLabel('מה מתחשק לכם?').fill('משהו חם לשבת בחורף');
  await page.getByRole('button', { name: 'שאלה ליועץ' }).click();
  await expect.poll(() => bodies.length).toBe(1);
  const sent = JSON.parse(bodies[0] ?? '{}') as { mode?: string; image?: unknown };
  expect(sent.mode).toBe('search');
  expect(sent.image).toBeUndefined();
  await expect(page.getByTestId('advisor-answer').first()).toBeVisible();
  await guards(page, 'advisor page');
});

test('A6: home hides the holiday card while searching or filtering; the search placeholder is short and fits', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 30, 10, 0)); // 30 Nov 2026: Hanukkah in 5 days
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  const card = page.getByTestId('occasion-widget');
  await expect(card).toContainText('חנוכה בעוד 5 ימים');

  const search = page.getByRole('searchbox', { name: 'חיפוש במתכונים' });
  // The short placeholder in the field, the full description as the accessible name.
  await expect(search).toHaveAttribute('placeholder', 'חיפוש: שם, רכיב, קטגוריה…');
  await expect(search).toHaveAttribute('aria-label', 'חיפוש במתכונים (שם, רכיב, סיפור או קטגוריה)');
  const fit = await search.evaluate((el) => {
    const input = el as HTMLInputElement;
    const cs = getComputedStyle(input);
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return null;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const textWidth = ctx.measureText(input.placeholder).width;
    const inner = input.clientWidth - parseFloat(cs.paddingInlineStart) - parseFloat(cs.paddingInlineEnd);
    return { scroll: input.scrollWidth, client: input.clientWidth, textWidth, inner };
  });
  if (!fit) throw new Error('no canvas');
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  expect(fit.textWidth, `placeholder ${fit.textWidth}px in a ${fit.inner}px field`).toBeLessThanOrEqual(fit.inner);

  // A search hides the card; clearing it brings it back.
  await search.fill('חמין');
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'חמין של שבת' })).toBeVisible();
  await search.fill('');
  await expect(card).toBeVisible();

  // So does any filter.
  await page.getByRole('button', { name: /^סינון/ }).click();
  await page.getByRole('dialog', { name: 'סינון מתכונים' }).getByRole('button', { name: 'פרווה' }).click();
  await page.getByRole('button', { name: 'סגירת סינון' }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: /^סינון/ }).click();
  await page.getByRole('button', { name: 'ניקוי הסינון' }).click();
  await page.getByRole('button', { name: 'סגירת סינון' }).click();
  await expect(card).toBeVisible();
  await guards(page, 'home with the holiday card');
});

test('A6: the family menu invite link reads "הזמנה לספר <name>" with a single space', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  await page.getByRole('button', { name: 'משפחה' }).click();
  const link = page.getByTestId('family-menu').getByRole('link', { name: `הזמנה לספר ${FAMILY}` });
  await expect(link).toBeVisible();
  // One text box for the whole phrase: a bare text node next to a <bdi> becomes two flex items with a gap
  // between them, on top of the space in the text.
  await expect(link.locator(':scope > *')).toHaveCount(2); // the icon and one span ...
  await expect(link.locator(':scope > span > bdi')).toHaveText(FAMILY); // ... that holds the words and the name
  expect(await link.innerText()).toBe(`הזמנה לספר ${FAMILY}`);
  expect(await link.innerText()).not.toMatch(/ {2}/);
  await guards(page, 'family menu');
});

// ---------------------------------------------------------------------------------------------
// Package B1: the bottom navigation bar
// ---------------------------------------------------------------------------------------------
const NAV = 'ניווט ראשי';
const bar = (p: Page) => p.getByRole('navigation', { name: NAV });
/** The bar's top edge, or null when it is not on screen. */
async function barTop(p: Page): Promise<number | null> {
  const box = await bar(p).boundingBox();
  return box ? box.y : null;
}

test('B1: the bar on a phone: five entries from the start side, fixed to the bottom, the current one marked', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveCSS('position', 'fixed');
  const links = {
    book: bar(page).getByRole('link', { name: 'ספר', exact: true }),
    shopping: bar(page).getByRole('link', { name: 'קניות', exact: true }),
    plus: bar(page).getByRole('link', { name: 'מתכון חדש', exact: true }),
    planner: bar(page).getByRole('link', { name: 'תכנון', exact: true }),
    advisor: bar(page).getByRole('link', { name: 'יועץ', exact: true }),
  };
  await expect(bar(page).getByRole('link')).toHaveCount(5);
  // Right to left: the first entry is the rightmost.
  const xs: number[] = [];
  for (const l of Object.values(links)) xs.push((await l.boundingBox())?.x ?? -1);
  expect([...xs].sort((a, b) => b - a), `x positions ${xs.join(', ')}`).toEqual(xs);
  for (const l of Object.values(links)) {
    const b = await l.boundingBox();
    expect(b?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(b?.width ?? 0).toBeGreaterThanOrEqual(44);
  }
  // Pinned to the bottom edge of the window, 56 px tall or more.
  const box = await bar(page).boundingBox();
  if (!box) throw new Error('no bar box');
  expect(box.y + box.height).toBeCloseTo(844, 0);
  expect(box.height).toBeGreaterThanOrEqual(56);
  // The "+" is the accent button.
  await expect(links.plus.locator('[data-nav-plus]')).toHaveClass(/bg-accent/);

  const current = bar(page).locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(links.book).toHaveAttribute('aria-current', 'page');

  await links.shopping.click();
  await expect(page).toHaveURL(/#\/shopping$/);
  await expect(page.getByRole('heading', { level: 1, name: 'רשימת קניות' })).toBeVisible();
  await expect(links.shopping).toHaveAttribute('aria-current', 'page');
  await expect(current).toHaveCount(1);
  await guards(page, 'shopping with the bar');

  await links.planner.click();
  await expect(page).toHaveURL(/#\/planner$/);
  await expect(page.getByRole('heading', { level: 1, name: 'תכנון שבועי' })).toBeVisible();
  await expect(links.planner).toHaveAttribute('aria-current', 'page');
  await expect(links.shopping).not.toHaveAttribute('aria-current', 'page');
  await guards(page, 'planner with the bar');

  await links.advisor.click();
  await expect(page).toHaveURL(/#\/advisor$/);
  await expect(page.getByRole('heading', { level: 1, name: 'יועץ המטבח' })).toBeVisible();
  await expect(links.advisor).toHaveAttribute('aria-current', 'page');
  await guards(page, 'advisor with the bar');

  await links.book.click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(links.book).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'חמין של שבת' })).toBeVisible();
  await guards(page, 'home with the bar');

  // A recipe page: the bar is there, no entry claims the page.
  await page.goto(`/#/recipe/${R.chamin}`);
  await expect(page.getByRole('heading', { level: 1, name: 'חמין של שבת' })).toBeVisible();
  await expect(bar(page)).toBeVisible();
  await expect(current).toHaveCount(0);
  await guards(page, 'recipe page with the bar');

  // "+" opens a new recipe, where the bar gives way to the editor's own save bar.
  await links.plus.click();
  await expect(page).toHaveURL(/#\/recipe\/new$/);
});

test('B1: the bar belongs to phones: gone from 64rem up, and the home action row keeps the rest', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/');
  const row = page.getByRole('navigation', { name: 'פעולות בספר' });
  const moved = ['מתכון חדש', 'יועץ', 'רשימת קניות', 'תכנון שבועי'];
  const stays = ['ייבוא מתכון', 'ספר להדפסה', 'ניהול קטגוריות', 'סל המחזור', 'ניהול המשפחה'];

  await page.setViewportSize({ width: 1023, height: 800 });
  await expect(bar(page)).toBeVisible();
  for (const name of moved) await expect(row.getByRole('link', { name, exact: true }), `${name} < lg`).toHaveCount(0);
  for (const name of stays) await expect(row.getByRole('link', { name, exact: true }), `${name} < lg`).toHaveCount(1);

  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(bar(page)).toBeHidden();
  await expect(page.getByRole('navigation', { name: NAV })).toHaveCount(0); // not in the accessibility tree either
  for (const name of [...moved, ...stays]) await expect(row.getByRole('link', { name, exact: true }), `${name} >= lg`).toHaveCount(1);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(bar(page)).toBeHidden();
  // No room is kept for it: the page frame has no bottom padding.
  expect(await page.locator('[data-page-frame]').evaluate((el) => getComputedStyle(el).paddingBlockEnd)).toBe('0px');
  await guards(page, 'home without the bar');
});

test('B1: hidden in cook mode, both editors, the import; never next to the editor save bar', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  await expect(bar(page)).toBeVisible();

  await page.goto(`/#/recipe/${R.chamin}/cook`);
  await expect(page.getByTestId('cook-step-text')).toBeVisible();
  await expect(bar(page)).toBeHidden();

  await page.goto('/#/recipe/new');
  await expect(page.getByLabel('שם המתכון')).toBeVisible();
  await expect(bar(page)).toBeHidden();
  const save = page.getByRole('button', { name: 'שמירת המתכון' });
  await expect(save).toBeVisible();
  // The save bar sits on the bottom edge by itself, with no navigation bar in its way or above it.
  const saveBox = await save.boundingBox();
  expect((saveBox?.y ?? 0) + (saveBox?.height ?? 0)).toBeGreaterThan(844 - 90);
  expect(await page.locator('[data-page-frame]').evaluate((el) => getComputedStyle(el).paddingBlockEnd)).toBe('0px');

  await page.goto(`/#/recipe/${R.chamin}/edit`);
  await expect(page.getByLabel('שם המתכון')).toHaveValue('חמין של שבת');
  await expect(bar(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'שמירת השינויים' })).toBeVisible();

  await page.goto(`/#/recipe/${R.chamin}/layout`);
  await expect(page.getByRole('toolbar', { name: 'פעולות בעמוד' })).toBeVisible();
  await expect(bar(page)).toBeHidden();

  await page.goto('/#/import');
  // By name: a hash change returns at once, and the page editor (two h1s) may still be on screen
  // for the first check (it was in WebKit), which an unnamed h1 fails at once in strict mode.
  await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
  await expect(bar(page)).toBeHidden();

  // Back on a normal page it returns.
  await page.goto('/#/shopping');
  await expect(page.getByRole('heading', { level: 1, name: 'רשימת קניות' })).toBeVisible();
  await expect(bar(page)).toBeVisible();
});

test('B1: hidden while a text field has focus (the on-screen keyboard), back when focus leaves', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  const search = page.getByRole('searchbox', { name: 'חיפוש במתכונים' });
  await expect(bar(page)).toBeVisible();
  const frameRoom = () => page.locator('[data-page-frame]').evaluate((el) => getComputedStyle(el).paddingBlockEnd);
  const before = await frameRoom();
  expect(parseFloat(before)).toBeGreaterThanOrEqual(56);
  await search.click();
  await expect(search).toBeFocused();
  await expect(bar(page)).toBeHidden();
  // The page does not jump: the room for the bar stays while it is out of sight.
  expect(await frameRoom()).toBe(before);
  // Moving to a button (no keyboard) shows it again.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /^סינון/ })).toBeFocused();
  await expect(bar(page)).toBeVisible();
  // A textarea hides it too (the advisor's question).
  await page.goto('/#/advisor');
  await expect(page.getByRole('heading', { level: 1, name: 'יועץ המטבח' })).toBeVisible();
  await expect(bar(page)).toBeVisible();
  await page.getByLabel('מה מתחשק לכם?').click();
  await expect(bar(page)).toBeHidden();
  await page.getByLabel('מה מתחשק לכם?').blur();
  await expect(bar(page)).toBeVisible();
});

test('B1: the last tile and the footer are never covered by the bar (also at the largest text size)', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto('/#/');
  await expect(page.getByTestId('recipe-card').last()).toBeAttached();
  const frame = page.locator('[data-page-frame]');
  const clearance = async (label: string) => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const top = await barTop(page);
    if (top === null) throw new Error('bar not shown');
    const tile = await page.getByTestId('recipe-card').last().boundingBox();
    const foot = await page.getByRole('link', { name: 'הצהרת נגישות' }).boundingBox();
    expect((tile?.y ?? 0) + (tile?.height ?? 0), `${label}: last tile bottom vs bar top ${top}`).toBeLessThanOrEqual(top + 0.5);
    expect((foot?.y ?? 0) + (foot?.height ?? 0), `${label}: footer bottom vs bar top ${top}`).toBeLessThanOrEqual(top + 0.5);
  };
  await clearance('100%');
  const room = await frame.evaluate((el) => parseFloat(getComputedStyle(el).paddingBlockEnd));
  expect(room).toBeGreaterThanOrEqual(56);
  // The viewport meta opts into the full screen so the bar can reach under the home indicator.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);

  const uid = await uidOf(page);
  await adminMerge(`users/${uid}`, { textScale: 150, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  await clearance('150%');
  await adminMerge(`users/${uid}`, { textScale: 100, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '16px');
});

test('B1: a viewer gets four entries, no "+"', async ({ browser, csp }) => {
  const v = await memberPage(browser, csp, VIEWER, 'viewer', 'סבא משה');
  await v.page.setViewportSize({ width: 390, height: 844 });
  await v.page.goto('/#/');
  await expect(bar(v.page)).toBeVisible();
  await expect(bar(v.page).getByRole('link')).toHaveCount(4);
  await expect(bar(v.page).getByRole('link', { name: 'מתכון חדש' })).toHaveCount(0);
  await guards(v.page, 'viewer home with the bar');
  await v.ctx.close();
});

test('B1: no bar on the sign-in page, and none behind the consent screen', async ({ browser, csp }) => {
  const anon = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' });
  await csp.watch(anon);
  const signedOut = await anon.newPage();
  await signedOut.setViewportSize({ width: 390, height: 844 });
  await signedOut.goto('/');
  await expect(signedOut.getByLabel('כתובת מייל')).toBeVisible();
  await expect(bar(signedOut)).toHaveCount(0);
  await anon.close();

  // A member of the family whose consent is out of date sees the consent screen, not the bar.
  const email = person('dod.sefer-ux');
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' });
  await csp.watch(ctx);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, email, { consent: false });
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/members/${uid}`, { uid, email, displayName: 'דוד אבי', role: 'editor', joinedAt: new Date() });
  await page.reload();
  await expect(page.locator('[data-consent-gate]')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await ctx.close();
});

// ---------------------------------------------------------------------------------------------
// Package B2: the compact home (also: the filter panel stays inside a short window)
// ---------------------------------------------------------------------------------------------
test('B2: two full tiles fit a phone screen under the recent strip; the whole tile is the link', async ({ page }) => {
  // A day with no holiday near, so the holiday card does not take the room.
  await page.clock.setFixedTime(new Date(2026, 5, 10, 10, 0));
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  await expect(page.getByTestId('occasion-widget')).toHaveCount(0);
  const tiles = page.getByTestId('recipe-card');
  await expect(tiles).toHaveCount(5);
  const top = await barTop(page);
  if (top === null) throw new Error('bar not shown');
  const full = await tiles.evaluateAll(
    (els, barTopY) =>
      els.filter((e) => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= barTopY;
      }).length,
    top,
  );
  // Two, not three: the "recently viewed" strip above the list takes the room of one tile (a
  // product decision of 20.11.2026, the strip is worth more than a third tile).
  expect(full, 'full tiles above the bar, no scrolling').toBeGreaterThanOrEqual(2);

  const first = tiles.first();
  // One link per tile in the accessibility tree, and it reads as the recipe's title.
  await expect(first.getByRole('link')).toHaveCount(1);
  // No pot placeholder block on a phone for a recipe without a photo ...
  await expect(first.locator('svg.lucide-cooking-pot')).toBeHidden();
  // ... the role line sits under the name on a phone.
  const h1 = await page.getByRole('heading', { level: 1, name: FAMILY }).boundingBox();
  const role = await page.getByText('התפקיד שלך').boundingBox();
  expect((role?.y ?? 0) >= (h1?.y ?? 0) + (h1?.height ?? 0) - 1, 'role line under the family name').toBe(true);

  // Clicking the tile's empty corner (not the title) opens the recipe.
  const title = await first.getByRole('link').innerText();
  const box = await first.boundingBox();
  if (!box) throw new Error('no tile box');
  await page.mouse.click(box.x + 6, box.y + box.height - 6);
  await expect(page).toHaveURL(/#\/recipe\//);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.goBack();

  await guards(page, 'compact home');
  // From sm up the cards are as before, placeholder included.
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(tiles.first().locator('svg.lucide-cooking-pot')).toBeVisible();
  await expect(tiles.first().getByRole('link')).toHaveCount(1);
});

test('B2: a 120-character Hebrew and English title wraps to two lines, with an ellipsis, and the page does not scroll sideways', async ({ page }) => {
  const id = 'rLongTitleUXE2E00001';
  const title = 'מתכון עם שם ארוך במיוחד של סבתא רחל לפסטה Arrabbiata ברוטב עגבניות ובזיליקום טרי מהגינה של דודה שרה ואחרי זה עוד קצת';
  expect(title.length).toBeGreaterThanOrEqual(110);
  const path = `families/${familyId}/recipes/${id}`;
  await adminSet(path, recipe(title, { kashrut: 'dairy', prepMin: 15, cookMin: 25, ingredientGroups: group([item(1, 'kg', 'עגבניות')]), steps: [step('מבשלים.')] }));
  try {
    await signIn(page, OWNER);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/');
    const tile = page.getByTestId('recipe-card').filter({ hasText: 'Arrabbiata' });
    await expect(tile).toBeVisible();
    const h = tile.getByRole('heading', { level: 3 });
    const m = await h.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { height: el.getBoundingClientRect().height, line: parseFloat(cs.lineHeight), clamp: cs.webkitLineClamp };
    });
    expect(m.height, `title ${m.height}px, line ${m.line}px`).toBeLessThanOrEqual(m.line * 2 + 1);
    expect(m.height).toBeGreaterThan(m.line * 1.5); // it really is two lines
    expect(m.clamp).toBe('2');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await guards(page, 'compact home with a long title');
  } finally {
    await adminMerge(path, { deletedAt: new Date(), deletedBy: 'uSeedUxPackageA0000' });
  }
});

test('B2: a tile with a photo is a row with a 96 px thumbnail at the start side', async ({ page, context }) => {
  await fakeCloudinary(context);
  const id = 'rPhotoTileUXE2E0001';
  const path = `families/${familyId}/recipes/${id}`;
  await adminSet(path, recipe('עוגת שוקולד של נורית', { coverImageId: `families/${familyId}/e2e_cover_1`, kashrut: 'dairy', prepMin: 20, cookMin: 40, ingredientGroups: group([item(200, 'g', 'שוקולד מריר')]), steps: [step('אופים.')] }));
  try {
    await signIn(page, OWNER);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/');
    const tile = page.getByTestId('recipe-card').filter({ hasText: 'עוגת שוקולד של נורית' });
    await expect(tile).toBeVisible();
    const img = tile.locator('img');
    await expect(img).toBeVisible();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    const ib = await img.boundingBox();
    const tb = await tile.boundingBox();
    if (!ib || !tb) throw new Error('no boxes');
    expect(Math.round(ib.width)).toBe(96);
    expect(Math.round(ib.height)).toBe(96);
    // RTL: the start side is the right edge of the tile (a 12 px margin, so the rounded thumbnail floats in the card).
    const gap = tb.x + tb.width - (ib.x + ib.width);
    expect(gap, 'thumbnail sits at the start edge').toBeGreaterThanOrEqual(0);
    expect(gap, 'thumbnail sits at the start edge').toBeLessThanOrEqual(14);
    // The text sits beside it, not under it.
    const link = await tile.getByRole('link').boundingBox();
    expect((link?.y ?? 0) < ib.y + ib.height).toBe(true);
    expect((link?.x ?? 0) + (link?.width ?? 0) <= ib.x + 1).toBe(true);
    await expect(tile.getByRole('link')).toHaveCount(1);
    await guards(page, 'home with a photo tile');
    // From sm up: the usual card, the photo on top.
    await page.setViewportSize({ width: 768, height: 900 });
    const wide = await img.boundingBox();
    expect(wide?.width ?? 0).toBeGreaterThan(200);
  } finally {
    await adminMerge(path, { deletedAt: new Date(), deletedBy: 'uSeedUxPackageA0000' });
  }
});

test('B2: the filter panel stays inside a short window (and above the bar) with the page scrolled', async ({ page }) => {
  await signIn(page, OWNER);
  for (const size of [
    { width: 390, height: 720 },
    { width: 360, height: 640 },
    { width: 1280, height: 600 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/#/');
    await page.getByRole('button', { name: /^סינון/ }).click();
    const panel = page.getByRole('dialog', { name: 'סינון מתכונים' });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    if (!box) throw new Error('no panel box');
    const limit = size.width < 1024 ? ((await barTop(page)) ?? size.height) : size.height;
    expect(box.y, `${size.width}x${size.height} panel top`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `${size.width}x${size.height}: panel bottom ${box.y + box.height} vs limit ${limit}`).toBeLessThanOrEqual(limit + 0.5);
    // What does not fit scrolls inside the panel, and the close button is still reachable.
    await expect(page.getByRole('button', { name: 'סגירת סינון' })).toBeInViewport({ ratio: 1 });
    // The same with the page scrolled a little (the sticky header travels with it).
    await page.evaluate(() => window.scrollTo(0, 120));
    const scrolled = await panel.boundingBox();
    expect((scrolled?.y ?? 0) + (scrolled?.height ?? 0)).toBeLessThanOrEqual(limit + 0.5);
    await page.getByRole('button', { name: 'סגירת סינון' }).click();
  }
  // The guards for this state at the window that used to overflow (A6 ran them at 1100 px high).
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/#/');
  await page.getByRole('button', { name: /^סינון/ }).click();
  await page.getByRole('dialog', { name: 'סינון מתכונים' }).getByRole('button', { name: 'פרווה' }).click();
  const report = await runGuards(page);
  expect(report.violations, formatViolations(report.violations)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Package B3: favourites on home
// ---------------------------------------------------------------------------------------------
test('B3: the "מועדפים" chip shows exactly my favourites, and combines with search and the filter panel', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 5, 10, 10, 0)); // no holiday card
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  const chip = page.getByRole('button', { name: 'מועדפים', exact: true });
  const cards = page.getByTestId('recipe-card');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const all = await cards.count();
  expect(all).toBeGreaterThanOrEqual(5);

  // No favourites yet: the chip says so instead of an empty list.
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('עדיין לא סימנתם מועדפים')).toBeVisible();
  await chip.click();
  await expect(cards).toHaveCount(all);

  // Favourite a recipe on its own page, come back.
  await page.goto(`/#/recipe/${R.chamin}`);
  const star = page.getByRole('button', { name: 'מועדף: חמין של שבת' });
  try {
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await page.goto('/#/');
    await expect(cards).toHaveCount(all);
    await chip.click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('חמין של שבת');
    await expect(page.getByRole('status').filter({ hasText: `נמצאו 1 מתוך ${all} מתכונים` })).toBeVisible();

    // AND with the search: a recipe that matches the words but is not a favourite stays out.
    const search = page.getByRole('searchbox', { name: 'חיפוש במתכונים' });
    await search.fill('סלט');
    await expect(cards).toHaveCount(0);
    await expect(page.getByText('לא מצאנו מתכון שמתאים לחיפוש ולסינונים')).toBeVisible();
    await search.fill('חמין');
    await expect(cards).toHaveCount(1);
    await search.fill('');

    // AND with the panel: the chip is not in its count, and "ניקוי הסינון" does not turn it off.
    await page.getByRole('button', { name: /^סינון/ }).click();
    const panel = page.getByRole('dialog', { name: 'סינון מתכונים' });
    await panel.getByRole('button', { name: 'פרווה' }).click(); // the chamin is meat
    await expect(cards).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^סינון \(1\)/ })).toBeVisible();
    await panel.getByRole('button', { name: 'ניקוי הסינון' }).click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(1);
    await page.getByRole('button', { name: 'סגירת סינון' }).click();
    await guards(page, 'home with favourites on');

    await chip.click();
    await expect(cards).toHaveCount(all);
  } finally {
    await page.goto(`/#/recipe/${R.chamin}`);
    if ((await star.getAttribute('aria-pressed')) === 'true') await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'false');
  }
});

// ---------------------------------------------------------------------------------------------
// Package B4: skeletons and the first-recipe buttons
// ---------------------------------------------------------------------------------------------
/**
 * Makes the next page load wait for the recipes: forgets the local copies (the snapshot in
 * localStorage and Firestore's own IndexedDB cache; sign-in stays) and holds every Firestore
 * listen request until `release()` is called.
 */
async function holdRecipes(page: Page): Promise<() => void> {
  // A same-origin page without the app, so nothing keeps Firestore's database open. An empty HTML
  // page from the test, not /version.json: WebKit shows a JSON or text response in a generated
  // document with an inline style, which the served CSP (style-src 'self') then reports as a violation.
  await page.route('**/__no-app.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>no app</title>' }));
  await page.goto('/__no-app.html');
  await page.evaluate(async (snapKey) => {
    localStorage.removeItem(snapKey);
    for (const db of await indexedDB.databases()) {
      const name = db.name ?? '';
      if (!name.startsWith('firestore/')) continue;
      await new Promise<void>((done) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = req.onblocked = () => done();
      });
    }
  }, `cookbook.snap.v1:recipes:${familyId}`);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/Firestore\/Listen\/channel/, async (route) => {
    await gate;
    await route.fallback().catch(() => {}); // on to the context's routes (support/webkitWindows.ts), then the network
  });
  return release;
}

test('B4: while the recipes load, home, shopping and the planner show tile-shaped placeholders, not a bare "טוענים…"', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  await expect(page.getByTestId('recipe-card').first()).toBeVisible();

  for (const [route, ready] of [
    ['/#/', () => expect(page.getByTestId('recipe-card').first()).toBeVisible()],
    ['/#/shopping', () => expect(page.getByRole('heading', { level: 1, name: 'רשימת קניות' })).toBeVisible()],
    ['/#/planner', () => expect(page.getByRole('heading', { level: 1, name: 'תכנון שבועי' })).toBeVisible()],
  ] as const) {
    const release = await holdRecipes(page);
    await page.goto(route);
    const skeleton = page.getByTestId('list-skeleton');
    await expect(skeleton, route).toBeVisible();
    await expect(skeleton).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('status').filter({ hasText: 'טוענים…' })).toHaveCount(1);
    await expect(skeleton.getByRole('status')).toHaveCount(0); // outside the busy region
    await expect(skeleton.locator('li')).toHaveCount(5);
    await expect(skeleton.locator('li').first()).toHaveClass(/animate-pulse/);
    await guards(page, `skeleton on ${route}`);
    release();
    await ready();
    await expect(skeleton).toHaveCount(0);
    await page.unroute(/Firestore\/Listen\/channel/);
    await page.goto('/#/');
  }

  // Reduced motion: no pulsing.
  const release = await holdRecipes(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/');
  await expect(page.getByTestId('list-skeleton')).toBeVisible();
  await expect(page.getByTestId('list-skeleton').locator('li').first()).toHaveCSS('animation-name', 'none');
  release();
  await expect(page.getByTestId('recipe-card').first()).toBeVisible();
});

test('B4: an empty book shows an editor two buttons, a viewer only the text', async ({ browser, csp }) => {
  const ownerEmail = person('ima.sefer-ux-empty');
  const viewerEmail = person('saba.sefer-ux-empty');
  const name = 'משפחת כהן הריקה';
  await seedCreators([ownerEmail]);
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' });
  await csp.watch(ctx);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, ownerEmail);
  await page.getByLabel('שם המשפחה').fill(name);
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'עדיין אין מתכונים בספר' })).toBeVisible();
  const first = page.getByRole('link', { name: 'הוסיפו מתכון ראשון' });
  const imp = page.getByRole('link', { name: 'ייבוא מקישור או מצילום' });
  await expect(first).toHaveAttribute('href', '#/recipe/new');
  await expect(imp).toHaveAttribute('href', '#/import');
  for (const l of [first, imp]) expect((await l.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  // No search row yet: nothing sticks on a phone (a sticky block of title and actions would only eat the screen).
  expect(await page.getByTestId('home-head').evaluate((el) => getComputedStyle(el).position)).toBe('static');
  await guards(page, 'empty book for an editor');
  await first.click();
  await expect(page).toHaveURL(/#\/recipe\/new$/);
  await expect(page.getByLabel('שם המתכון')).toBeVisible();

  // A viewer of the same empty book: the text, no buttons.
  const emptyFamilyId = await adminFamilyIdOf(ownerEmail);
  const vctx = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' });
  await csp.watch(vctx);
  const v = await vctx.newPage();
  await v.setViewportSize({ width: 390, height: 844 });
  await signIn(v, viewerEmail);
  const uid = await uidOf(v);
  await adminSet(`families/${emptyFamilyId}/members/${uid}`, { uid, email: viewerEmail, displayName: 'סבא משה', role: 'viewer', joinedAt: new Date() });
  await v.goto('/#/');
  await v.reload();
  await expect(v.getByRole('heading', { level: 2, name: 'עדיין אין מתכונים בספר' })).toBeVisible();
  await expect(v.getByText('כשמישהו במשפחה יוסיף מתכון, הוא יופיע כאן.')).toBeVisible();
  await expect(v.getByRole('link', { name: 'הוסיפו מתכון ראשון' })).toHaveCount(0);
  await expect(v.getByRole('link', { name: 'ייבוא מקישור או מצילום' })).toHaveCount(0);
  await guards(v, 'empty book for a viewer');
  await vctx.close();
  await ctx.close();
});

// ---------------------------------------------------------------------------------------------
// Fable review of B: the advisor renders the recipe editor inline (route "advisor")
// ---------------------------------------------------------------------------------------------
test('B1 (review): the advisor\'s review screens show the editor save bar, never under the bottom bar', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/advisor');
  await expect(page.getByRole('heading', { level: 1, name: 'יועץ המטבח' })).toBeVisible();
  await expect(bar(page)).toBeVisible();

  const reviewShowsSaveBar = async (heading: string) => {
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    // The route is still "advisor", yet the page owns the bottom edge with its own save bar.
    await expect(page).toHaveURL(/#\/advisor$/);
    await expect(bar(page)).toBeHidden();
    const save = page.getByRole('button', { name: 'אישור ושמירה בספר' });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeVisible();
    const box = await save.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(844);
    // Nothing is on top of it: a trial click checks that the click would reach the button.
    await save.click({ trial: true });
    expect(await page.locator('[data-page-frame]').evaluate((el) => getComputedStyle(el).paddingBlockEnd)).toBe('0px');
  };

  // Generate a new recipe -> review.
  await page.getByRole('radio', { name: 'יצירת מתכון חדש' }).check();
  await page.getByLabel('מה תרצו לבשל?').fill('עוגה בחושה בלי ביצים לשבת');
  await page.getByRole('button', { name: 'שאלה ליועץ' }).click();
  await page.getByTestId('advisor-answer').last().getByRole('button', { name: 'בדיקה ושמירה בספר' }).click();
  await reviewShowsSaveBar('מתכון חדש מהיועץ');
  await page.getByRole('button', { name: 'חזרה ליועץ' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'יועץ המטבח' })).toBeVisible();
  await expect(bar(page)).toBeVisible();

  // Adapt a recipe -> "save as a new version" review.
  await page.getByRole('radio', { name: 'התאמת מתכון' }).check();
  await page.getByLabel('איזה מתכון?').selectOption({ label: 'חמין של שבת' });
  await page.getByRole('radio', { name: 'טבעוני' }).check();
  await page.getByRole('button', { name: 'שאלה ליועץ' }).click();
  await page.getByTestId('advisor-answer').last().getByRole('button', { name: 'שמירה כגרסה חדשה' }).click();
  await reviewShowsSaveBar('שמירה כגרסה חדשה');
  await page.getByRole('button', { name: 'חזרה ליועץ' }).click();
  await expect(bar(page)).toBeVisible();
});

test('B2 (review): below sm only the search row sticks; from sm up the whole block; nothing sticks without a search row', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto('/#/');
  const head = page.getByTestId('home-head');
  const search = page.getByRole('searchbox', { name: 'חיפוש במתכונים' });
  const title = page.getByRole('heading', { level: 1, name: FAMILY });
  await expect(search).toBeVisible();
  expect(await head.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  const start = (await search.boundingBox())?.y ?? 0;
  expect(start).toBeGreaterThan(100); // at the top of the page the title and the actions are above it

  // Scroll a long way: the title and the action row are gone, the search row stays at the top.
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(async () => (await title.boundingBox())?.y ?? 0).toBeLessThan(-0.5); // title scrolled away ...
  const stuck = await search.boundingBox();
  expect(stuck?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect(stuck?.y ?? 999).toBeLessThanOrEqual(20); // ... the search row sits right at the top
  await expect(page.getByRole('button', { name: /^סינון/ })).toBeInViewport();
  const headBox = await head.boundingBox();
  expect((headBox?.y ?? 0) + (headBox?.height ?? 0), 'the stuck block is a search row tall').toBeLessThan(90);
  await page.evaluate(() => window.scrollTo(0, 0));

  // From sm up the whole block sticks, as before.
  await page.setViewportSize({ width: 768, height: 500 });
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(title).toBeInViewport();
  expect((await head.boundingBox())?.y ?? 99).toBeLessThanOrEqual(1);

  // Text size 150%: the measured header height follows, the search row still lands at the top.
  const uid = await uidOf(page);
  await adminMerge(`users/${uid}`, { textScale: 150, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  await page.setViewportSize({ width: 390, height: 700 });
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(async () => (await title.boundingBox())?.y ?? 0).toBeLessThan(-0.5);
  expect((await search.boundingBox())?.y ?? 999).toBeLessThanOrEqual(24);
  await adminMerge(`users/${uid}`, { textScale: 100, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '16px');
});

// ---------------------------------------------------------------------------------------------
// UX package C: working speed. C1 paste an ingredient list, C2 draft autosave, C3 instant save.
// ---------------------------------------------------------------------------------------------

const PASTED = ['2 כוסות קמח', '½ כפית מלח', 'כף שמן זית (לטיגון)', '6 ביצים', '1. 240 מ״ל חלב', '200g butter'].join('\n');

test('C1: pasting six lines gives six rows with quantity, unit, name and note; undo restores; Enter on the last row adds one', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  const rows = page.getByTestId('ingredient-row');
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: 'הדבקת רשימה' }).click();
  const box = page.getByLabel('רשימת רכיבים');
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute('dir', 'auto');
  await expect(box).toHaveAttribute('rows', '8');
  await expect(page.getByText('שורה לכל רכיב, למשל: 2 כוסות קמח')).toBeVisible();
  await box.fill(PASTED);
  await guards(page, 'C1 the paste box');
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();

  await expect(rows).toHaveCount(6); // the empty starter row was replaced
  const expected: [string, string, string, string][] = [
    ['2', units.cup as string, 'קמח', ''],
    ['½', units.tsp as string, 'מלח', ''],
    ['', units.tbsp as string, 'שמן זית', 'לטיגון'],
    ['6', '', 'ביצים', ''],
    ['240', units.ml as string, 'חלב', ''],
    ['200', units.g as string, 'butter', ''],
  ];
  for (const [i, [qty, unitId, name, note]] of expected.entries()) {
    const row = rows.nth(i);
    await expect(row.locator('input[id^="qty-"]')).toHaveValue(qty);
    await expect(row.locator('select[id^="unit-"]')).toHaveValue(unitId);
    await expect(row.locator('input[id^="name-"]')).toHaveValue(name);
    await expect(row.locator('input[id^="note-"]')).toHaveValue(note);
  }
  const status = page.getByRole('status').filter({ hasText: 'נוספו 6 רכיבים' });
  await expect(status).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /^רכיבים \(6\/100\)/ })).toBeVisible();

  // Undo puts the form back as it was: one empty row.
  await status.getByRole('button', { name: 'ביטול הפעולה' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('input[id^="name-"]')).toHaveValue('');
  await expect(status).toBeHidden();

  // Paste again; the undo line goes away once the form is edited, so it can't wipe that edit.
  await page.getByRole('button', { name: 'הדבקת רשימה' }).click();
  await page.getByLabel('רשימת רכיבים').fill(PASTED);
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(rows).toHaveCount(6);
  await rows.nth(5).locator('input[id^="name-"]').fill('butter מומס');
  await expect(page.getByRole('button', { name: 'ביטול הפעולה' })).toBeHidden();

  // Enter in the name of the last row adds a row and puts the cursor in its quantity.
  await rows.nth(5).locator('input[id^="name-"]').press('Enter');
  await expect(rows).toHaveCount(7);
  await expect(page).toHaveURL(/#\/recipe\/new$/); // Enter did not submit the form
  await expect(rows.nth(6).locator('input[id^="qty-"]')).toBeFocused();
  await expect(rows.first().locator('input[id^="qty-"]')).toHaveAttribute('enterkeyhint', 'next');
  await expect(rows.first().locator('input[id^="name-"]')).toHaveAttribute('enterkeyhint', 'next');
  await guards(page, 'C1 seven rows');
});

test('C1 (review): Enter in an ingredient field or the step timer moves on, and never saves the recipe', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('עוגת שמרים');
  const rows = page.getByTestId('ingredient-row');
  const qty = (i: number) => rows.nth(i).locator('input[id^="qty-"]');
  const name = (i: number) => rows.nth(i).locator('input[id^="name-"]');
  const note = (i: number) => rows.nth(i).locator('input[id^="note-"]');
  await qty(0).fill('2');
  await qty(0).press('Enter'); // quantity -> the same row's name
  await expect(name(0)).toBeFocused();
  await name(0).fill('קמח');
  await name(0).press('Enter'); // last row: a new row, at its quantity
  await expect(rows).toHaveCount(2);
  await expect(qty(1)).toBeFocused();
  await qty(1).fill('1');
  await name(1).fill('שמרים');
  await note(1).fill('יבשים');
  await note(0).press('Enter'); // not the last row: the next row's quantity
  await expect(qty(1)).toBeFocused();
  await name(0).press('Enter');
  await expect(qty(1)).toBeFocused();
  await expect(rows).toHaveCount(2);
  await note(1).press('Enter'); // the last row's note: a new row
  await expect(rows).toHaveCount(3);
  await expect(qty(2)).toBeFocused();
  // The step's timer field.
  const timer = page.locator('input[id^="timer-"]').first();
  await timer.fill('20');
  await timer.press('Enter');
  await page.waitForTimeout(500);
  // The single-line fields of the form never save on Enter either (title, fromPerson, servings, minutes, group title).
  for (const field of [page.getByLabel('שם המתכון'), page.getByLabel('ממי הגיע המתכון'), page.getByLabel('מנות'), page.getByLabel('זמן הכנה (דקות)'), page.getByLabel('שם הקבוצה (לא חובה)')]) {
    await field.press('Enter');
  }
  // Nothing was saved: still the editor of a new recipe, with its save button.
  await expect(page).toHaveURL(/#\/recipe\/new$/);
  await expect(page.getByRole('button', { name: 'שמירת המתכון' })).toBeEnabled();
  await expect(page.getByTestId('toast')).toHaveCount(0);
});

test('C1: multi-line text pasted into an ingredient name does the same; headings make groups; one line is a normal paste', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  const rows = page.getByTestId('ingredient-row');
  const name = rows.first().locator('input[id^="name-"]');
  const paste = (text: string) =>
    name.evaluate((el, t) => {
      const data = new DataTransfer();
      data.setData('text/plain', t);
      const ev = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, text);
  // One line: the browser pastes it as usual (the handler does not take over).
  expect(await paste('2 כוסות קמח')).toBe(false);
  // Several lines, with a group heading in the middle.
  expect(await paste(['3 ביצים', 'לרוטב:', '1 כף סויה', '2 שיני שום'].join('\n'))).toBe(true);
  await expect(page.getByTestId('ingredient-group')).toHaveCount(2);
  await expect(page.getByTestId('ingredient-row')).toHaveCount(3);
  await expect(page.getByRole('status').filter({ hasText: 'נוספו 3 רכיבים' })).toBeVisible();
  await expect(page.getByLabel('שם הקבוצה (לא חובה)').nth(1)).toHaveValue('לרוטב');
  await expect(page.getByTestId('ingredient-group').first().getByTestId('ingredient-row')).toHaveCount(1);
  await guards(page, 'C1 pasted groups');
});

const draftKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cookbook.editorDraft.')));
const DRAFT_BANNER = 'נמצאה טיוטה שלא נשמרה מ-';

test('C2: a typed new recipe comes back after a reload as an offered draft, never applied silently; saving removes it', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  await expect(page.getByTestId('draft-banner')).toBeHidden();
  await page.getByLabel('שם המתכון').fill('עוגת תפוזים של דודה מרים');
  const rows = page.getByTestId('ingredient-row');
  await rows.first().locator('input[id^="qty-"]').fill('3');
  await rows.first().locator('input[id^="name-"]').fill('תפוזים');
  await page.getByRole('button', { name: 'הוספת רכיב' }).click();
  await rows.nth(1).locator('input[id^="qty-"]').fill('1½');
  await rows.nth(1).locator('select[id^="unit-"]').selectOption(units.cup as string);
  await rows.nth(1).locator('input[id^="name-"]').fill('סוכר');
  // 800 ms after the last change it is on the device.
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  const key = (await draftKeys(page))[0] ?? '';
  expect(key).toMatch(new RegExp(String.raw`^cookbook\.editorDraft\.[A-Za-z0-9]{20,}\.${familyId}\.new$`));

  await page.reload();
  const banner = page.getByTestId('draft-banner');
  await expect(banner).toContainText(DRAFT_BANNER);
  await expect(banner).not.toContainText('המתכון עודכן מאז');
  await expect(page.getByLabel('שם המתכון')).toHaveValue(''); // not applied silently
  await guards(page, 'C2 the draft banner');

  await banner.getByRole('button', { name: 'המשך מהטיוטה' }).click();
  await expect(banner).toBeHidden();
  await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת תפוזים של דודה מרים');
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('input[id^="name-"]')).toHaveValue('תפוזים');
  await expect(rows.nth(1).locator('select[id^="unit-"]')).toHaveValue(units.cup as string);

  // Saving clears it; a new editor shows no banner.
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת תפוזים של דודה מרים' })).toBeVisible();
  await expect.poll(() => draftKeys(page)).toEqual([]);
  await page.goto('/#/recipe/new');
  await expect(page.getByLabel('שם המתכון')).toHaveValue('');
  await expect(page.getByTestId('draft-banner')).toBeHidden();
  await page.waitForTimeout(1200);
  expect(await draftKeys(page), 'an untouched editor writes no draft').toEqual([]);
});

test('C2: "מחיקת הטיוטה" removes it; leaving without saving removes it; an untouched or reverted form keeps none', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('טיוטה למחיקה');
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  await page.reload();
  await page.getByTestId('draft-banner').getByRole('button', { name: 'מחיקת הטיוטה' }).click();
  await expect(page.getByTestId('draft-banner')).toBeHidden();
  expect(await draftKeys(page)).toEqual([]);
  await page.reload();
  await expect(page.getByTestId('draft-banner')).toBeHidden();

  // Typing, then putting it all back: nothing is kept.
  await page.getByLabel('שם המתכון').fill('סתם');
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  await page.getByLabel('שם המתכון').fill('');
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toEqual([]);

  // Leaving without saving is "discard".
  await page.getByLabel('שם המתכון').fill('טיוטה שנזרקת');
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  await page.getByRole('link', { name: 'ביטול' }).click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect(page.getByRole('heading', { level: 1, name: FAMILY })).toBeVisible();
  expect(await draftKeys(page)).toEqual([]);
});

test('C2: an existing recipe: the draft says when the recipe changed since; continuing keeps the conflict screen', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.salad}/edit`);
  await expect(page.getByLabel('שם המתכון')).toHaveValue('סלט חצילים של אמא');
  await page.waitForTimeout(1200);
  expect(await draftKeys(page), 'opening the editor without a change writes nothing').toEqual([]);
  await page.getByLabel('שם המתכון').fill('סלט חצילים של אמא, עם טחינה');
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  expect((await draftKeys(page))[0]).toMatch(new RegExp(String.raw`\.${familyId}\.${R.salad}$`));

  // Someone else saves the recipe in the meantime.
  await adminMerge(`families/${familyId}/recipes/${R.salad}`, { version: 2, story: 'סיפור שנוסף על ידי בן משפחה אחר', updatedAt: new Date() });
  await page.reload();
  const banner = page.getByTestId('draft-banner');
  await expect(banner).toContainText(DRAFT_BANNER);
  await expect(banner).toContainText('המתכון עודכן מאז');
  await expect(page.getByLabel('שם המתכון')).toHaveValue('סלט חצילים של אמא');
  await banner.getByRole('button', { name: 'המשך מהטיוטה' }).click();
  await expect(page.getByLabel('שם המתכון')).toHaveValue('סלט חצילים של אמא, עם טחינה');
  // Today's blocking conflict flow takes over: the draft is built on an older version.
  await expect(page.getByRole('alert').filter({ hasText: 'מישהו אחר במשפחה שמר שינויים' })).toBeVisible();
  await guards(page, 'C2 draft on an updated recipe');
  await page.getByRole('link', { name: 'ביטול' }).click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test('C2: signing out removes every draft on the device', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('טיוטה לפני התנתקות');
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  // A draft of someone else on the same device, and an unrelated key.
  await page.evaluate(() => {
    localStorage.setItem('cookbook.editorDraft.uOtherPerson1234567890.fZ3pL8wQ1xK6mR9tYv2B.new', '{}');
    localStorage.setItem('cookbook.theme', 'dark');
  });
  await page.getByRole('button', { name: 'הגדרות' }).click();
  await page.getByRole('button', { name: 'התנתקות' }).click();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect.poll(() => draftKeys(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('cookbook.theme'))).toBe('dark');
});

// C3: instant save, delete with undo. Firestore's write stream (WebChannel) is held with page.route,
// so "before the server has the write" is a state a test can stand in.
const WRITE_STREAM = /Firestore\/Write\/channel/;
async function holdWrites(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((res) => (release = res));
  await page.route(WRITE_STREAM, async (route) => {
    await gate;
    await route.fallback().catch(() => {}); // the page may be gone by then; on to the context's routes, then the network
  });
  return release;
}
const onServer = (path: string) => adminGet(path).then((doc) => doc !== null);
const trashedOnServer = async (path: string) => {
  const doc = (await adminGet(path)) as { deletedAt?: { timestampValue?: string } } | null;
  return doc?.deletedAt?.timestampValue !== undefined;
};

test('C3: saving goes to the recipe page before the write reaches the server; the draft stays until the server confirms', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('פשטידת תרד של שרה');
  await page.getByTestId('ingredient-row').first().locator('input[id^="name-"]').fill('תרד קפוא');
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  // The new title is on the page at once (Firestore's local cache), the server has nothing yet.
  await expect(page.getByRole('heading', { level: 1, name: 'פשטידת תרד של שרה' })).toBeVisible();
  await expect(page).toHaveURL(/#\/recipe\/[A-Za-z0-9]{20}$/);
  const id = new RegExp('#/recipe/([A-Za-z0-9]{20})$').exec(page.url())?.[1] ?? '';
  await page.waitForTimeout(700);
  expect(await onServer(`families/${familyId}/recipes/${id}`), 'the write is held back').toBe(false);
  expect(await draftKeys(page), 'the draft is still on the device while the server has nothing').toHaveLength(1);
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await guards(page, 'C3 recipe page while the write is pending');

  release();
  await expect.poll(() => onServer(`families/${familyId}/recipes/${id}`)).toBe(true);
  await expect.poll(() => draftKeys(page)).toEqual([]); // confirmed: only now is the draft gone
  await expect(page.getByTestId('toast')).toHaveCount(0);
});

test('C3: when the server refuses the write, the error bar shows on the page that is open and the draft comes back in the editor', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.kugel}/edit`);
  await expect(page.getByLabel('שם המתכון')).toHaveValue('קוגל תפוחי אדמה');
  await page.getByLabel('שם המתכון').fill('קוגל תפוחי אדמה לשבת');
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'קוגל תפוחי אדמה לשבת' })).toBeVisible();
  // Meanwhile someone else saves the recipe: the rules refuse a write built on the old version.
  await adminMerge(`families/${familyId}/recipes/${R.kugel}`, { version: 9, updatedAt: new Date() });
  release();

  const errorBar = page.getByRole('alert').filter({ hasText: 'השמירה נכשלה: אין לכם הרשאה לפעולה הזאת. הטיוטה נשמרה.' });
  await expect(errorBar).toBeVisible({ timeout: 15_000 });
  await expect(errorBar.getByRole('link', { name: 'חזרה לעריכה' })).toHaveAttribute('href', `#/recipe/${R.kugel}/edit`);
  expect(await draftKeys(page), 'the draft is kept').toHaveLength(1);
  // It stays on whatever page is open, and on the next one.
  await page.goto('/#/');
  await expect(errorBar).toBeVisible();
  await guards(page, 'C3 error bar on home');
  expect(await draftKeys(page)).toHaveLength(1);

  await errorBar.getByRole('link', { name: 'חזרה לעריכה' }).click();
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.kugel}/edit$`));
  await expect(errorBar).toHaveCount(0); // following the link closes it
  const banner = page.getByTestId('draft-banner');
  await expect(banner).toContainText(DRAFT_BANNER);
  await expect(banner).toContainText('המתכון עודכן מאז');
  await banner.getByRole('button', { name: 'המשך מהטיוטה' }).click();
  await expect(page.getByLabel('שם המתכון')).toHaveValue('קוגל תפוחי אדמה לשבת');
  await page.getByRole('link', { name: 'ביטול' }).click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test('C3: "save my version anyway" after a conflict still waits for the server (the blocking path)', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.soup}/edit`);
  await expect(page.getByLabel('שם המתכון')).toHaveValue('מרק עוף של סבתא');
  await page.getByLabel('שם המתכון').fill('מרק עוף של סבתא, לשבת');
  await adminMerge(`families/${familyId}/recipes/${R.soup}`, { version: 2, story: 'נוסף על ידי אחות', updatedAt: new Date() });
  await expect(page.getByRole('alert').filter({ hasText: 'מישהו אחר במשפחה שמר שינויים' })).toBeVisible();
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת הגרסה שלי בכל זאת' }).click();
  await expect(page.getByRole('button', { name: 'שומרים…' })).toBeDisabled();
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.soup}/edit$`)); // still in the editor: no optimistic move
  release();
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.soup}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'מרק עוף של סבתא, לשבת' })).toBeVisible();
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test('C3: an edit of a recipe whose create the server has not confirmed yet waits for it, then saves with the stored createdAt (CI 43589050351)', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('עוגת גזר של דודה שושנה');
  await page.getByRole('textbox', { name: 'שלב 1', exact: true }).fill('מערבבים ואופים 45 דקות');
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת גזר של דודה שושנה' })).toBeVisible();
  const id = new RegExp('#/recipe/([A-Za-z0-9]{20})$').exec(page.url())?.[1] ?? '';
  const path = `families/${familyId}/recipes/${id}`;

  // Edited at once, while the create is still on its way: its createdAt is the server's, not known yet.
  await recipeAction(page, 'עריכה');
  await page.getByLabel('שם המתכון').fill('עוגת גזר של דודה שושנה, בלי סוכר');
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  // The honest state: still in the editor, saving, until the server has the recipe.
  await expect(page.getByRole('button', { name: 'שומרים…' })).toBeDisabled();
  // The form is locked meanwhile, so nothing typed now is silently left out of the save (Fable F2).
  await expect(page.getByLabel('שם המתכון')).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'שלב 1', exact: true })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'חזרה למתכון' })).toBeVisible(); // leaving still works
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(new RegExp(`#/recipe/${id}/edit$`));
  expect(await onServer(path), 'the create is held back').toBe(false);

  release();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת גזר של דודה שושנה, בלי סוכר' })).toBeVisible({ timeout: 15_000 });
  type Stored = { version?: { integerValue?: string }; title?: { stringValue?: string }; createdAt?: { timestampValue?: string }; updatedAt?: { timestampValue?: string } } | null;
  await expect.poll(async () => ((await adminGet(path)) as Stored)?.version?.integerValue, { timeout: 15_000 }).toBe('2');
  const stored = (await adminGet(path)) as Stored;
  expect(stored?.title?.stringValue).toBe('עוגת גזר של דודה שושנה, בלי סוכר');
  // createdAt is still the create's server time (the edit came later).
  const createdAt = stored?.createdAt?.timestampValue ?? '';
  expect(createdAt).not.toBe('');
  expect(Date.parse(createdAt)).toBeLessThanOrEqual(Date.parse(stored?.updatedAt?.timestampValue ?? ''));
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test('C3: delete right after creating, while the create is held back: "מוחקים…" until the server has it, then the bin and a working undo', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('ניסוי של מאפה תמרים');
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'ניסוי של מאפה תמרים' })).toBeVisible();
  const id = new RegExp('#/recipe/([A-Za-z0-9]{20})$').exec(page.url())?.[1] ?? '';
  const path = `families/${familyId}/recipes/${id}`;

  await recipeAction(page, 'מחיקה');
  // The honest state: nothing is in the bin yet, the page stays, a bar says it is deleting.
  await expect(page.getByRole('status').filter({ hasText: 'מוחקים…' })).toBeVisible();
  await recipeAction(page, 'מחיקה'); // pressed again while it waits: nothing more starts (Fable F1)
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(new RegExp(`#/recipe/${id}$`));
  await expect(page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' })).toHaveCount(0);
  expect(await onServer(path), 'the create is held back').toBe(false);

  release();
  await expect(page).toHaveURL(/#\/$/, { timeout: 15_000 });
  const toast = page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' });
  await expect(toast).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'מוחקים…' })).toHaveCount(0);
  await expect.poll(() => trashedOnServer(path), { timeout: 15_000 }).toBe(true);
  type Stored = { version?: { integerValue?: string }; createdAt?: { timestampValue?: string } } | null;
  const trashed = (await adminGet(path)) as Stored;
  expect(trashed?.version?.integerValue).toBe('2');
  expect(trashed?.createdAt?.timestampValue ?? '').not.toBe('');
  await expect(page.getByRole('alert').filter({ hasText: 'המחיקה נכשלה' })).toHaveCount(0);

  // The undo (version 3) is built on the confirmed copy too.
  await toast.getByRole('button', { name: 'ביטול' }).click();
  await expect.poll(() => trashedOnServer(path), { timeout: 15_000 }).toBe(false);
  expect(((await adminGet(path)) as Stored)?.version?.integerValue).toBe('3');
  await expect(page.getByRole('link', { name: /ניסוי של מאפה תמרים/ })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'נכשל' })).toHaveCount(0);
});

test('C3: delete moves to the recycle bin at once, goes home and offers an undo; without it the recipe stays in the bin', async ({ page }) => {
  const UNDO = 'rTrashUndoUXE2E00001';
  const KEEP = 'rTrashKeepUXE2E00002';
  const base = `families/${familyId}/recipes`;
  await adminSet(`${base}/${UNDO}`, recipe('מרק עדשים לגריעה', { ingredientGroups: group([item(2, 'cup', 'עדשים כתומות')]), steps: [step('מבשלים.')] }));
  await adminSet(`${base}/${KEEP}`, recipe('פשטידת ברוקולי למחיקה', { ingredientGroups: group([item(1, 'piece', 'ברוקולי')]), steps: [step('אופים.')] }));
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/#/recipe/${UNDO}`);
  await expect(page.getByRole('heading', { level: 1, name: 'מרק עדשים לגריעה' })).toBeVisible();
  await recipeAction(page, 'מחיקה');
  // No confirm step: home, with the bar.
  await expect(page).toHaveURL(/#\/$/);
  const toast = page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' });
  await expect(toast).toBeVisible();
  await expect(page.getByRole('link', { name: /מרק עדשים לגריעה/ })).toHaveCount(0);
  // Not under the bottom bar.
  const toastBox = await toast.getByTestId('toast').boundingBox();
  const barBox = await bar(page).boundingBox();
  expect((toastBox?.y ?? 0) + (toastBox?.height ?? 0)).toBeLessThanOrEqual((barBox?.y ?? 0) + 0.5);
  expect(toastBox?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((toastBox?.x ?? 0) + (toastBox?.width ?? 0)).toBeLessThanOrEqual(390);
  await guards(page, 'C3 home with the undo bar');
  await expect(toast).toBeVisible(); // guards() resizes the window: the bar is still there

  await toast.getByRole('button', { name: 'ביטול' }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole('link', { name: /מרק עדשים לגריעה/ })).toBeVisible();
  await expect.poll(() => trashedOnServer(`${base}/${UNDO}`)).toBe(false);
  await expect.poll(() => onServer(`${base}/${UNDO}`)).toBe(true);

  // Without undo: the bar goes by itself after 8 seconds, the recipe is in the bin.
  await page.goto(`/#/recipe/${KEEP}`);
  await recipeAction(page, 'מחיקה');
  await expect(page).toHaveURL(/#\/$/);
  const second = page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' });
  await expect(second).toBeVisible();
  await expect(second).toBeHidden({ timeout: 12_000 });
  await expect.poll(() => trashedOnServer(`${base}/${KEEP}`)).toBe(true);
  await page.goto('/#/trash');
  await expect(page.getByTestId('trash-row').filter({ hasText: 'פשטידת ברוקולי למחיקה' })).toBeVisible();
  await expect(page.getByTestId('trash-row').filter({ hasText: 'מרק עדשים לגריעה' })).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// C4: the planner on a phone: tap to pick, "add to plan" from a recipe page.
// ---------------------------------------------------------------------------------------------

const slotLi = (p: Page, key: string) => p.locator(`li[data-slot="${key}"]`);
const todayKey = () => DAYS[new Date().getDay()] ?? 'sun';
/** The meal "today" of the planner on a phone (today's day is the one open), by systemKey. */
async function mealIds() {
  return Object.fromEntries((await adminListOptions(familyId, 'meal')).filter((m) => m.systemKey).map((m) => [m.systemKey as string, m.id]));
}
async function planCells(week: string): Promise<Record<string, string>> {
  const doc = (await adminGet(`families/${familyId}/plans/${week}`)) as { slots?: { mapValue?: { fields?: Record<string, { stringValue?: string }> } } } | null;
  return Object.fromEntries(Object.entries(doc?.slots?.mapValue?.fields ?? {}).map(([k, v]) => [k, v.stringValue ?? '']));
}

test('C4: on a phone the planner has no drag list; each meal opens a search dialog; tapping adds and closes, "הוספת כמה" keeps it open', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/favorites/${uid}`, { recipeIds: [R.salad], updatedAt: new Date(), schemaVersion: 1 });
  await page.goto('/#/planner');
  await expect(page.getByRole('heading', { level: 1, name: 'תכנון שבועי' })).toBeVisible();
  // The drag source list is gone below lg; the week stays.
  await expect(page.getByTestId('planner-picker')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'מתכונים לגרירה' })).toBeHidden();
  await expect(page.getByTestId('planner-week')).toBeVisible();

  const dinner = slotLi(page, `${todayKey()}-dinner`);
  const add = dinner.getByRole('button', { name: /הוספת מתכון/ });
  await expect(add).toBeVisible();
  expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await add.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.getByRole('heading', { level: 2 })).toContainText(`הוספת מתכון: ${(await dinner.getAttribute('aria-label')) ?? ''}`);
  const box = await dialog.boundingBox();
  expect(box?.height, 'a full-height sheet on a phone').toBeGreaterThanOrEqual(840);
  const search = dialog.getByRole('searchbox', { name: 'חיפוש מתכון' });
  await expect(search).toBeFocused();
  // Empty query: favourites first, then everything.
  await expect(dialog.getByRole('heading', { name: 'מועדפים' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'כל המתכונים' })).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'מועדפים' }).getByRole('button', { name: /סלט חצילים של אמא/ })).toBeVisible();
  // Focus stays inside: Shift+Tab from the first control wraps to the last.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  await search.focus();

  await search.fill('חמין');
  await expect(dialog.getByRole('heading', { name: 'כל המתכונים' })).toHaveCount(0);
  await dialog.getByRole('button', { name: /חמין של שבת/ }).click();
  await expect(dialog).toHaveCount(0); // one pick, and it closes
  await expect(dinner.getByTestId('planned')).toHaveText(/חמין של שבת/);
  await expect(add).toBeFocused(); // focus is back on the button that opened it

  // Escape closes without adding.
  await add.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(dinner.getByTestId('planned')).toHaveCount(1);

  // Several at once, picked in quick succession: none is lost, and a picked one is marked.
  const lunch = slotLi(page, `${todayKey()}-lunch`);
  await lunch.getByRole('button', { name: /הוספת מתכון/ }).click();
  await dialog.getByRole('checkbox', { name: 'הוספת כמה' }).check();
  await dialog.getByRole('button', { name: /קוגל תפוחי אדמה/ }).click();
  await dialog.getByRole('button', { name: /עוגת מרציפן של סבתא רוחמה/ }).click();
  // The third from the keyboard, so the button that turns aria-disabled has the focus in every
  // browser: WebKit (Safari) never focuses a button on a mouse click, the focus goes to <body>
  // there whatever the app does (the Dialog's document-level Tab/Escape handling covers that case).
  await dialog.getByRole('button', { name: /חמין של שבת/ }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('נוסף ✓')).toHaveCount(3);
  await expect(dialog.getByRole('button', { name: /חמין של שבת/ })).toHaveAttribute('aria-disabled', 'true'); // already in this meal
  // aria-disabled, not disabled: the focus stays in the dialog, and the pick is announced.
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  await expect(dialog.getByRole('status')).toHaveText('נוסף: חמין של שבת');
  await dialog.getByRole('button', { name: /חמין של שבת/ }).click({ force: true }); // a no-op (Playwright treats aria-disabled as not clickable)
  await expect(dialog.getByText('נוסף ✓')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(lunch.getByTestId('planned')).toHaveCount(3);
  // The dialog open, through the layout guards at both sizes (the window resizes, so the meal buttons are re-made: no focus check here).
  await dinner.getByRole('button', { name: /הוספת מתכון/ }).click();
  await expect(dialog).toBeVisible();
  await guards(page, 'C4 the picker dialog');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const week = weekIdOf(new Date());
  await expect.poll(async () => (await planCells(week))[`${todayKey()}_${(await mealIds()).lunch}`]?.split(',').length).toBe(3);
  await guards(page, 'C4 the planner with picks');
});

test('C4: a meal with eight recipes is refused with the reason as text; the limit holds on a phone', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  const next = addWeeks(weekIdOf(new Date()), 1);
  const meals = await mealIds();
  const eight = Array.from({ length: 8 }, (_, i) => `rPlanFill${String(i).padStart(2, '0')}UXE2E000`).join(',');
  await adminSet(`families/${familyId}/plans/${next}`, { slots: { [`sun_${meals.breakfast}`]: eight }, updatedBy: 'uSeedUxPackageA0000', updatedAt: new Date(), schemaVersion: 2 });
  await page.goto(`/#/planner/${next}`);
  const breakfast = slotLi(page, 'sun-breakfast');
  await expect(breakfast.getByTestId('planned')).toHaveCount(8);
  const add = breakfast.getByRole('button', { name: /הוספת מתכון/ });
  await expect(add).toBeDisabled();
  await expect(breakfast.getByText('בארוחה הזאת כבר 8 מתכונים')).toBeVisible();
  // The next meal of that day still takes a recipe.
  await expect(slotLi(page, 'sun-lunch').getByRole('button', { name: /הוספת מתכון/ })).toBeEnabled();
  await guards(page, 'C4 a full meal');
});

test('C4: from a recipe page, "הוספה לתכנון השבועי" puts it in the chosen day and meal, with a link to the planner', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.salad}`);
  await openRecipeMenu(page);
  await expect(page.getByRole('menu', { name: RECIPE_MENU }).getByRole('menuitem')).toHaveText(['עריכה', 'עריכת עמוד', 'הוספה לתכנון השבועי', 'מחיקה']);
  await page.getByRole('menuitem', { name: 'הוספה לתכנון השבועי' }).click();
  const dialog = page.getByRole('dialog', { name: 'הוספה לתכנון השבועי' });
  await expect(dialog).toBeVisible();
  // Defaults: today, and the next meal by the time of day.
  const meals = await adminListOptions(familyId, 'meal');
  const ordered = ['breakfast', 'lunch', 'dinner'].map((k, i) => ({ ...(meals.find((m) => m.systemKey === k) as { id: string; label: string; systemKey: string }), order: i, normLabel: '', archived: false }));
  const expectedId = defaultMealId(ordered, new Date());
  // The option carries the day's own name for it (Friday night's dinner is "ארוחת ליל שבת").
  const expectedLabel = mealsForDay(todayKey(), ordered, {}).find((r) => r.mealId === expectedId)?.label ?? '';
  await expect(dialog.getByLabel('יום')).toHaveValue(todayKey());
  await expect(dialog.getByLabel('ארוחה')).toHaveValue(expectedId ?? '');
  await expect(dialog.getByLabel('ארוחה').locator('option:checked')).toHaveText(expectedLabel);
  await guards(page, 'C4 the add-to-plan dialog');

  await dialog.getByLabel('יום').selectOption('fri');
  await dialog.getByLabel('ארוחה').selectOption({ label: 'ארוחת ליל שבת' });
  await dialog.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: 'נוסף לתכנון השבועי' });
  await expect(toast).toBeVisible();
  // Friday's dinner may hold more than this pick: on a Friday, the C4 test above has already put
  // חמין של שבת in today's dinner, so the checks look for this recipe, not for the whole meal.
  const friDinner = async () => (await planCells(weekIdOf(new Date())))[`fri_${(await mealIds()).dinner}`] ?? '';
  await expect.poll(friDinner).toContain(R.salad);
  const written = await friDinner();
  expect(written.split(',').filter((id) => id === R.salad)).toHaveLength(1);
  await toast.getByRole('link', { name: 'לתכנון' }).click();
  await expect(page).toHaveURL(/#\/planner$/);
  await page.locator('li[data-day="fri"] summary').click();
  await expect(slotLi(page, 'fri-dinner').getByTestId('planned').filter({ hasText: 'סלט חצילים של אמא' })).toHaveCount(1);
  await expect(slotLi(page, 'fri-dinner')).toHaveAttribute('aria-label', 'שישי, ארוחת ליל שבת');

  // Adding the same recipe again to the same meal says so and writes nothing.
  await page.goto(`/#/recipe/${R.salad}`);
  await openRecipeMenu(page);
  await page.getByRole('menuitem', { name: 'הוספה לתכנון השבועי' }).click();
  await dialog.getByLabel('יום').selectOption('fri');
  await dialog.getByLabel('ארוחה').selectOption({ label: 'ארוחת ליל שבת' });
  await dialog.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('המתכון כבר בארוחה הזאת');
  expect(await friDinner()).toBe(written);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// C5: cook mode: full screen, thumb reach.
// ---------------------------------------------------------------------------------------------

test('C5: cook mode has no app header, footer or bottom bar; a slim top bar; Prev and Next in a bar at the thumb', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}/cook`);
  await expect(page.getByTestId('cook-step-text')).toBeVisible();
  await expect(page.getByRole('banner')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(bar(page)).toBeHidden();

  const top = page.getByTestId('cook-topbar');
  await expect(top.getByRole('heading', { level: 1, name: 'חמין של שבת' })).toBeVisible();
  await expect(top.getByRole('link', { name: 'יציאה ממצב בישול' })).toBeVisible();
  await expect(top).toContainText('שלב 1 מתוך 2');
  expect((await top.boundingBox())?.height).toBeLessThanOrEqual(72);

  const next = page.getByRole('button', { name: 'הבא' });
  const prev = page.getByRole('button', { name: 'הקודם' });
  const nb = await next.boundingBox();
  const pb = await prev.boundingBox();
  expect((nb?.y ?? 0) + (nb?.height ?? 0), 'the Next button sits at the bottom of the screen').toBeGreaterThanOrEqual(844 - 100);
  expect((nb?.y ?? 0) + (nb?.height ?? 0)).toBeLessThanOrEqual(844);
  expect(nb?.height).toBeGreaterThanOrEqual(56);
  expect(pb?.height).toBeGreaterThanOrEqual(56);
  expect(nb?.width ?? 0, 'Next is the wider, filled one').toBeGreaterThan(pb?.width ?? 999);
  await expect(next).toHaveClass(/bg-accent/);
  // DOM order: Previous first, Next second; in right-to-left that puts Next on the left.
  expect(await prev.evaluate((p, n) => Boolean(p.compareDocumentPosition(n as Node) & Node.DOCUMENT_POSITION_FOLLOWING), await next.elementHandle())).toBe(true);
  expect(nb?.x ?? 0).toBeLessThan(pb?.x ?? 0);
  await expect(prev).toBeDisabled();

  // The bar never covers the end of the page.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const barTop = (await page.getByTestId('cook-bottombar').boundingBox())?.y ?? 0;
  const lastRow = await page.getByRole('listitem').filter({ hasText: 'שמן זית' }).last().boundingBox();
  expect((lastRow?.y ?? 0) + (lastRow?.height ?? 0)).toBeLessThanOrEqual(barTop + 0.5);
  await guards(page, 'C5 cook mode');
});

test('C5: a horizontal swipe on the step moves one step (toward the start side = next); taps, slow and short moves do not', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}/cook`);
  const text = page.getByTestId('cook-step-text');
  await expect(text).toHaveText('מסדרים בסיר את כל המצרכים.');
  const box = (await text.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  // A finger: touch pointer events on the step text (what a phone sends).
  const drag = (dx: number, holdMs = 0, pointerType = 'touch') =>
    page.evaluate(
      async (a) => {
        const el = document.querySelector('[data-testid="cook-step-text"]');
        if (!el) throw new Error('no step');
        const ev = (type: string, x: number) => new PointerEvent(type, { pointerType: a.pointerType, pointerId: 7, isPrimary: true, clientX: x, clientY: a.cy, bubbles: true, cancelable: true });
        el.dispatchEvent(ev('pointerdown', a.cx));
        if (a.holdMs) await new Promise((r) => setTimeout(r, a.holdMs));
        el.dispatchEvent(ev('pointermove', a.cx + a.dx / 2));
        el.dispatchEvent(ev('pointerup', a.cx + a.dx));
      },
      { cx, cy, dx, holdMs, pointerType },
    );
  // A mouse is not a swipe (a drag over the text selects it), nor a tap, a 40 px nudge or a slow (700 ms) touch drag.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 150, cy, { steps: 4 });
  await page.mouse.up();
  await drag(150, 0, 'mouse');
  await page.mouse.click(cx, cy);
  await drag(40);
  await drag(150, 700);
  await expect(text).toHaveText('מסדרים בסיר את כל המצרכים.');
  // A second finger (not the primary pointer) does not swipe either.
  await text.evaluate((el, a) => {
    const ev = (type: string, x: number) => new PointerEvent(type, { pointerType: 'touch', pointerId: 9, isPrimary: false, clientX: x, clientY: a.cy, bubbles: true });
    el.dispatchEvent(ev('pointerdown', a.cx));
    el.dispatchEvent(ev('pointerup', a.cx + 150));
  }, { cx, cy });
  await expect(text).toHaveText('מסדרים בסיר את כל המצרכים.');
  // The finger moves right (toward the start side in RTL): the next step, as the "הבא" button on the left would.
  await drag(150);
  await expect(text).toHaveText('מבשלים כל הלילה על הפלטה.');
  await expect(page.getByTestId('cook-topbar')).toContainText('שלב 2 מתוך 2');
  // At the last step another swipe stays there; the other way goes back.
  await drag(150);
  await expect(text).toHaveText('מבשלים כל הלילה על הפלטה.');
  await drag(-150);
  await expect(text).toHaveText('מסדרים בסיר את כל המצרכים.');
});

test('C5: the servings chosen on the recipe page carry into cook mode (?s=), scaling the quantities; a bad value falls back; notes show', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}`);
  const more = page.getByRole('button', { name: 'יותר מנות' });
  for (let i = 0; i < 4; i++) await more.click(); // 8 -> 12
  await page.getByRole('link', { name: 'מצב בישול' }).click();
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.chamin}/cook\\?s=12$`));
  await expect(page.getByTestId('cook-servings')).toHaveText('12');
  const rows = page.getByRole('listitem');
  await expect(rows.filter({ hasText: 'ביצים' }).locator('[data-qty]')).toHaveText('9'); // 6 for 8, so 9 for 12
  await expect(rows.filter({ hasText: 'שמן זית' })).toContainText('לטיגון'); // the ingredient's note, next to its name
  await expect(rows.filter({ hasText: 'שמן זית' }).locator('[data-qty]')).toHaveText('3');

  // Without the parameter (or with a bad one) it starts from the recipe's own servings.
  for (const q of ['', '?s=999', '?s=abc', '?s=0']) {
    await page.goto(`/#/recipe/${R.chamin}/cook${q}`);
    await expect(page.getByTestId('cook-servings'), q).toHaveText('8');
  }
});

test('C5: the last step says "סיימתי", and offers "הכנתי את זה", which writes the made-it entry', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.salad}/cook`); // one step: the first is the last
  await expect(page.getByTestId('cook-step-text')).toBeVisible();
  await expect(page.getByRole('button', { name: 'הבא' })).toHaveCount(0);
  const done = page.getByRole('link', { name: 'סיימתי' });
  await expect(done).toBeVisible();
  await expect(done).toHaveAttribute('href', `#/recipe/${R.salad}`);
  const made = page.getByRole('button', { name: 'הכנתי את זה' });
  await expect(made).toBeVisible();
  await made.click();
  await expect(page.getByText('נרשם: הכנתי את זה')).toBeVisible();
  await expect(made).toHaveCount(0);
  await done.click();
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.salad}$`));
  await expect(page.getByTestId('madeit-count')).toContainText('הוכן פעם אחת');

  // Two steps: "הבא" until the last, where it turns into "סיימתי".
  await page.goto(`/#/recipe/${R.chamin}/cook`);
  await page.getByRole('button', { name: 'הבא' }).click();
  await expect(page.getByRole('link', { name: 'סיימתי' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'הבא' })).toHaveCount(0);
  await guards(page, 'C5 cook mode, last step');
});

// ---------------------------------------------------------------------------------------------
// Fable review of C1-C3 (F1, F2, F4, F6): drafts and the instant save.
// ---------------------------------------------------------------------------------------------

const draftTitles = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('cookbook.editorDraft.'))
      .map((k) => (JSON.parse(localStorage.getItem(k) ?? '{}') as { form?: { title?: string } }).form?.title ?? ''),
  );

test('C2/C3 (review F1): the late confirmation of recipe A does not clear the draft of recipe B', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('פשטידה א, מחכה לאישור');
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'פשטידה א, מחכה לאישור' })).toBeVisible();
  // Recipe B, started while A's save is not confirmed: the same draft key.
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('פשטידה ב, עוד לא נשמרה');
  // Fable final review M2: A's draft has a key of its own (`new.<id>`) beside B's, instead of sharing it.
  await expect.poll(() => draftTitles(page), { timeout: 5000 }).toEqual(expect.arrayContaining(['פשטידה א, מחכה לאישור', 'פשטידה ב, עוד לא נשמרה']));
  expect(await draftKeys(page)).toHaveLength(2);
  release();
  // A's acknowledgement arrives: only A's own draft goes.
  await expect.poll(() => draftTitles(page), { timeout: 15_000 }).toEqual(['פשטידה ב, עוד לא נשמרה']);
  await page.waitForTimeout(1500);
  expect(await draftTitles(page), 'B\'s draft is still there').toEqual(['פשטידה ב, עוד לא נשמרה']);
  await page.reload();
  await expect(page.getByTestId('draft-banner')).toContainText(DRAFT_BANNER);
  await page.getByTestId('draft-banner').getByRole('button', { name: 'מחיקת הטיוטה' }).click();
});

test('C2 (review F2): a reload before the server confirmed the save offers no draft and makes no duplicate; the stale draft goes once the server has it', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('פשטידת תרד שאושרה אחרי רענון');
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'פשטידת תרד שאושרה אחרי רענון' })).toBeVisible();
  await expect(page).toHaveURL(/#\/recipe\/[A-Za-z0-9]{20}$/);
  const id = new RegExp('#/recipe/([A-Za-z0-9]{20})$').exec(page.url())?.[1] ?? '';
  expect(await draftKeys(page)).toHaveLength(1);

  // Reload with the write still on its way, and open a new recipe: no banner (the device holds the save).
  await page.reload();
  await page.goto('/#/recipe/new');
  await expect(page.getByLabel('שם המתכון')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('draft-banner')).toBeHidden();
  expect(await draftKeys(page), 'the draft is kept while the server has not confirmed').toHaveLength(1);

  release();
  // Once the server has the recipe, the next editor removes the stale draft, still without a banner.
  // The editor decides once, when it opens, and only removes the draft when this device has the
  // server's confirmation too. So the editor is reopened by hash changes, never by a reload: a
  // reload every 700 ms restarted the database client before it had stored the confirmation, and in
  // Playwright's WebKit on Windows (IndexedDB answers on the 15.6 ms Windows timer tick, see
  // playwright.config.ts) it never got there.
  await expect.poll(() => onServer(`families/${familyId}/recipes/${id}`), { timeout: 30_000 }).toBe(true);
  await expect
    .poll(async () => {
      await page.goto('/#/');
      await page.goto('/#/recipe/new');
      await expect(page.getByLabel('שם המתכון')).toBeVisible();
      await page.waitForTimeout(700);
      return (await draftKeys(page)).length;
    }, { timeout: 45_000 })
    .toBe(0);
  await expect(page.getByTestId('draft-banner')).toBeHidden();
  await page.goto('/#/');
  await expect(page.getByRole('link', { name: /פשטידת תרד שאושרה אחרי רענון/ })).toHaveCount(1);
});

test('C2 (review F2): a blank trailing row is not an unsaved change: no banner, and the draft goes once the server agrees', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.salad}/edit`);
  await expect(page.getByLabel('שם המתכון')).toHaveValue('סלט חצילים של אמא');
  await page.getByRole('button', { name: 'הוספת רכיב' }).click(); // a blank row, nothing else
  await expect.poll(() => draftKeys(page), { timeout: 5000 }).toHaveLength(1);
  await page.reload();
  await expect(page.getByLabel('שם המתכון')).toHaveValue('סלט חצילים של אמא');
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('draft-banner')).toBeHidden();
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test('C2 (review F6): signing out right after typing leaves no draft; losing the connection keeps what was typed in the last 800 ms', async ({ page, context }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('הוקלד ממש לפני התנתקות');
  await page.getByRole('button', { name: 'הגדרות' }).click();
  await page.getByRole('button', { name: 'התנתקות' }).click(); // before the 800 ms are up
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await draftKeys(page)).toEqual([]);

  await signIn(page, OWNER);
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill('הוקלד רגע לפני שהחיבור נפל');
  await context.setOffline(true); // the editor is replaced at once (no editing offline)
  await expect(page.getByText('אין הרשאת עריכה')).toBeVisible();
  await expect.poll(() => draftTitles(page)).toEqual(['הוקלד רגע לפני שהחיבור נפל']);
  await context.setOffline(false);
});

test('F4: opening an editor removes drafts that are expired or unreadable, from anyone, and keeps the rest', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/');
  await page.evaluate(() => {
    const old = Date.now() - 15 * 24 * 3600_000;
    localStorage.setItem('cookbook.editorDraft.uOtherPerson1234567890.fZ3pL8wQ1xK6mR9tYv2B.rOldUX2E000000000001', JSON.stringify({ form: {}, savedAt: old, baseVersion: 1 }));
    localStorage.setItem('cookbook.editorDraft.uOtherPerson1234567890.fZ3pL8wQ1xK6mR9tYv2B.rJunkUX2E00000000001', '{not json');
    localStorage.setItem('cookbook.editorDraft.uOtherPerson1234567890.fZ3pL8wQ1xK6mR9tYv2B.rFreshUX2E0000000001', JSON.stringify({ form: {}, savedAt: Date.now(), baseVersion: 1 }));
  });
  await page.goto('/#/recipe/new');
  await expect(page.getByLabel('שם המתכון')).toBeVisible();
  await expect.poll(() => draftKeys(page)).toEqual(['cookbook.editorDraft.uOtherPerson1234567890.fZ3pL8wQ1xK6mR9tYv2B.rFreshUX2E0000000001']);
  await page.evaluate(() => localStorage.removeItem('cookbook.editorDraft.uOtherPerson1234567890.fZ3pL8wQ1xK6mR9tYv2B.rFreshUX2E0000000001'));
});

// ---- Package D ----------------------------------------------------------------------------------

test('D1: the advisor shows its stages (sending, thinking) from real events; text typed while waiting is kept, an unchanged question is cleared', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/advisor');
  let release: () => void = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route('**/ai/advise', async (route) => {
    await held;
    await route.fallback();
  });
  const box = page.getByLabel('מה מתחשק לכם?');
  await box.fill('משהו חם לשבת בחורף');
  await page.getByRole('button', { name: 'שאלה ליועץ' }).click();
  const progress = page.getByTestId('ai-progress');
  await expect(progress).toBeVisible();
  // "Sending" is done as soon as the request is out; the answer is what we wait for.
  await expect(progress.locator('[data-state="current"]')).toContainText('היועץ חושב (עד דקה)');
  await expect(progress.locator('[data-state="done"]')).toHaveCount(1);
  await expect(progress.getByRole('status')).toHaveText('היועץ חושב (עד דקה)');
  // The person goes on typing the next question while the answer is on its way.
  await box.fill('ועוד משהו: בלי גלוטן');
  await guards(page, 'advisor waiting');
  release();
  await expect(page.getByTestId('advisor-answer')).toHaveCount(1);
  await expect(progress).toHaveCount(0);
  await expect(box).toHaveValue('ועוד משהו: בלי גלוטן'); // not wiped by the first answer
  // Asking the text that is still there clears it once answered.
  await page.getByRole('button', { name: 'שאלה ליועץ' }).click();
  await expect(page.getByTestId('advisor-answer')).toHaveCount(2);
  await expect(box).toHaveValue('');
});

// Fable review of D4 (F1, F3): content-visibility: auto applies paint containment to the tile's <li>, which
// clips whatever paints outside its box: the 3 px keyboard focus ring (offset 2 px) and the card shadow of
// the <article>. The lazy <li> therefore has room around the article, and a card with a photo is taller.
test('D4 (review F1/F3): a tile from the 13th on keeps its focus ring and shadow inside the box that is clipped', async ({ page }) => {
  test.setTimeout(90_000);
  const LAZY_OWNER = person('ima.lazy-ux');
  await seedCreators([LAZY_OWNER]);
  await signIn(page, LAZY_OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת רשימה ארוכה');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת רשימה ארוכה' })).toBeVisible();
  const fam = await adminFamilyIdOf(LAZY_OWNER);
  for (let i = 1; i <= 16; i++) await adminSet(`families/${fam}/recipes/rLazyUX${String(i).padStart(2, '0')}E2E0000000`, recipe(`מתכון מספר ${i} של סבתא רחל`, { prepMin: 10 + i, cookMin: 30 }));
  await page.reload();
  const tiles = page.locator('ul[aria-label="רשימת מתכונים"] > li');
  await expect(tiles).toHaveCount(16);

  for (const size of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    // Keyboard focus on tile 14's link (so the focus ring is the :focus-visible one): a key press,
    // then the focus. Not Tab from tile 13's link: Safari's Tab skips links unless "Press Tab to
    // highlight each item" is on, and Playwright's WebKit does the same.
    const lazy = tiles.nth(13);
    await tiles.nth(12).getByRole('link').focus();
    await page.keyboard.press('Tab');
    await lazy.getByRole('link').focus();
    await expect(lazy.getByRole('link')).toBeFocused();
    expect(await lazy.getByRole('link').evaluate((a) => a.matches(':focus-visible')), `${size.width}px`).toBe(true);
    const m = await lazy.evaluate((li) => {
      const article = li.querySelector('article') as HTMLElement;
      const a = article.getBoundingClientRect();
      const l = li.getBoundingClientRect();
      const cs = getComputedStyle(article);
      return {
        contentVisibility: getComputedStyle(li).contentVisibility,
        outline: { width: parseFloat(cs.outlineWidth), offset: parseFloat(cs.outlineOffset), style: cs.outlineStyle },
        room: { start: Math.min(a.left - l.left, l.right - a.right), top: a.top - l.top, bottom: l.bottom - a.bottom },
        intrinsic: getComputedStyle(li).containIntrinsicBlockSize,
      };
    });
    expect(m.contentVisibility, `${size.width}px`).toBe('auto');
    expect(m.outline.style, `${size.width}px: the ring shows`).not.toBe('none');
    const ring = m.outline.width + m.outline.offset; // 3 + 2 px beyond the card
    // Room for the ring on every side, and for the shadow beyond it (0.5rem = 8 px).
    expect(m.room.start, `${size.width}px start/end`).toBeGreaterThanOrEqual(Math.max(ring, 8) - 0.5);
    expect(m.room.top, `${size.width}px top`).toBeGreaterThanOrEqual(Math.max(ring, 8) - 0.5);
    expect(m.room.bottom, `${size.width}px bottom`).toBeGreaterThanOrEqual(Math.max(ring, 8) - 0.5);
    // F3: cards with a photo are about 20rem tall; a phone row stays small.
    expect(m.intrinsic, `${size.width}px`).toBe(size.width >= 640 ? 'auto 320px' : 'auto 128px');
  }
  await guards(page, 'home with 16 tiles');
});

// ---------------------------------------------------------------------------------------------
// Fable final review of the whole run (M1-M3, L1-L8).
// ---------------------------------------------------------------------------------------------

test('M1: a toast raised before cook mode stands above the cook bar, not on top of it', async ({ page }) => {
  const GONE = 'rToastCookUXE2E000003';
  await adminSet(`families/${familyId}/recipes/${GONE}`, recipe('מרק כתום למחיקה', { ingredientGroups: group([item(1, 'piece', 'דלעת')]), steps: [step('מבשלים.')] }));
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${GONE}`);
  await expect(page.getByRole('heading', { level: 1, name: 'מרק כתום למחיקה' })).toBeVisible();
  await recipeAction(page, 'מחיקה');
  const toast = page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' });
  await expect(toast).toBeVisible();
  // Into cook mode with the bar still up (a hash change: the app, and its toast, stay).
  await page.evaluate((id) => {
    location.hash = `#/recipe/${id}/cook`;
  }, R.chamin);
  await expect(page.getByTestId('cook-step-text')).toBeVisible();
  await expect(toast).toBeVisible();
  const toastBox = await toast.getByTestId('toast').boundingBox();
  const cookBar = await page.getByTestId('cook-bottombar').boundingBox();
  expect(toastBox, 'the toast is on screen').not.toBeNull();
  expect((toastBox?.y ?? 0) + (toastBox?.height ?? 0), 'the toast ends above the cook bar').toBeLessThanOrEqual((cookBar?.y ?? 0) + 0.5);
  // The buttons of the bar are reachable: nothing of the toast overlaps "הבא".
  const next = await page.getByRole('button', { name: 'הבא' }).boundingBox();
  expect((toastBox?.y ?? 0) + (toastBox?.height ?? 0)).toBeLessThanOrEqual((next?.y ?? 0) + 0.5);
  await page.getByRole('button', { name: 'הבא' }).click({ timeout: 3000 });
  await expect(page.getByTestId('cook-topbar')).toContainText('שלב 2 מתוך 2');
});

test('M2: recipe A is saved (unconfirmed) and B is typed after it; when A is refused, A\'s draft is offered through the error bar and B\'s draft is intact', async ({ page }) => {
  test.setTimeout(90_000);
  const A_TITLE = 'פשטידה א, שהשרת ידחה';
  const B_TITLE = 'עוגת שוקולד ב, שמוקלדת אחריה';
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill(A_TITLE);
  const release = await holdWrites(page);
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: A_TITLE })).toBeVisible();
  const id = new RegExp('#/recipe/([A-Za-z0-9]{20})$').exec(page.url())?.[1] ?? '';
  // The saved form has a key of its own, `new.<id>`: the key a second new recipe uses is free.
  expect(await draftKeys(page)).toEqual([expect.stringMatching(new RegExp(`\\.new\\.${id}$`))]);

  // Recipe B, typed while A is unconfirmed: its draft is written beside A's, not over it.
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill(B_TITLE);
  await expect.poll(() => draftTitles(page), { timeout: 5000 }).toEqual(expect.arrayContaining([A_TITLE, B_TITLE]));
  expect(await draftKeys(page)).toHaveLength(2);

  // The server refuses A's create: the recipe already exists there (so the write is no create), the rules say no.
  await adminSet(`families/${familyId}/recipes/${id}`, recipe('כבר קיים בשרת', { version: 1, deletedAt: new Date(), deletedBy: 'uSeedUxPackageA0000' })); // in the bin: not on the home page
  release();
  const errorBar = page.getByRole('alert').filter({ hasText: 'השמירה נכשלה' });
  await expect(errorBar).toBeVisible({ timeout: 20_000 });
  const link = errorBar.getByRole('link', { name: 'חזרה לעריכה' });
  await expect(link).toHaveAttribute('href', `#/recipe/new?d=${id}`);
  expect(await draftTitles(page), 'both drafts are still on the device').toEqual(expect.arrayContaining([A_TITLE, B_TITLE]));
  expect(await draftKeys(page)).toHaveLength(2);
  // The refusal made the server's copy a stand-in; the recipe is not on the server (a check of the draft would say "saved" otherwise).
  await adminDelete(`families/${familyId}/recipes/${id}`);
  await page.waitForTimeout(1500);

  // The way back: B is still being typed, so leaving it asks first (the person chooses B's fate); then A's draft is offered, not B's.
  await link.click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect(page).toHaveURL(new RegExp(`#/recipe/new\\?d=${id}$`));
  await expect(page.getByTestId('draft-banner')).toContainText(DRAFT_BANNER);
  expect(await draftTitles(page), 'A\'s draft is the one left on the device').toEqual([A_TITLE]);

  // A closed error bar does not strand the draft: the plain new-recipe page offers the one the server refused.
  await page.goto('/#/recipe/new');
  const banner = page.getByTestId('draft-banner');
  await expect(banner).toContainText(DRAFT_BANNER);
  await banner.getByRole('button', { name: 'המשך מהטיוטה' }).click();
  await expect(page.getByLabel('שם המתכון')).toHaveValue(A_TITLE);
  await guards(page, 'M2 editor continued from the failed draft');

  // Throw A away: its own key goes.
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await page.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test('L2: the cook-mode exit link is at least 44x44 on a phone; from sm up there is a divider between it and the title', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}/cook`);
  const exit = page.getByTestId('cook-topbar').getByRole('link', { name: 'יציאה ממצב בישול' });
  await expect(exit).toBeVisible();
  const box = await exit.boundingBox();
  expect(box?.width ?? 0, 'width').toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0, 'height').toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 800, height: 900 });
  const wide = await exit.boundingBox();
  const title = await page.getByTestId('cook-topbar').getByRole('heading', { level: 1 }).boundingBox();
  // RTL: the link is at the start (right), the title to its left; a gap of at least 12 px between them.
  expect((wide?.x ?? 0) - ((title?.x ?? 0) + (title?.width ?? 0)), 'gap between title and exit link').toBeGreaterThanOrEqual(12);
  await expect(page.getByTestId('cook-topbar-divider')).toBeVisible();
});

/**
 * The app's own voice, observable and short. Auto-readout is on (stored as chosen before, C5), and the
 * speaking gate (src/cook/speakingGate.ts) makes the recognizer ignore everything heard while the app
 * speaks and for SPEAKING_TAIL_MS after: a command sent in that window is dropped, as it should be. So a
 * test that speaks to the page first waits for the readout that its last action caused (`next()`).
 * - The neural readout (Worker /ai/tts, answered by the fake Gemini with 50 ms of audio) is seen through the
 *   Web Audio source it plays on.
 * - Web Speech is replaced by a fake voice that speaks for 40 ms, so a machine's own Hebrew voice (seconds long)
 *   or the lack of one (CI) changes nothing.
 * `next()` waits for a readout that began since the last call, then for it to end plus the gate's tail.
 */
async function trackReadout(page: Page) {
  await page.unroute(TTS_URL); // the readout of these tests goes through the real Worker and the fake Gemini
  await page.addInitScript(() => {
    // C5: the readout is off until the person chooses; these tests start where they turned it on before.
    try {
      localStorage.setItem('cookbook.cookReadout', 'on');
    } catch {
      // an opaque origin (about:blank) has no storage; the app's own pages do
    }
    const r = { starts: 0, seen: 0, active: 0, lastEnd: 0 };
    (window as unknown as { __readout: typeof r }).__readout = r;
    const begin = () => {
      r.starts++;
      r.active++;
      let over = false;
      return () => {
        if (over) return;
        over = true;
        r.active--;
        r.lastEnd = Date.now();
      };
    };
    const live = new Set<{ u: SpeechSynthesisUtterance; timer: ReturnType<typeof setTimeout>; end: () => void }>();
    const fire = (u: SpeechSynthesisUtterance, type: string, extra: object = {}) => u.dispatchEvent(Object.assign(new Event(type), extra));
    const synth = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => [],
      addEventListener() {},
      removeEventListener() {},
      pause() {},
      resume() {},
      speak(u: SpeechSynthesisUtterance) {
        if (!u.text.trim()) return; // the silent priming utterance
        const entry = {
          u,
          end: begin(),
          timer: setTimeout(() => {
            live.delete(entry);
            synth.speaking = live.size > 0;
            fire(u, 'end');
            entry.end();
          }, 40),
        };
        live.add(entry);
        synth.speaking = true;
      },
      cancel() {
        for (const e of [...live]) {
          clearTimeout(e.timer);
          live.delete(e);
          fire(e.u, 'error', { error: 'canceled' });
          e.end();
        }
        synth.speaking = false;
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    // Some browsers (Playwright's WebKit on Windows) have no Web Audio globals at all: then only the fake voice speaks.
    if (typeof AudioBufferSourceNode !== 'undefined') {
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>) {
        this.addEventListener('ended', begin());
        return start.apply(this, args);
      };
    }
  });
  return {
    async next() {
      // Where the browser can neither speak (no SpeechSynthesisUtterance) nor play decoded audio (no AudioBufferSourceNode),
      // as Playwright's WebKit on Windows, the app reads nothing and there is nothing to wait for.
      const canSpeak = await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return typeof w.SpeechSynthesisUtterance === 'function' || typeof w.AudioBufferSourceNode === 'function';
      });
      if (!canSpeak) return;
      await page.waitForFunction(() => {
        const r = (window as unknown as { __readout: { starts: number; seen: number } }).__readout;
        return r.starts > r.seen;
      });
      await page.waitForFunction((tail) => {
        const r = (window as unknown as { __readout: { active: number; lastEnd: number } }).__readout;
        return r.active === 0 && Date.now() - r.lastEnd >= tail;
      }, SPEAKING_TAIL_MS + 50);
      await page.evaluate(() => {
        const r = (window as unknown as { __readout: { starts: number; seen: number } }).__readout;
        r.seen = r.starts;
      });
    },
  };
}

test('voice: "סיום" leaves cook mode at once; with a ticked ingredient the first one asks and the second leaves', async ({ page }) => {
  const spoken = await trackReadout(page);
  await page.addInitScript(() => {
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor() {
        (window as unknown as { __rec: FakeRec }).__rec = this;
      }
      start() {}
      stop() {}
      emit(t: string) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
      }
    }
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeRec;
  });
  const say = (t: string) => page.evaluate((x) => (window as unknown as { __rec: { emit(t: string): void } }).__rec.emit(x), t);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${R.chamin}/cook`);
  await page.getByTestId('voice-control-btn').click();
  await expect(page.getByTestId('voice-control-btn')).toHaveAttribute('aria-pressed', 'true');
  await spoken.next(); // turning the voice on reads the step; the gate ignores the microphone until it is over

  await say('עצור');
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.chamin}$`));
  // Cook mode is really gone before it is opened again: the URL changes first, and in WebKit the
  // goto below came 4 ms later, before the page re-rendered, so the click hit the old cook page's
  // button (still listening) and turned the voice off.
  await expect(page.getByTestId('cook-step-text')).toHaveCount(0);

  await page.goto(`/#/recipe/${R.chamin}/cook`);
  await page.getByTestId('voice-control-btn').click();
  await expect(page.getByTestId('voice-control-btn')).toHaveAttribute('aria-pressed', 'true');
  await spoken.next();
  await page.getByRole('checkbox').first().check();
  await say('סיום');
  await expect(page.getByText('לצאת ממצב בישול?')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/cook$`));
  await spoken.next(); // the question is read aloud; the second "סיום" must come after the readout and the gate's tail
  // The page notes "the question is open" in an effect after the question is drawn (finishState in
  // CookModePage). Two frames let that effect run first: Playwright's WebKit on Windows runs React's
  // scheduled work on the 15.6 ms timer tick, and a "סיום" sent in between was taken for the first one.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await say('סיום');
  await expect(page).toHaveURL(new RegExp(`#/recipe/${R.chamin}$`));
});

test('L3: after a delete from the keyboard the focus is on the bar\'s "ביטול" (Enter undoes); after a click it is on the book\'s heading', async ({ page }) => {
  const KB = 'rFocusKbUXE2E000004';
  const MOUSE = 'rFocusMouseUXE2E005';
  const base = `families/${familyId}/recipes`;
  await adminSet(`${base}/${KB}`, recipe('מרק דלעת לבדיקת מקלדת', { ingredientGroups: group([item(1, 'piece', 'דלעת')]), steps: [step('מבשלים.')] }));
  await adminSet(`${base}/${MOUSE}`, recipe('פשטידת גבינה לבדיקת עכבר', { ingredientGroups: group([item(1, 'piece', 'גבינה')]), steps: [step('אופים.')] }));
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/#/recipe/${KB}`);
  await expect(page.getByRole('heading', { level: 1, name: 'מרק דלעת לבדיקת מקלדת' })).toBeVisible();
  await page.getByRole('button', { name: RECIPE_MENU }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: RECIPE_MENU })).toBeVisible();
  await page.keyboard.press('End'); // the destructive item is last
  await expect(page.getByRole('menuitem', { name: 'מחיקה', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/$/);
  const toast = page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' });
  await expect(toast.getByRole('button', { name: 'ביטול' })).toBeFocused();
  await page.keyboard.press('Enter'); // undo, without a mouse
  await expect(page.getByRole('link', { name: /מרק דלעת לבדיקת מקלדת/ })).toBeVisible();
  await expect.poll(() => trashedOnServer(`${base}/${KB}`)).toBe(false);

  await page.goto(`/#/recipe/${MOUSE}`);
  await recipeAction(page, 'מחיקה');
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('heading', { level: 1, name: FAMILY })).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'המתכון עבר לסל המחזור' })).toBeVisible();
  // Shift+Tab from the heading reaches the bar: undo within the 8 seconds is possible for the keyboard too.
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('status').getByRole('button', { name: 'ביטול' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => trashedOnServer(`${base}/${MOUSE}`)).toBe(false);
});

test('L5: the cook route for a recipe that does not exist keeps the app header, footer and page padding', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/rNoSuchRecipeUXE2E00/cook');
  await expect(page.getByText('המתכון לא נמצא')).toBeVisible();
  await expect(page.getByRole('banner')).toHaveCount(1);
  await expect(page.getByRole('contentinfo')).toHaveCount(1);
  // The message is not flush against the screen edge: the main area has its padding.
  const box = await page.getByText('המתכון לא נמצא').boundingBox();
  expect(box?.x ?? 0).toBeGreaterThanOrEqual(8);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390 - 8);
  await guards(page, 'L5 cook route, missing recipe');
  // A real recipe on the same route is still full screen.
  await page.goto(`/#/recipe/${R.chamin}/cook`);
  await expect(page.getByTestId('cook-step-text')).toBeVisible();
  await expect(page.getByRole('banner')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  // And back to the book: the chrome returns.
  await page.goto('/#/');
  await expect(page.getByRole('banner')).toHaveCount(1);
  await expect(page.getByRole('contentinfo')).toHaveCount(1);
});

// ---------------------------------------------------------------------------------------------
// 0.12.2: the ingredient row's name and note fields keep their room (the action cluster in an
// `auto` grid column took a third of the row, and the name showed 3 letters).
// ---------------------------------------------------------------------------------------------
const ROW_RECIPE = 'rRowRoomUXE2E000001';
const LONG_NAME = 'שזיפים אדומים בשלים מהשוק של יום שישי בבוקר'; // 43 characters
const LONG_NOTE = 'חתוכים לקוביות קטנות, בלי קליפה';

/**
 * A screenshot kept with the test's output for a person to look at (no assertion). Not in WebKit:
 * Playwright's WebKit adds a <style> element to the page for every screenshot, whatever the options,
 * and the app's CSP (style-src 'self') rightly blocks and reports it, which fails the CSP fixture.
 */
async function reviewShot(page: Page, name: string) {
  if (page.context().browser()?.browserType().name() === 'webkit') return;
  await page.screenshot({ path: test.info().outputPath(name) });
}

type Box = { x: number; y: number; width: number; height: number };
async function boxOf(l: Locator): Promise<Box> {
  const b = await l.boundingBox();
  if (!b) throw new Error('no box');
  return b;
}
/** The fields of one ingredient row, as boxes. */
async function rowBoxes(row: Locator) {
  return {
    row: await boxOf(row),
    qty: await boxOf(row.locator('input[id^="qty-"]')),
    unit: await boxOf(row.locator('select[id^="unit-"]')),
    name: await boxOf(row.locator('input[id^="name-"]')),
    note: await boxOf(row.locator('input[id^="note-"]')),
    optional: await boxOf(row.getByRole('button', { name: 'אופציונלי' })),
    trash: await boxOf(row.getByRole('button', { name: /^הסרת רכיב/ })),
  };
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

/** The room rules of a row at one viewport width (`sm` = 640px is where the row becomes a single line of fields). */
async function expectRowRoom(row: Locator, width: number, label: string) {
  const b = await rowBoxes(row);
  const at = `${label} @${width}px ${JSON.stringify(b)}`;
  const inside = (f: Box) => f.x >= b.row.x - 0.5 && f.x + f.width <= b.row.x + b.row.width + 0.5;
  for (const f of [b.qty, b.unit, b.name, b.note, b.optional, b.trash]) expect(inside(f), `inside the row: ${at}`).toBe(true);
  expect(b.note.width, `note >= 110 ${at}`).toBeGreaterThanOrEqual(110);
  expect(overlaps(b.name, b.note) || overlaps(b.name, b.trash) || overlaps(b.note, b.trash) || overlaps(b.name, b.optional) || overlaps(b.note, b.optional), `no overlap ${at}`).toBe(false);
  if (width < 640) {
    // A phone: quantity and unit side by side, the name on a row of its own, the note on the next.
    expect(Math.abs(b.qty.y - b.unit.y), `qty and unit side by side ${at}`).toBeLessThanOrEqual(1);
    expect(b.name.y, `name below the unit ${at}`).toBeGreaterThanOrEqual(b.unit.y + b.unit.height - 1);
    expect(b.note.y, `note below the name ${at}`).toBeGreaterThanOrEqual(b.name.y + b.name.height - 1);
    expect(b.name.width, `name is a full row ${at}`).toBeGreaterThanOrEqual(b.row.width - 14);
    expect(b.note.width, `note is a full row ${at}`).toBeGreaterThanOrEqual(b.row.width - 14);
  } else {
    expect(b.name.width, `name >= 160 ${at}`).toBeGreaterThanOrEqual(160);
    expect(Math.abs(b.name.y - b.qty.y), `one line of fields ${at}`).toBeLessThanOrEqual(1);
    expect(Math.abs(b.note.y - b.qty.y), `one line of fields ${at}`).toBeLessThanOrEqual(1);
    expect(b.name.width, `name is the wide one ${at}`).toBeGreaterThanOrEqual(b.note.width);
  }
}

test('0.12.2: an ingredient row gives the name (long Hebrew) and the note room at 390, 768, 1024 and 1280 px, and at 150% text on a phone', async ({ page }) => {
  await adminSet(`families/${familyId}/recipes/${ROW_RECIPE}`, recipe('פשטידת שזיפים', {
    ingredientGroups: group([item(2, 'cup', LONG_NAME, LONG_NOTE), item(null, null, 'סוכר'), item(1, 'kg', 'קמח')]),
    steps: [step('אופים.')],
  }));
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/recipe/${ROW_RECIPE}/edit`);
  const rows = page.getByTestId('ingredient-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first().locator('input[id^="name-"]')).toHaveValue(LONG_NAME);
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1024, 768],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (let i = 0; i < 3; i++) await expectRowRoom(rows.nth(i), width, `row ${i}`);
  }
  await guards(page, '0.12.2 editor rows');

  // 150% text on a phone: the rem-based paddings grow, so the fields shrink in px, but the layout rule holds.
  const uid = await uidOf(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await adminMerge(`users/${uid}`, { textScale: 150, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  for (let i = 0; i < 3; i++) await expectRowRoom(rows.nth(i), 390, `150% row ${i}`);
  await adminMerge(`users/${uid}`, { textScale: 100, updatedAt: new Date() });
  await expect(page.locator('html')).toHaveCSS('font-size', '16px');
});

test('0.12.2: the pasted rows of a new recipe have the same room', async ({ page }) => {
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/recipe/new');
  await page.getByRole('button', { name: 'הדבקת רשימה' }).click();
  await page.getByLabel('רשימת רכיבים').fill(PASTED);
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  const rows = page.getByTestId('ingredient-row');
  await expect(rows).toHaveCount(6);
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (let i = 0; i < 6; i++) await expectRowRoom(rows.nth(i), width, `pasted row ${i}`);
  }
  await guards(page, '0.12.2 pasted rows');
});

test('0.12.2: the import review keeps the "לבדוק" row (4px start border, badge) and gives its name and note room', async ({ page, context }) => {
  test.setTimeout(90_000);
  await fakeCloudinary(context);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/import');
  await page.getByTestId('images-input').setInputFiles('e2e/fixtures/wide-photo.jpg');
  await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
  const rows = page.getByTestId('ingredient-row');
  const marked = page.locator('[data-testid="ingredient-row"][data-uncertain="true"]');
  await expect(rows).toHaveCount(3);
  await expect(marked).toHaveCount(1);
  await marked.locator('input[id^="name-"]').fill(LONG_NAME);
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (let i = 0; i < 3; i++) await expectRowRoom(rows.nth(i), width, `import row ${i}`);
    // The marker: the row's 4px border at the start side, and the badge inside it.
    expect(await marked.evaluate((el) => getComputedStyle(el).borderInlineStartWidth), `border @${width}`).toBe('4px');
    const badge = await boxOf(marked.getByTestId('uncertain-badge'));
    const row = await boxOf(marked);
    expect(badge.x >= row.x - 0.5 && badge.x + badge.width <= row.x + row.width + 0.5, `badge inside the row @${width}`).toBe(true);
    // Rows without a marker line up with it: same name width within the 12px the marker takes.
    const plain = await boxOf(rows.first().locator('input[id^="name-"]'));
    const flagged = await boxOf(marked.locator('input[id^="name-"]'));
    expect(Math.abs(plain.width - flagged.width), `marked and plain rows differ by the marker only @${width}`).toBeLessThanOrEqual(14);
  }
  await guards(page, '0.12.2 import review');
});

// ---------------------------------------------------------------------------------------------
// Cook mode timers (STATUS.md 2א): the timer row on a phone, one timer at a time, voice commands.
// ---------------------------------------------------------------------------------------------
const TIMER_RECIPE = 'rTimerRowUXE2E00001';
const TIMER_STEPS = ['מערבבים את הבצק ומניחים לתפוח 20 דקות.', 'אופים בתנור שחום ויפה 45 דקות.', 'מגישים חם עם סלט.'];
const LONG_TIMER_LABEL = 'שלב 2: תפיחה שנייה של הבצק במקום חמים וללא רוח, מכוסה במגבת לחה, עד שהנפח שלו מוכפל';

async function seedTimerRecipe() {
  await adminSet(`families/${familyId}/recipes/${TIMER_RECIPE}`, recipe('לחמניות של שישי', { ingredientGroups: group([item(500, 'g', 'קמח')]), steps: TIMER_STEPS.map(step) }));
}

/** Writes a timer into the persisted store (what a reload restores); the page must reload to read it. */
async function seedStoredTimer(page: Page, t: { label: string; state: 'running' | 'paused' | 'done'; remainingMs?: number }) {
  await page.evaluate(
    ({ recipeId, t: timer }) => {
      const now = Date.now();
      const remainingMs = timer.remainingMs ?? 600_000;
      const stored = {
        id: 'tmr_e2e_seed_0001',
        label: timer.label,
        recipeId,
        stepId: null,
        durationMs: 900_000,
        endsAt: timer.state === 'paused' ? null : timer.state === 'done' ? now - 1000 : now + remainingMs,
        remainingMs: timer.state === 'done' ? 0 : remainingMs,
        state: timer.state,
      };
      localStorage.setItem('cookbook.timers', JSON.stringify({ v: 1, timers: [stored] }));
    },
    { recipeId: TIMER_RECIPE, t },
  );
}

const startChips = (page: Page) => page.getByRole('button', { name: /^טיימר \d/ });

test('timers: on a 375px phone, portrait and landscape, the label has its own full-width row above the clock and buttons; a long Hebrew label wraps', async ({ page }) => {
  await seedTimerRecipe();
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/#/recipe/${TIMER_RECIPE}/cook`);
  await expect(page.getByTestId('cook-step-text')).toHaveText(TIMER_STEPS[0] ?? '');
  await seedStoredTimer(page, { label: LONG_TIMER_LABEL, state: 'running' });
  await page.reload();
  const row = page.getByTestId('timer');
  await expect(row).toHaveCount(1);
  for (const [width, height] of [
    [375, 812],
    [812, 375],
  ] as const) {
    await page.setViewportSize({ width, height });
    await row.scrollIntoViewIfNeeded();
    const label = await boxOf(row.getByTestId('timer-label'));
    const clock = await boxOf(row.getByTestId('timer-clock'));
    const actions = await boxOf(row.getByTestId('timer-actions'));
    const r = await boxOf(row);
    const at = `${width}x${height}`;
    expect(label.y + label.height, `the label ends above the clock @${at}`).toBeLessThanOrEqual(clock.y + 0.5);
    expect(label.y + label.height, `the label ends above the buttons @${at}`).toBeLessThanOrEqual(actions.y + 0.5);
    expect(label.width, `the label takes the whole row (less the icon) @${at}`).toBeGreaterThanOrEqual(r.width - 60);
    if (width < 500) expect(label.height, `the long label wraps onto several lines @${at}`).toBeGreaterThan(40);
    // Not clipped: all the text is inside the box.
    const clipped = await row.getByTestId('timer-label').evaluate((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    expect(clipped, `the label is not clipped @${at}`).toBe(false);
    for (const b of [clock, actions]) expect(b.x >= r.x - 0.5 && b.x + b.width <= r.x + r.width + 0.5, `clock and buttons inside the row @${at}`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll @${at}`).toBe(true);
    // Every button of the row keeps a 44px target.
    for (const btn of await row.getByRole('button').all()) expect((await boxOf(btn)).height, `button height @${at}`).toBeGreaterThanOrEqual(44);
    await reviewShot(page, `timer-row-${at}.png`);
  }
  await guards(page, 'timer screen, long label');
});

test('timers: one at a time. While one runs or is paused the start buttons are disabled with a reason; nothing is deleted or replaced; it survives a reload', async ({ page }) => {
  await seedTimerRecipe();
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/#/recipe/${TIMER_RECIPE}/cook`);
  await page.evaluate(() => localStorage.removeItem('cookbook.timers'));
  await page.reload();
  const chip = startChips(page);
  const rows = page.getByTestId('timer');
  const note = page.getByTestId('timer-busy-note');
  await expect(chip).toHaveCount(1);
  await expect(chip).toBeEnabled();
  await expect(note).toHaveCount(0);

  await chip.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('שלב 1: 20 דק׳');
  await expect(chip).toBeDisabled();
  await expect(note).toBeVisible();
  await expect(note).toContainText('טיימר כבר פועל');
  await expect(chip).toHaveAttribute('aria-describedby', 'timer-busy-note');
  await expect(note).toHaveAttribute('id', 'timer-busy-note');
  await reviewShot(page, 'one-timer-375x812.png');

  // The next step has its own timer chip: also disabled, and a forced click starts nothing and removes nothing.
  await page.getByRole('button', { name: 'הבא' }).click();
  await expect(page.getByTestId('cook-step-text')).toHaveText(TIMER_STEPS[1] ?? '');
  await expect(chip).toBeDisabled();
  await chip.click({ force: true });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('שלב 1: 20 דק׳');

  // Paused still counts as active; the running one can be paused and resumed.
  await rows.first().getByRole('button', { name: /^השהיה/ }).click();
  await expect(rows.first().getByRole('button', { name: /^המשך/ })).toBeVisible();
  await expect(chip).toBeDisabled();
  await rows.first().getByRole('button', { name: /^המשך/ }).click();
  await expect(rows.first().getByRole('button', { name: /^השהיה/ })).toBeVisible();

  // It is still there after a reload, and still blocks; the page stays on step 2 (cook progress
  // survives a reload since the Fable review batch, 1bec57e).
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('שלב 1: 20 דק׳');
  await expect(page.getByTestId('cook-step-text')).toHaveText(TIMER_STEPS[1] ?? '');
  await expect(chip).toBeDisabled();

  // Cancelling frees the buttons; the new timer is the only one.
  await rows.first().getByRole('button', { name: /^סגירה/ }).click();
  await expect(rows).toHaveCount(0);
  await expect(chip).toBeEnabled();
  await expect(note).toHaveCount(0);
  await chip.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('שלב 2: 45 דק׳');
  await guards(page, 'timer screen, one timer');
});

test('timers: a finished timer does not block a new one, and stays listed until closed', async ({ page }) => {
  await seedTimerRecipe();
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/#/recipe/${TIMER_RECIPE}/cook`);
  await seedStoredTimer(page, { label: 'שלב 1: 20 דק׳', state: 'done' });
  await page.reload();
  await expect(page.getByTestId('timer')).toHaveCount(1);
  await expect(startChips(page)).toBeEnabled();
  await startChips(page).click();
  await expect(page.getByTestId('timer')).toHaveCount(2);
  await expect(startChips(page)).toBeDisabled();
});

/** A fake SpeechRecognition; returns `say(transcript)`, which delivers one final result to the page. */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor() {
        (window as unknown as { __rec: FakeRec }).__rec = this;
      }
      start() {}
      stop() {}
      emit(t: string) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
      }
    }
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeRec;
  });
  return (t: string) => page.evaluate((x) => (window as unknown as { __rec: { emit(t: string): void } }).__rec.emit(x), t);
}

test('voice: "הפעל טיימר" starts the step timer, "השהה טיימר" pauses, "טיימר" resumes, "עצור טיימר" cancels without leaving cook mode; a step with no timer only answers', async ({ page }) => {
  await seedTimerRecipe();
  const say = await fakeSpeech(page);
  const spoken = await trackReadout(page);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/#/recipe/${TIMER_RECIPE}/cook`);
  await page.evaluate(() => localStorage.removeItem('cookbook.timers'));
  await page.reload();
  await page.getByTestId('voice-control-btn').click();
  await expect(page.getByTestId('voice-control-btn')).toHaveAttribute('aria-pressed', 'true');
  await spoken.next(); // the step is read; the gate ignores the microphone until it is over
  const rows = page.getByTestId('timer');
  const noteText = page.getByTestId('timer-note');

  await say('בבקשה הפעל טיימר');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('שלב 1: 20 דק׳');
  await expect(noteText).toHaveText('הטיימר הופעל.');
  await spoken.next(); // the new timer is announced aloud

  await say('הפעל טיימר'); // one is running: nothing new, nothing replaced
  await expect(noteText).toContainText('טיימר כבר פועל');
  await expect(rows).toHaveCount(1);

  await say('השהה טיימר');
  await expect(rows.first().getByRole('button', { name: /^המשך/ })).toBeVisible();
  await say('טיימר');
  await expect(rows.first().getByRole('button', { name: /^השהיה/ })).toBeVisible();

  await say('עצור טיימר');
  await expect(rows).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/cook$`)); // "עצור טיימר" did not end the cooking
  await expect(page.getByTestId('cook-step-text')).toBeVisible();

  // The last step has no timer: a short answer, no timer, no error banner.
  await page.getByRole('button', { name: 'הבא' }).click();
  await page.getByRole('button', { name: 'הבא' }).click();
  await expect(page.getByTestId('cook-step-text')).toHaveText(TIMER_STEPS[2] ?? '');
  await spoken.next(); // the new step is read
  await say('הפעל טיימר');
  await expect(noteText).toHaveText('אין טיימר בשלב הזה.');
  await expect(rows).toHaveCount(0);

  // A bare "עצור" still finishes.
  await say('עצור');
  await expect(page).toHaveURL(new RegExp(`#/recipe/${TIMER_RECIPE}$`));
});

/** A recording AudioContext: counts oscillators created and stopped (the page reads `window.__audio`). */
async function stubAudioContext(page: Page) {
  await page.addInitScript(() => {
    const audio = { oscillators: [] as { freq: number; gain: number }[], stops: 0 };
    (window as unknown as { __audio: typeof audio }).__audio = audio;
    class FakeCtx {
      state = 'running';
      // An audio clock that runs ten times faster than real time, so the sounds of one command are over before the next test step.
      get currentTime() {
        return (performance.now() / 1000) * 10;
      }
      destination = {};
      resume() {
        return Promise.resolve();
      }
      createOscillator() {
        const rec = { freq: 0, gain: 0 };
        audio.oscillators.push(rec);
        return {
          type: '',
          frequency: {
            set value(v: number) {
              rec.freq = v;
            },
          },
          connect() {},
          start() {},
          stop() {
            audio.stops++;
          },
        };
      }
      createGain() {
        return {
          gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} },
          connect() {},
        };
      }
    }
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
  });
}
const audioState = (page: Page) => page.evaluate(() => (window as unknown as { __audio: { oscillators: unknown[]; stops: number } }).__audio);

test('timer end: the melody plays when a timer finishes, "השתקת הצלצול" silences it, and the banner stays', async ({ page }) => {
  await seedTimerRecipe();
  await stubAudioContext(page);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/#/recipe/${TIMER_RECIPE}/cook`);
  await seedStoredTimer(page, { label: 'שלב 1: 20 דק׳', state: 'done' });
  await page.reload();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('הטיימר הסתיים');
  const dismiss = alert.getByRole('button', { name: 'השתקת הצלצול' });
  await expect(dismiss).toBeVisible();
  expect((await audioState(page)).oscillators.length, 'the melody: every note of every repeat').toBe(MELODY_NOTES.length * MELODY_REPEATS);
  expect((await boxOf(dismiss)).height).toBeGreaterThanOrEqual(44);
  await dismiss.click();
  await expect(dismiss).toHaveCount(0);
  await expect(alert).toContainText('הטיימר הסתיים');
  expect((await audioState(page)).stops, 'every oscillator was stopped early').toBeGreaterThanOrEqual(MELODY_NOTES.length * MELODY_REPEATS * 2);
});

test('voice feedback sounds: a blip when heard, a rising pair when done, a low falling pair when blocked; silent while the voice control is off', async ({ page }) => {
  await seedTimerRecipe();
  await stubAudioContext(page);
  const say = await fakeSpeech(page);
  const spoken = await trackReadout(page);
  await signIn(page, OWNER);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/#/recipe/${TIMER_RECIPE}/cook`);
  await page.evaluate(() => localStorage.removeItem('cookbook.timers'));
  await page.reload();
  const freqs = async () => (await audioState(page)).oscillators.map((o) => (o as { freq: number }).freq);
  const tones = (k: 'heard' | 'done' | 'blocked') => FEEDBACK_TONES[k].map((t) => t.freq);
  const [heard, done, blocked] = [tones('heard'), tones('done'), tones('blocked')];

  // Voice off: buttons make no feedback sound.
  await startChips(page).click();
  await expect(page.getByTestId('timer')).toHaveCount(1);
  await page.getByRole('button', { name: 'הבא' }).click();
  await expect(page.getByTestId('cook-step-text')).toHaveText(TIMER_STEPS[1] ?? '');
  expect(await freqs()).toEqual([]);
  await spoken.next(); // the timer and the new step were read aloud (the readout is on with the voice control off)

  // Voice on (the click only primes the audio; no sound).
  await page.getByTestId('voice-control-btn').click();
  await expect(page.getByTestId('voice-control-btn')).toHaveAttribute('aria-pressed', 'true');
  expect(await freqs()).toEqual([]);

  await say('הפעל טיימר'); // one is running: heard, then the low "blocked"
  await expect.poll(freqs).toEqual([...heard, ...blocked]);
  await page.waitForTimeout(400); // real kitchens leave seconds between commands; the queue of sounds drains meanwhile
  await say('הקודם'); // step 2 -> 1: heard, done
  await expect(page.getByTestId('cook-step-text')).toHaveText(TIMER_STEPS[0] ?? '');
  await expect.poll(freqs).toEqual([...heard, ...blocked, ...heard, ...done]);
  await spoken.next(); // step 1 is read aloud; the next command must come after it
  await page.waitForTimeout(400);
  await say('הקודם'); // already at the first step: heard, blocked
  await expect.poll(freqs).toEqual([...heard, ...blocked, ...heard, ...done, ...heard, ...blocked]);
  const before = (await freqs()).length;
  await say('שלום לכולם'); // not a command: no sound
  await page.waitForTimeout(300);
  expect((await freqs()).length).toBe(before);

  // Voice off again: silent.
  await page.getByTestId('voice-control-btn').click();
  await expect(page.getByTestId('voice-control-btn')).toHaveAttribute('aria-pressed', 'false');
  await say('הבא');
  await page.getByRole('button', { name: 'הבא' }).click();
  await page.waitForTimeout(300);
  expect((await freqs()).length).toBe(before);
});
