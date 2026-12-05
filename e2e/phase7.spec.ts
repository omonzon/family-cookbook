import AxeBuilder from '@axe-core/playwright';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { formatViolations } from '../src/layout-guards/format';
import { destroyedIds, fakeCloudinary, type CapturedUpload } from './support/cloudinary';
import { expect, test } from './support/csp';
import { PROJECT, adminFamilyIdOf, adminGet, adminListOptions, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';
import { addWeeks, weekIdOf } from '../src/planner/week';

// Phase 7 end to end: versions, "הכנתי את זה" / comments / favourites (two browsers), the weekly
// planner (mouse and RTL keyboard drag, live), the printable book (print emulation + guard rule 7),
// backup export/import, the usage page, the public privacy/accessibility pages and account deletion.
// Gemini isn't used here; photos go through the local Worker and the fake Cloudinary.
test.describe.configure({ mode: 'serial' });

const OWNER = 'ima.sefer7@example.com';
const VIEWER = 'saba.sefer7@example.com';
const EDITOR = 'dod.sefer7@example.com';
const SOLO = 'levad.sefer7@example.com';
const FAMILY = 'משפחת המטבח של סבתא';
const WIDE_PHOTO = 'e2e/fixtures/wide-photo.jpg';
const AUTH = e2eOrigin(E2E_PORTS.auth);
const A4 = { width: 703, height: 1031 };
const R = { chamin: 'rChaminP7E2E00000001', salad: 'rSaladP7E2E000000001', cake: 'rCakeP7E2E0000000001' };
let familyId = '';
let versionId = '';
let backupFile = '';
let units: Record<string, string> = {};
let courses: Record<string, string> = {};

async function check(page: Page, label: string) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  await page.evaluate(() => window.scrollTo(0, 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}

/** Widths × (light 100%, dark 150%): signed-in display prefs live in users/{uid}. */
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

let n = 0;
const item = (qty: number | null, unit: string | null, name: string) => ({ id: `i${++n}p7${'x'.repeat(8)}`, qty, unitId: unit ? (units[unit] ?? null) : null, name, note: '' });
const group = (items: unknown[]) => [{ id: `g${++n}p7000000`, title: '', items }];
const step = (text: string) => ({ id: `s${++n}p7000000`, text, timerSec: null, imageId: null });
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
    createdBy: 'uSeedPhase7000000',
    createdAt: now,
    updatedBy: 'uSeedPhase7000000',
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

/** dnd-kit's mouse sensor needs real moves past its 4 px activation distance. */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('drag: element not visible');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.waitForTimeout(100);
  await page.mouse.up();
  await page.waitForTimeout(100); // dnd-kit swallows clicks for a moment after a drop
}

async function authUserExists(email: string): Promise<boolean> {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnUserInfo: true }),
  });
  const body = (await res.json()) as { userInfo?: { email?: string }[] };
  return (body.userInfo ?? []).some((u) => u.email === email);
}

async function adminDelete(path: string): Promise<void> {
  const res = await fetch(`${e2eOrigin(E2E_PORTS.firestore)}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  if (!res.ok) throw new Error(`adminDelete ${path}: ${res.status}`);
}

async function adminList(path: string): Promise<{ id: string; fields: Record<string, unknown> }[]> {
  const res = await fetch(`${e2eOrigin(E2E_PORTS.firestore)}/v1/projects/${PROJECT}/databases/(default)/documents/${path}?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
  const body = (await res.json()) as { documents?: { name: string; fields: Record<string, unknown> }[] };
  return (body.documents ?? []).map((d) => ({ id: d.name.split('/').pop() ?? '', fields: d.fields }));
}

test('setup: a family with recipes', async ({ page }) => {
  await seedCreators([OWNER, SOLO]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill(FAMILY);
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: FAMILY })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  units = Object.fromEntries((await adminListOptions(familyId, 'unit')).filter((u) => u.systemKey).map((u) => [u.systemKey as string, u.id]));
  // Course items have generated ids and no system keys: found by their seeded label (test data only).
  courses = Object.fromEntries((await adminListOptions(familyId, 'course')).map((u) => [u.label, u.id]));
  const occ = (await adminListOptions(familyId, 'occasion')).find((o) => o.systemKey === 'shabbat-lunch')?.id;
  const courseIds = (k: string) => (courses[k] ? [courses[k]] : []);
  const base = `families/${familyId}/recipes`;
  await adminSet(`${base}/${R.chamin}`, recipe('חמין של שבת', {
    fromPerson: 'סבתא רבקה',
    servings: 8,
    courseIds: courseIds('עיקריות'),
    occasionIds: occ ? [occ] : [],
    ingredientGroups: group([item(1, 'kg', 'בשר בקר'), item(6, 'piece', 'תפוחי אדמה'), item(1, 'cup', 'חומוס'), item(2, 'tbsp', 'שמן זית')]),
    steps: [step('מסדרים בסיר את כל המצרכים.'), step('מבשלים כל הלילה על הפלטה.')],
  }));
  await adminSet(`${base}/${R.salad}`, recipe('סלט חצילים של אמא', { courseIds: courseIds('סלטים'), ingredientGroups: group([item(2, 'piece', 'חצילים'), item(3, 'tbsp', 'טחינה')]), steps: [step('קולים את החצילים.')] }));
  await adminSet(`${base}/${R.cake}`, recipe('עוגת שוקולד', { courseIds: courseIds('קינוחים'), ingredientGroups: group([item(2, 'cup', 'קמח'), item(1, 'cup', 'סוכר')]), steps: [step('מערבבים ואופים 35 דקות.')] }));
  await page.reload();
  await expect(page.getByRole('link', { name: /חמין של שבת/ })).toBeVisible();
});

test('versions: create a version without photos, edit it, compare side by side, rename', async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.chamin}`);
  const panel = page.getByTestId('versions-panel');
  await expect(panel.getByRole('heading', { name: 'גרסאות' })).toBeVisible();
  await panel.getByRole('button', { name: 'יצירת גרסה' }).click();
  await panel.getByLabel('שם המתכון בגרסה').fill('חמין צמחוני');
  await panel.getByLabel('שם הגרסה החדשה').fill('הגרסה של אמא');
  await panel.getByRole('button', { name: 'יצירת הגרסה' }).click();
  await expect(page).toHaveURL(/#\/recipe\/[A-Za-z0-9]+\/edit$/);
  versionId = page.url().split('/').at(-2) ?? '';
  // In the editor: swap the meat for beans.
  const row = page.getByTestId('ingredient-row').first();
  await row.getByRole('textbox', { name: 'רכיב', exact: true }).fill('שעועית לבנה');
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'חמין צמחוני' })).toBeVisible();

  const stored = await adminGet(`families/${familyId}/recipes/${versionId}`);
  expect(stored?.parentRecipeId?.stringValue).toBe(R.chamin);
  expect(stored?.versionLabel?.stringValue).toBe('הגרסה של אמא');
  await expect(page.getByTestId('version-of').getByRole('link', { name: 'חמין של שבת' })).toBeVisible();
  const list = page.getByTestId('versions');
  await expect(list.getByRole('link', { name: 'חמין של שבת' })).toBeVisible();
  await expect(list).toContainText('הגרסה של אמא');
  const changed = page.getByTestId('version-diff').first().locator('tr[data-diff="changed"]');
  await expect(changed).toHaveCount(1);
  await expect(changed).toContainText('שעועית לבנה');
  await expect(changed).toContainText('בשר בקר');

  await page.getByLabel('שם הגרסה', { exact: true }).fill('הגרסה של אמא, בלי בשר');
  await page.getByRole('button', { name: 'שמירת השם' }).click();
  await expect(page.getByText('השם נשמר')).toBeVisible();
  await expect.poll(async () => (await adminGet(`families/${familyId}/recipes/${versionId}`))?.versionLabel?.stringValue).toBe('הגרסה של אמא, בלי בשר');
  // The original lists its version too.
  await page.goto(`/#/recipe/${R.chamin}`);
  await expect(page.getByTestId('versions').getByRole('link', { name: 'חמין צמחוני' })).toBeVisible();
  await page.goto(`/#/recipe/${versionId}`);
  await matrix(page, 'version page with diff');
});

let uploads: CapturedUpload[] = [];
test('"הכנתי את זה", comments and favourites: a viewer adds, the owner sees it live and moderates', async ({ page, browser, csp }) => {
  test.setTimeout(180_000);
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.chamin}`);
  const v = await memberPage(browser, csp, VIEWER, 'viewer', 'סבא משה');
  uploads = await fakeCloudinary(v.ctx);
  await v.page.goto(`/#/recipe/${R.chamin}`);
  const vMade = v.page.getByTestId('madeit');
  await expect(vMade.getByTestId('madeit-count')).toHaveText('עוד אף אחד לא סימן שהכין את המתכון.');
  await vMade.getByRole('button', { name: 'הכנתי את זה' }).click();
  await vMade.getByLabel('הערה (לא חובה)').fill('יצא מעולה, עם יותר כמון');
  await v.page.getByTestId('madeit-photo-gallery').setInputFiles(WIDE_PHOTO);
  await expect(vMade.getByRole('button', { name: 'הסרה: תמונה של מה שהכנת' })).toBeVisible({ timeout: 20_000 });
  expect(uploads.at(-1)?.fields.folder).toBe(`families/${familyId}/madeit/${v.uid}`);
  await vMade.getByRole('button', { name: 'שמירה' }).click();
  await expect(vMade.getByTestId('madeit-count')).toHaveText('הוכן פעם אחת במשפחה');

  // Live in the owner's browser.
  const oMade = page.getByTestId('madeit');
  await expect(oMade.getByTestId('madeit-count')).toHaveText('הוכן פעם אחת במשפחה');
  await expect(oMade.getByTestId('madeit-entry')).toContainText('יצא מעולה, עם יותר כמון');
  await expect(oMade.getByTestId('madeit-entry')).toContainText('סבא משה');

  // Comments both ways; only the author edits; the viewer can't delete the owner's.
  await v.page.getByLabel('תגובה חדשה').fill('בפעם הבאה עם פחות מלח');
  await v.page.getByRole('button', { name: 'שליחת התגובה' }).click();
  await expect(page.getByTestId('comment').filter({ hasText: 'בפעם הבאה עם פחות מלח' })).toBeVisible();
  await page.getByLabel('תגובה חדשה').fill('רשמתי, תודה!');
  await page.getByRole('button', { name: 'שליחת התגובה' }).click();
  const ownersOnViewer = v.page.getByTestId('comment').filter({ hasText: 'רשמתי, תודה!' });
  await expect(ownersOnViewer).toBeVisible();
  await expect(ownersOnViewer.getByRole('button')).toHaveCount(0);
  await v.page.getByRole('button', { name: 'עריכה: התגובה של סבא משה' }).click();
  await v.page.getByLabel('עריכת התגובה').fill('בפעם הבאה עם פחות מלח ויותר לימון');
  await v.page.getByRole('button', { name: 'שמירה' }).click();
  await expect(page.getByTestId('comment').filter({ hasText: 'ויותר לימון' })).toContainText('(נערכה)');
  await expect(page.getByTestId('comments-count')).toHaveText('2 תגובות');

  // Favourites are private to the viewer.
  await v.page.getByRole('button', { name: 'מועדף: חמין של שבת' }).click();
  await expect(v.page.getByRole('button', { name: 'מועדף: חמין של שבת' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => JSON.stringify(await adminGet(`families/${familyId}/favorites/${v.uid}`))).toContain(R.chamin);
  await expect(page.getByRole('button', { name: 'מועדף: חמין של שבת' })).toHaveAttribute('aria-pressed', 'false');

  await check(v.page, 'recipe page with entries (viewer)');
  await v.page.setViewportSize({ width: 360, height: 800 });
  await check(v.page, 'recipe page with entries (viewer, 360px)');

  // The owner moderates: the viewer's entry goes for both, with its photo.
  const photoId = uploads.at(-1)?.publicId ?? '';
  await oMade.getByRole('button', { name: /^מחיקה: הכנתי את זה/ }).click();
  await expect(oMade.getByTestId('madeit-count')).toHaveText('עוד אף אחד לא סימן שהכין את המתכון.');
  await expect(vMade.getByTestId('madeit-count')).toHaveText('עוד אף אחד לא סימן שהכין את המתכון.');
  await expect.poll(destroyedIds).toContain(photoId);

  // A forged name is never shown: names come from the member list by uid; a former member's
  // stored name is marked "(לשעבר)". (Written with admin rights: the rules refuse both.)
  const salad = `families/${familyId}/recipes/${R.salad}`;
  await adminSet(`${salad}/comments/cForgedP7E2E0000001`, { uid: v.uid, displayName: 'מנהלת הספר', text: 'טעים מאוד, עם הרבה טחינה', createdAt: new Date(), editedAt: null, schemaVersion: 1 });
  await adminSet(`${salad}/madeIt/mFormerP7E2E0000001`, { uid: 'uFormerP7E2E00000001', displayName: 'דודה רחל', date: '2026-10-01', note: '', imageId: null, createdAt: new Date(), schemaVersion: 1 });
  await page.goto(`/#/recipe/${R.salad}`);
  const forged = page.getByTestId('comment').filter({ hasText: 'עם הרבה טחינה' });
  await expect(forged).toContainText('סבא משה');
  await expect(forged).not.toContainText('מנהלת הספר');
  await expect(page.getByTestId('madeit-entry')).toContainText('דודה רחל (לשעבר)');
  await adminDelete(`${salad}/comments/cForgedP7E2E0000001`);
  await adminDelete(`${salad}/madeIt/mFormerP7E2E0000001`);
  await v.ctx.close();
});

test('star ratings ("כמה טעים?"): a viewer rates, the owner sees the average live, it survives a reload and works offline', async ({ page, browser, csp }) => {
  test.setTimeout(150_000);
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.cake}`);
  const oStars = page.getByTestId('recipe-stars');
  await expect(oStars.getByTestId('stars-summary')).toHaveText('עוד אין דירוגים. אפשר להיות הראשונים.');

  const v = await memberPage(browser, csp, VIEWER, 'viewer', 'סבא משה');
  await v.page.goto(`/#/recipe/${R.cake}`);
  const vStars = v.page.getByTestId('recipe-stars');
  const mine = vStars.getByRole('radiogroup', { name: 'הדירוג שלי' });
  await mine.getByRole('radio', { name: 'דירוג 4 מתוך 5' }).click();
  await expect(mine.getByRole('radio', { name: 'דירוג 4 מתוך 5' })).toHaveAttribute('aria-checked', 'true');
  await expect(vStars.getByTestId('stars-summary')).toContainText('★ 4 (דירוג אחד)');
  const storedStars = async () => (await adminGet(`families/${familyId}/recipes/${R.cake}/ratings/${v.uid}`))?.stars?.integerValue ?? null;
  await expect.poll(storedStars).toBe('4');

  // The owner sees it live, adds 5: the average is 4.5 of 2, and no names are shown.
  await expect(oStars.getByTestId('stars-summary')).toContainText('★ 4 (דירוג אחד)');
  await oStars.getByRole('radio', { name: 'דירוג 5 מתוך 5' }).click();
  await expect(oStars.getByTestId('stars-summary')).toContainText('★ 4.5 (2 דירוגים)');
  await expect(vStars.getByTestId('stars-summary')).toContainText('★ 4.5 (2 דירוגים)');
  await expect(oStars).not.toContainText('סבא משה');
  await check(page, 'recipe page with star ratings');

  // After a reload: my own rating is still mine, the average stays.
  await v.page.reload();
  await expect(mine.getByRole('radio', { name: 'דירוג 4 מתוך 5' })).toHaveAttribute('aria-checked', 'true');
  await expect(vStars.getByTestId('stars-summary')).toContainText('★ 4.5 (2 דירוגים)');

  // Tapping my star again removes my rating.
  await mine.getByRole('radio', { name: 'דירוג 4 מתוך 5' }).click();
  await expect(mine.getByRole('radio', { name: 'דירוג 4 מתוך 5' })).toHaveAttribute('aria-checked', 'false');
  await expect(oStars.getByTestId('stars-summary')).toContainText('★ 5 (דירוג אחד)');

  // Offline: the rating shows at once and reaches the server when the connection returns.
  await v.ctx.setOffline(true);
  await mine.getByRole('radio', { name: 'דירוג 2 מתוך 5' }).click();
  await expect(mine.getByRole('radio', { name: 'דירוג 2 מתוך 5' })).toHaveAttribute('aria-checked', 'true');
  await expect(vStars.getByTestId('stars-summary')).toContainText('★ 3.5 (2 דירוגים)');
  await v.ctx.setOffline(false);
  await expect.poll(storedStars, { timeout: 30_000 }).toBe('2');
  await expect(oStars.getByTestId('stars-summary')).toContainText('★ 3.5 (2 דירוגים)');
  // The viewer's rating stays: "delete my account" (below) must remove it.
  await v.ctx.close();
});

test('planner: mouse and RTL keyboard drag, a slot picker, live for a viewer, then the shopping list', async ({ page, browser, csp }) => {
  test.setTimeout(180_000);
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'תכנון שבועי' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'תכנון שבועי' })).toBeVisible();
  const v = await memberPage(browser, csp, VIEWER, 'viewer', 'סבא משה');
  await v.page.goto('/#/planner');
  await expect(v.page.getByTestId('planner-picker')).toHaveCount(0);
  await expect(v.page.getByRole('heading', { level: 1, name: 'תכנון שבועי' })).toBeVisible();
  await expect(v.page.getByTestId('auto-plan')).toHaveCount(0); // planning automatically is for editors and owners

  const slot = (p: Page, key: string) => p.locator(`li[data-slot="${key}"]`);
  // 1113b: a slot is one meal of one day, named "<day>-<meal systemKey>" here ("fri-dinner").
  // Mouse: חמין to Friday night dinner (Shabbat dinner).
  // A mouse drag needs the picker and the target on screen together: the week is taller now.
  await page.setViewportSize({ width: 1280, height: 2400 });
  const friDinner = slot(page, 'fri-dinner');
  await drag(page, page.getByRole('button', { name: 'גרירה לשבוע: חמין של שבת' }), friDinner);
  await expect(friDinner.getByTestId('planned')).toContainText('חמין של שבת');
  await expect(slot(v.page, 'fri-dinner').getByTestId('planned')).toContainText('חמין של שבת');
  await expect(friDinner).toHaveAttribute('aria-label', 'שישי, ארוחת ליל שבת');

  // Keyboard in RTL: Space lifts; ← enters the week (the nearest meal on the left of the screen),
  // ↑ goes up to the first meal of the first row, where Sunday is on the right; ← then moves to
  // Monday's first meal, on its left. Space drops. (dnd-kit needs a frame between keys.)
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'גרירה לשבוע: עוגת שוקולד' }).focus();
  for (const key of ['Space', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowLeft', 'Space']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  }
  await expect(slot(page, 'mon-breakfast').getByTestId('planned')).toContainText('עוגת שוקולד');
  await expect(slot(v.page, 'mon-breakfast').getByTestId('planned')).toContainText('עוגת שוקולד');

  // Move between days by mouse (Monday → Tuesday breakfast), and the meal picker (no dragging).
  await drag(page, slot(page, 'mon-breakfast').getByRole('button', { name: /^הזזה: עוגת שוקולד/ }), slot(page, 'tue-breakfast'));
  await expect(slot(page, 'tue-breakfast').getByTestId('planned')).toContainText('עוגת שוקולד');
  await expect(slot(page, 'mon-breakfast').getByTestId('planned')).toHaveCount(0);
  // Two picks back to back, with no wait for the first to show (UX C4): the page builds the second
  // on what it just wrote, so neither is lost, however slow the runner re-renders.
  await page.getByLabel('הוספה לשבת, סעודת צהרי שבת').selectOption({ label: 'סלט חצילים של אמא' });
  await page.getByLabel('הוספה לשבת, סעודת צהרי שבת').selectOption({ label: 'עוגת שוקולד' });
  await expect(slot(page, 'sat-lunch').getByTestId('planned')).toHaveCount(2);
  await expect(slot(v.page, 'sat-lunch').getByTestId('planned')).toHaveCount(2);
  await page.getByRole('button', { name: 'הסרה: עוגת שוקולד משבת, סעודת צהרי שבת' }).click();
  await expect(slot(v.page, 'sat-lunch').getByTestId('planned')).toHaveCount(1);

  const weekId = (await page.evaluate(() => window.location.hash)).split('/').at(-1);
  const plans = await adminList(`families/${familyId}/plans`);
  expect(plans).toHaveLength(1);
  expect(JSON.stringify(plans[0]?.fields)).toContain(R.chamin);
  expect(weekId === 'planner' || /^20\d\d-W\d\d$/.test(weekId ?? '')).toBe(true);

  await check(v.page, 'planner (viewer)');
  await v.ctx.close();
  await matrix(page, 'planner (owner)');

  // The week's recipes into a new shopping list, merged by aisle.
  await page.getByRole('button', { name: 'הוספת השבוע לרשימת הקניות' }).click();
  await expect(page.getByText(/נוספו \d+ פריטים/)).toBeVisible();
  await page.getByRole('link', { name: 'לרשימה' }).click();
  await expect(page.getByTestId('shopping-item').filter({ hasText: 'בשר בקר' })).toBeVisible();
  await expect(page.getByTestId('shopping-item').filter({ hasText: 'חצילים' })).toBeVisible();

  // Next week is empty; back to this week.
  await page.goto('/#/planner');
  await page.getByRole('link', { name: 'השבוע הבא' }).click();
  await expect(slot(page, 'fri-dinner').getByTestId('planned')).toHaveCount(0);
  await page.getByRole('link', { name: 'לשבוע הנוכחי' }).click();
  await expect(slot(page, 'fri-dinner').getByTestId('planned')).toContainText('חמין של שבת');
});

// 1113b item 2: every meal of the day, the family's own meals, and an old (v1) week migrated.
test('planner (1113b): an extra meal, a hidden meal, a v1 week migrated without loss, at 360px', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, OWNER);
  const slot = (key: string) => page.locator(`li[data-slot="${key}"]`);
  // The family adds "ארוחת עשר" after breakfast and hides lunch from the planner.
  await page.goto('/#/categories');
  await page.getByLabel('רשימה').selectOption({ label: 'ארוחות בתכנון השבועי' });
  await expect(page.getByTestId('option-label')).toHaveText(['ארוחת בוקר', 'ארוחת צהריים', 'ארוחת ערב']);
  await page.getByLabel('ערך חדש').fill('ארוחת עשר');
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  await expect(page.getByTestId('option-label')).toHaveText(['ארוחת בוקר', 'ארוחת צהריים', 'ארוחת ערב', 'ארוחת עשר']);
  await page.getByRole('button', { name: 'הזזה למעלה: ארוחת עשר' }).click();
  await page.getByRole('button', { name: 'הזזה למעלה: ארוחת עשר' }).click();
  await expect(page.getByTestId('option-label')).toHaveText(['ארוחת בוקר', 'ארוחת עשר', 'ארוחת צהריים', 'ארוחת ערב']);
  const hideLunch = page.getByRole('button', { name: 'הסתרה מהתכנון: ארוחת צהריים' });
  await hideLunch.click();
  await expect(hideLunch).toHaveAttribute('aria-pressed', 'true');
  await check(page, 'categories: meals');

  // An old (v1) week, as Phase 7 stored it: weekday dinners, Friday dinner, Shabbat lunch.
  const week = addWeeks(weekIdOf(new Date()), 2);
  await adminSet(`families/${familyId}/plans/${week}`, { slots: { sun: [R.cake], friDinner: [R.chamin], satLunch: [R.salad] }, updatedBy: 'uOldP7E2E00000000001', updatedAt: new Date(), schemaVersion: 1 });

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/#/planner/${week}`);
  // At 360px the days are an accordion: Sunday is open, the rest closed.
  await expect(page.locator('li[data-day="sun"] details')).toHaveAttribute('open', '');
  await expect(page.locator('li[data-day="mon"] details')).not.toHaveAttribute('open', '');
  const sunday = page.locator('li[data-day="sun"] [data-slot]');
  await expect(sunday).toHaveCount(3);
  await expect(sunday.nth(1)).toHaveAttribute('aria-label', 'ראשון, ארוחת עשר');
  await expect(slot('sun-dinner').getByTestId('planned')).toContainText('עוגת שוקולד');
  // Shabbat: the hidden lunch still shows, because this week already has a recipe in it.
  await page.locator('li[data-day="sat"] summary').click();
  await expect(slot('sat-lunch')).toHaveAttribute('aria-label', 'שבת, סעודת צהרי שבת');
  await expect(slot('sat-lunch')).toContainText('(מוסתרת)');
  await expect(slot('sat-lunch').getByTestId('planned')).toContainText('סלט חצילים של אמא');
  await page.locator('li[data-day="fri"] summary').click();
  await expect(slot('fri-dinner').getByTestId('planned')).toContainText('חמין של שבת');

  // The first edit writes the week whole in the new form: nothing from the old one is lost.
  // (UX C4: below 64rem a meal adds through its dialog instead of a select.)
  await page.getByRole('button', { name: 'הוספת מתכון לראשון, ארוחת עשר' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /סלט חצילים של אמא/ }).click();
  await expect(sunday.nth(1).getByTestId('planned')).toContainText('סלט חצילים של אמא');
  await expect.poll(async () => (await adminGet(`families/${familyId}/plans/${week}`))?.schemaVersion?.integerValue).toBe('2');
  const stored = JSON.stringify(await adminGet(`families/${familyId}/plans/${week}`));
  for (const id of [R.cake, R.chamin, R.salad]) expect(stored).toContain(id);
  expect(stored).not.toContain('friDinner');
  await check(page, 'planner 1113b @360px');

  // The whole week (every meal) goes to the shopping list.
  await page.getByRole('button', { name: 'הוספת השבוע לרשימת הקניות' }).click();
  await expect(page.getByText(/נוספו \d+ פריטים/)).toBeVisible();
  await page.goto(`/#/planner/${week}`);
  await matrix(page, 'planner 1113b');

  // Lunch back on for the tests that follow.
  await page.goto('/#/categories');
  await page.getByLabel('רשימה').selectOption({ label: 'ארוחות בתכנון השבועי' });
  await page.getByRole('button', { name: 'הסתרה מהתכנון: ארוחת צהריים' }).click();
  await expect(page.getByRole('button', { name: 'הסתרה מהתכנון: ארוחת צהריים' })).toHaveAttribute('aria-pressed', 'false');
});

// FEATURE_PLAN_RECIME row 5: "תכנון אוטומטי", local (no AI). Only empty meals, one recipe per version
// group, a preview with "החלף", nothing stored before "שמור לתכנון", then the shopping list.
test('planner: an automatic week fills only empty meals, previews, swaps, saves, then shops', async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, OWNER);
  const dinner = (await adminListOptions(familyId, 'meal')).find((m) => m.systemKey === 'dinner')?.id ?? '';
  const week = addWeeks(weekIdOf(new Date()), 5);
  const path = `families/${familyId}/plans/${week}`;
  await adminSet(path, { slots: { [`sun_${dinner}`]: R.cake }, updatedBy: 'uOldP7E2E00000000001', updatedAt: new Date(), schemaVersion: 2 });
  await page.goto(`/#/planner/${week}`);
  await page.getByTestId('auto-plan').click();
  const dialog = page.getByRole('dialog', { name: 'תכנון אוטומטי' });
  await expect(dialog).toBeVisible();

  // The whole default week: Sunday dinner is taken; חמין and its version are one group; the cake is in the week.
  await dialog.getByRole('button', { name: 'הצג הצעה' }).click();
  await expect(dialog.getByText('רק 2 מתכונים מתאימים')).toBeVisible();
  await expect(dialog.locator(`[data-cell="sun_${dinner}"]`)).toHaveCount(0);
  await expect(dialog.getByTestId('auto-title')).toHaveCount(2);
  await expect(dialog.getByTestId('auto-title').filter({ hasText: 'חמין צמחוני' })).toHaveCount(0);
  await expect(dialog.getByTestId('auto-title').filter({ hasText: 'עוגת שוקולד' })).toHaveCount(0);
  await check(page, 'auto plan preview');

  // Monday only: one proposal, and "החלף" gives the other recipe.
  await dialog.getByRole('button', { name: 'חזרה לבחירה' }).click();
  for (const day of ['ראשון', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']) await dialog.getByLabel(day, { exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'הצג הצעה' }).click();
  const title = dialog.getByTestId('auto-title');
  await expect(title).toHaveCount(1);
  const first = (await title.textContent()) ?? '';
  expect(['חמין של שבת', 'סלט חצילים של אמא']).toContain(first);
  await dialog.getByRole('button', { name: 'החלף: שני, ארוחת ערב' }).click();
  await expect(title).not.toHaveText(first);
  const chosen = (await title.textContent()) ?? '';
  // Nothing is written before "שמור לתכנון".
  expect(JSON.stringify(await adminGet(path))).not.toContain(`mon_${dinner}`);
  await dialog.getByRole('button', { name: 'שמור לתכנון' }).click();
  await expect(dialog.getByText('נוספה ארוחה אחת לתכנון השבוע.')).toBeVisible();
  await expect.poll(async () => JSON.stringify(await adminGet(path))).toContain(`mon_${dinner}`);
  const stored = JSON.stringify(await adminGet(path));
  expect(stored).toContain(R.cake);
  await dialog.getByRole('button', { name: 'הוסף לרשימת קניות' }).click();
  await expect(dialog.getByText(/נוספו \d+ פריטים/)).toBeVisible();
  await dialog.getByRole('button', { name: 'סגירה' }).first().click();
  await expect(page.locator('li[data-slot="mon-dinner"]').getByTestId('planned')).toContainText(chosen);
  await expect(page.locator('li[data-slot="sun-dinner"]').getByTestId('planned')).toHaveText(['עוגת שוקולד']);

  // The choices are remembered on this device.
  await page.getByTestId('auto-plan').click();
  await expect(dialog.getByLabel('שני', { exact: true })).toBeChecked();
  await expect(dialog.getByLabel('ראשון', { exact: true })).not.toBeChecked();
  // The backup test counts this family's plan weeks: this one goes.
  await adminDelete(path);
});

// FEATURE_PLAN_BATCH2 item 3: every proposed dish fits the diet (the ingredients decide, not only
// the tag), lunch and dinner show protein against a target, and "בדיקה עם AI" replaces what the AI rejects.
test('planner: an automatic vegan week leaves out a "vegan" chicken dish, shows protein, and the AI check removes pesto', async ({ page }) => {
  test.setTimeout(150_000);
  const vegan = (await adminListOptions(familyId, 'diet')).find((d) => d.systemKey === 'vegan');
  expect(vegan).toBeTruthy();
  const D = { chicken: 'rCurryP7E2E000000001', pesto: 'rPestoP7E2E000000001', lentils: 'rMjdraP7E2E000000001' };
  const base = `families/${familyId}/recipes`;
  const diet = { dietIds: [vegan?.id ?? ''] };
  await adminSet(`${base}/${D.chicken}`, recipe('קארי "טבעוני"', { ...diet, ingredientGroups: group([item(500, null, 'חזה עוף'), item(1, null, 'חלב קוקוס')]) }));
  await adminSet(`${base}/${D.pesto}`, recipe('פסטה ברוטב פסטו', { ...diet, servings: 4, nutrition: { calories: 2400, proteinG: 100, carbsG: 300, fatG: 80 }, ingredientGroups: group([item(500, null, 'פסטה'), item(1, null, 'רוטב פסטו מוכן')]) }));
  await adminSet(`${base}/${D.lentils}`, recipe('מג׳דרה', { ...diet, kashrut: 'parve', ingredientGroups: group([item(2, 'cup', 'עדשים ירוקות'), item(1, 'cup', 'אורז')]) }));
  const week = addWeeks(weekIdOf(new Date()), 6);
  await signIn(page, OWNER);
  await page.goto(`/#/planner/${week}`);
  await expect(page.getByTestId('auto-plan')).toBeVisible();
  await page.getByTestId('auto-plan').click();
  const dialog = page.getByRole('dialog', { name: 'תכנון אוטומטי' });
  for (const day of ['ראשון', 'רביעי', 'חמישי', 'שישי', 'שבת']) await dialog.getByLabel(day, { exact: true }).uncheck();
  await expect(dialog.getByLabel('יעד חלבון למנה בצהריים ובערב (גר׳)')).toHaveValue('20');
  await dialog.locator('summary', { hasText: 'תזונה' }).click();
  await dialog.getByLabel('טבעוני', { exact: true }).check();
  await dialog.getByRole('button', { name: 'הצג הצעה' }).click();

  const titles = dialog.getByTestId('auto-title');
  await expect(titles).toHaveCount(2);
  await expect(titles.filter({ hasText: 'קארי' })).toHaveCount(0);
  // The protein target ranks pesto (25 g a serving) into the first dinner; מג׳דרה has no nutrition.
  await expect(titles.first()).toHaveText('פסטה ברוטב פסטו');
  await expect(dialog.locator('[data-cell]').filter({ hasText: 'פסטה ברוטב פסטו' })).toContainText('חלבון: 25 גר׳');
  await expect(dialog.locator('[data-cell]').filter({ hasText: 'מג׳דרה' })).toContainText('חלבון: לא ידוע');
  const out = dialog.getByTestId('auto-excluded');
  await expect(out).toContainText('קארי "טבעוני"');
  await out.locator('summary').click();
  await expect(out).toContainText('טבעוני: מכיל חזה עוף');
  await check(page, 'auto plan with a diet');

  await dialog.getByRole('button', { name: 'בדיקה עם AI' }).click();
  // The message is a visible notice and also the screen-reader announcement: the visible one.
  await expect(dialog.locator('div[role="status"]').filter({ hasText: 'מנה אחת לא התאימה. ארוחה אחת נשארה ריקה: אין עוד מתכונים מתאימים.' })).toBeVisible();
  await expect(titles).toHaveText(['מג׳דרה']);
  await expect(dialog.locator('[data-cell]').filter({ hasText: 'מג׳דרה' })).toContainText('חלבון: כ-15 גר׳ (הערכת AI)');
  await expect(dialog.locator('[data-cell]').filter({ hasText: 'מג׳דרה' })).toContainText('פחות מהיעד (20 גר׳)');
  await expect(out).toContainText('בדיקת AI: ברוטב פסטו יש גבינת פרמזן');
  await check(page, 'auto plan after the AI check');
  for (const [w, h] of [[360, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await check(page, `auto plan diet ${w}px`);
    await page.screenshot({ path: `test-results/plan-diet-${w}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  await dialog.getByRole('button', { name: 'שמור לתכנון' }).click();
  await expect(dialog.getByText('נוספה ארוחה אחת לתכנון השבוע.')).toBeVisible();
  await expect.poll(async () => JSON.stringify(await adminGet(`families/${familyId}/plans/${week}`))).toContain(D.lentils);
  const stored = JSON.stringify(await adminGet(`families/${familyId}/plans/${week}`));
  expect(stored).not.toContain(D.pesto);
  expect(stored).not.toContain(D.chicken);
  // Later tests count this family's recipes and plan weeks: these go.
  await adminDelete(`families/${familyId}/plans/${week}`);
  for (const id of Object.values(D)) await adminDelete(`${base}/${id}`);
});

test('book: choose recipes, print emulation passes guard rule 7, and a PDF comes out', async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'ספר להדפסה' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'ספר להדפסה' })).toBeVisible();
  await expect(page.getByTestId('book-count')).toHaveText('4 מתכונים בספר');
  await page.getByRole('button', { name: 'קינוחים' }).click();
  await expect(page.getByTestId('book-count')).toHaveText('מתכון אחד בספר');
  await page.getByRole('button', { name: 'קינוחים' }).click();
  await page.getByRole('button', { name: 'רק המועדפים שלי' }).click();
  await expect(page.getByTestId('book-count')).toHaveText('0 מתכונים בספר');
  await expect(page.getByRole('button', { name: 'הדפסה או שמירה כ-PDF' })).toBeDisabled();
  await page.getByRole('button', { name: 'רק המועדפים שלי' }).click();
  await page.getByLabel('שם על השער').fill('המתכונים של סבתא רבקה');
  await expect(page.getByTestId('book-toc').getByRole('listitem')).toHaveCount(4);
  await matrix(page, 'book selection and preview');

  await page.setViewportSize(A4);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'ספר להדפסה' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'המתכונים של סבתא רבקה' })).toBeVisible();
  await expect(page.locator('[data-book-recipe]')).toHaveCount(4);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const report = await runGuards(page, { print: { pageHeightPx: A4.height } });
  expect(report.violations, formatViolations(report.violations)).toEqual([]);
  // Every recipe after the first starts a new page; the cover and the contents end theirs.
  expect(await page.locator('[data-book-recipe]').nth(1).evaluate((el) => getComputedStyle(el).breakBefore)).toBe('page');
  expect(await page.locator('[data-book-cover]').evaluate((el) => getComputedStyle(el).breakAfter)).toBe('page');
  const pdf = await page.pdf({ format: 'A4', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
  expect(pdf.byteLength).toBeGreaterThan(30_000);
  await page.emulateMedia({ media: 'screen' });
});

test('backup: the owner exports a file; a dry run, then an import into a new family', async ({ page }, info) => {
  test.setTimeout(150_000);
  await signIn(page, OWNER);
  await page.goto('/#/family');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ייצוא גיבוי' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^family-cookbook-\d{4}-\d{2}-\d{2}\.json$/);
  backupFile = info.outputPath('backup.json');
  await download.saveAs(backupFile);
  const data = JSON.parse(readFileSync(backupFile, 'utf8')) as { format: string; recipes: { id: string; comments: unknown[] }[]; plans: unknown[]; cloudinaryPublicIds: unknown[] };
  expect(data.format).toBe('family-cookbook-backup');
  expect(data.recipes.map((r) => r.id)).toEqual(expect.arrayContaining([R.chamin, R.salad, R.cake, versionId]));
  expect(data.recipes.find((r) => r.id === R.chamin)?.comments).toHaveLength(2);
  // This week (planner test) and the 1113b test's week two ahead, both in the v2 (every meal) form.
  expect(data.plans).toHaveLength(2);
  expect(JSON.stringify(data.plans)).toContain('"schemaVersion":2');
  expect(Array.isArray(data.cloudinaryPublicIds)).toBe(true);
  await expect(page.getByText(/הגיבוי ירד: 4 מתכונים/)).toBeVisible();

  // Not a backup: refused before anything is written.
  await page.getByTestId('backup-file').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"recipes":"חמין"}') });
  await expect(page.getByText('הקובץ אינו גיבוי של ספר המתכונים, או שהוא פגום.')).toBeVisible();

  await page.getByTestId('backup-file').setInputFiles(backupFile);
  const summary = page.getByTestId('import-summary');
  await expect(summary).toContainText('מתכונים שישוחזרו');
  await expect(summary).toContainText('4 (מהם 1 גרסאות)');
  await expect(summary).toContainText('2 תגובות');
  // The star ratings are in the file (the owner's and the viewer's on the cake) and not restored.
  await expect(summary).toContainText('2 דירוגים בכוכבים');
  await check(page, 'family settings with an import dry run');
  await page.getByLabel('שם הספר החדש').fill('המטבח המשוחזר');
  await page.getByRole('button', { name: 'ייבוא לספר חדש' }).click();
  await expect(page.getByTestId('import-step')).toHaveText('הספר שוחזר.', { timeout: 60_000 });
  // The app switches to the new family (lastFamilyId).
  await page.goto('/#/');
  await expect(page.getByRole('heading', { level: 1, name: 'המטבח המשוחזר' })).toBeVisible();
  await expect(page.getByRole('link', { name: /חמין צמחוני/ })).toBeVisible();
  await page.getByRole('link', { name: /חמין צמחוני/ }).click();
  await expect(page.getByTestId('version-of').getByRole('link', { name: 'חמין של שבת' })).toBeVisible();
  // Recipe ids are kept, so the same #/recipe/{id} works in both books; switch from the home page.
  await page.goto('/#/');
  await page.getByLabel('ספר משפחתי').selectOption({ label: FAMILY });
  await expect(page.getByRole('heading', { level: 1, name: FAMILY })).toBeVisible();
});

test('usage page for the owner; privacy and accessibility are public and linked in the footer', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signIn(page, OWNER);
  await page.goto('/#/family');
  await page.getByRole('link', { name: 'שימוש ומכסות' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'שימוש ומכסות' })).toBeVisible();
  await expect(page.getByTestId('usage-counts')).toContainText('4');
  await expect(page.getByTestId('meter-ai')).toContainText('מתוך');
  await expect(page.getByRole('link', { name: /לוח השימוש של Firebase/ })).toHaveAttribute('href', /console\.firebase\.google\.com\/project\/demo-my-family-cooks\/usage/);
  await matrix(page, 'usage page');

  // Signed out: the footer links, both pages, light and dark, 100% and 150%.
  for (const [theme, size] of [
    ['light', '100'],
    ['dark', '150'],
  ] as const) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL', colorScheme: theme });
    const p = await ctx.newPage();
    await p.addInitScript(
      ([t, s]) => {
        localStorage.setItem('cookbook.theme', t);
        localStorage.setItem('cookbook.textSize', s);
      },
      [theme, size] as const,
    );
    await p.goto('/');
    await p.getByRole('contentinfo').getByRole('link', { name: 'מדיניות פרטיות' }).click();
    await expect(p.getByRole('heading', { level: 1, name: 'מדיניות פרטיות' })).toBeVisible();
    await expect(p.getByText(/בשכבה החינמית של Gemini/)).toBeVisible();
    for (const width of [360, 768, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      await check(p, `privacy @${width} ${theme} ${size}%`);
    }
    await p.getByRole('contentinfo').getByRole('link', { name: 'הצהרת נגישות' }).click();
    await expect(p.getByRole('heading', { level: 1, name: 'הצהרת נגישות' })).toBeVisible();
    await expect(p.getByText(/ת״י 5568/)).toBeVisible();
    for (const width of [360, 768, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      await check(p, `accessibility @${width} ${theme} ${size}%`);
    }
    await ctx.close();
  }
});

test('delete my account: a viewer leaves and everything of theirs is gone', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, VIEWER);
  const uid = await uidOf(page);
  await page.getByRole('button', { name: 'הגדרות' }).click();
  await page.getByRole('link', { name: 'החשבון שלי ופרטיות' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'החשבון שלי' })).toBeVisible();
  await expect(page.getByTestId('account-plan')).toContainText('תצאו מהספר');
  await check(page, 'account page (viewer)');
  const del = page.getByRole('button', { name: 'מחיקת החשבון לצמיתות' });
  await expect(del).toBeDisabled();
  await page.getByLabel('הבנתי שהמחיקה סופית').check();
  await del.click();
  await expect(page.getByText('החשבון והמידע שלכם נמחקו.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'כניסה לספר המתכונים' })).toBeVisible();
  expect(await adminGet(`families/${familyId}/members/${uid}`)).toBeNull();
  expect(await adminGet(`users/${uid}`)).toBeNull();
  expect(await adminGet(`families/${familyId}/favorites/${uid}`)).toBeNull();
  const comments = await adminList(`families/${familyId}/recipes/${R.chamin}/comments`);
  expect(comments.map((c) => JSON.stringify(c.fields)).join(' ')).not.toContain(uid);
  expect(comments).toHaveLength(1);
  // My star rating is gone; the owner's stays.
  expect(await adminGet(`families/${familyId}/recipes/${R.cake}/ratings/${uid}`)).toBeNull();
  expect((await adminList(`families/${familyId}/recipes/${R.cake}/ratings`)).map((r) => r.id)).toHaveLength(1);
  expect(await authUserExists(VIEWER)).toBe(false);
});

test('delete my account: a sole owner deletes their family; an owner with an editor hands over first', async ({ page, browser, csp }) => {
  test.setTimeout(180_000);
  // A sole owner with a recipe and a plan.
  await signIn(page, SOLO);
  await page.getByLabel('שם המשפחה').fill('הספר שלי לבד');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'הספר שלי לבד' })).toBeVisible();
  const soloFamily = await adminFamilyIdOf(SOLO);
  await adminSet(`families/${soloFamily}/recipes/rSoloP7E2E000000001`, recipe('פשטידה של שישי'));
  await page.goto('/#/account');
  await expect(page.getByTestId('account-plan')).toContainText('הספר כולו יימחק');
  await page.getByLabel('כן, למחוק את הספר שלי לבד').check();
  await page.getByLabel('הבנתי שהמחיקה סופית').check();
  await page.getByRole('button', { name: 'מחיקת החשבון לצמיתות' }).click();
  await expect(page.getByText('החשבון והמידע שלכם נמחקו.')).toBeVisible({ timeout: 60_000 });
  expect(await adminGet(`families/${soloFamily}`)).toBeNull();
  expect(await adminList(`families/${soloFamily}/recipes`)).toHaveLength(0);
  expect(await adminList(`families/${soloFamily}/options/unit/items`)).toHaveLength(0);
  expect(await adminList(`families/${soloFamily}/members`)).toHaveLength(0);
  expect(await authUserExists(SOLO)).toBe(false);

  // The main owner: their family goes to the editor; the restored family (alone) is deleted.
  const ed = await memberPage(browser, csp, EDITOR, 'editor', 'דוד יוסי');
  await ed.ctx.close();
  const restoredId = (await adminList('families')).find((f) => (f.fields.name as { stringValue?: string } | undefined)?.stringValue === 'המטבח המשוחזר')?.id ?? '';
  expect(restoredId).not.toBe('');
  const page2 = await (await browser.newContext({ serviceWorkers: 'block', locale: 'he-IL' })).newPage();
  await csp.watch(page2.context());
  await signIn(page2, OWNER);
  await page2.goto('/#/account');
  const plan = page2.getByTestId('account-plan');
  await expect(plan).toContainText('הניהול יעבור');
  await expect(page2.getByLabel(`מי ינהל את ${FAMILY}`)).toHaveValue(ed.uid);
  await matrix(page2, 'account page (owner of two families)');
  await page2.getByLabel('כן, למחוק את המטבח המשוחזר').check();
  await page2.getByLabel('הבנתי שהמחיקה סופית').check();
  await page2.getByRole('button', { name: 'מחיקת החשבון לצמיתות' }).click();
  await expect(page2.getByText('החשבון והמידע שלכם נמחקו.')).toBeVisible({ timeout: 90_000 });
  const fam = await adminGet(`families/${familyId}`);
  expect(fam?.ownerUid?.stringValue).toBe(ed.uid);
  expect((await adminGet(`families/${familyId}/members/${ed.uid}`))?.role?.stringValue).toBe('owner');
  expect(await adminList(`families/${familyId}/members`)).toHaveLength(1);
  expect(await adminList(`families/${familyId}/recipes`)).toHaveLength(4);
  expect(await adminGet(`families/${restoredId}`)).toBeNull();
  expect(await authUserExists(OWNER)).toBe(false);
  await page2.context().close();
});
