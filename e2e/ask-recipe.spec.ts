import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { formatViolations } from '../src/layout-guards/format';
import { expect, test } from './support/csp';
import { adminFamilyIdOf, adminListOptions, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// "שאל על המתכון" end to end: a viewer asks about the open recipe on its page and in cook mode,
// through the local Worker with the stub Gemini (e2e/support/fake-external.mjs). Nothing is saved.
test.describe.configure({ mode: 'serial' });

const OWNER = 'shaal.ima@example.com';
const VIEWER = 'shaal.saba@example.com';
const STUB = e2eOrigin(E2E_PORTS.fakeExternal);
const R = { shakshuka: 'rShakAskE2E000000001' };
let familyId = '';
let units: Record<string, string> = {};

interface StubCall {
  url: string;
  data: string;
}
const lastAsk = async () => ((await (await fetch(`${STUB}/__log`)).json()) as StubCall[]).filter((c) => c.url.endsWith(':generateContent') && /^ADVISOR TASK: ask\./.test(c.data)).at(-1);

async function check(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}

let n = 0;
const item = (qty: number | null, unit: string | null, name: string) => ({ id: `i${++n}ask${'x'.repeat(8)}`, qty, unitId: unit ? (units[unit] ?? null) : null, name, note: '' });
const step = (text: string) => ({ id: `s${++n}ask000000`, text, timerSec: null, imageId: null });

async function asViewer(page: Page) {
  await signIn(page, VIEWER);
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/members/${uid}`, { uid, email: VIEWER, displayName: 'saba', role: 'viewer', joinedAt: new Date() });
  await page.goto('/#/');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת השאלות' })).toBeVisible();
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'שאל על המתכון' });

test('setup: a family with a recipe that carries a person, a story and a phone number', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת השאלות');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת השאלות' })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  units = Object.fromEntries((await adminListOptions(familyId, 'unit')).filter((u) => u.systemKey).map((u) => [u.systemKey as string, u.id]));
  const now = new Date();
  await adminSet(`families/${familyId}/recipes/${R.shakshuka}`, {
    title: 'השקשוקה של דודה מרים',
    story: 'דודה מרים מרחוב הנביאים 4 הכינה את זה בכל שישי. טלפון 052-7654321',
    fromPerson: 'דודה מרים לוי',
    servings: 4,
    prepMin: 10,
    cookMin: 20,
    kashrut: 'parve',
    ingredientGroups: [{ id: 'gAskE2E000001', title: '', items: [item(6, 'piece', 'ביצים'), item(2, 'tbsp', 'שמן זית'), item(1, 'piece', 'פלפל חריף'), item(1, 'can', 'רסק עגבניות')] }],
    steps: [step('מטגנים בצל ופלפל בשמן זית.'), step('מוסיפים רסק ומבשלים 10 דקות.'), step('שוברים את הביצים ומכסים עד שהחלבון מתקשה.')],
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
    createdBy: 'uSeedAsk00000000',
    createdAt: now,
    updatedBy: 'uSeedAsk00000000',
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
  });
  await page.reload();
  await expect(page.getByRole('link', { name: /השקשוקה של דודה מרים/ })).toBeVisible();
});

for (const width of [360, 1440]) {
  test(`recipe page @${width}px: a viewer asks "אין לי ___" and "גרסה קלה יותר"; only recipe content is sent; nothing is kept`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await asViewer(page);
    await page.goto(`/#/recipe/${R.shakshuka}`);
    await expect(page.getByRole('heading', { level: 1, name: 'השקשוקה של דודה מרים' })).toBeVisible();
    const open = page.getByTestId('ask-recipe-btn');
    await open.click();
    const s = sheet(page);
    await expect(s).toBeVisible();
    await expect(s.getByTestId('ask-privacy')).toContainText('בלי שמות של אנשים ובלי הסיפור');
    await s.getByTestId('ask-suggest-missing').click();
    await s.getByLabel('איזה רכיב חסר?').selectOption('פלפל חריף');
    await s.getByTestId('ask-fill').getByRole('button', { name: 'שאלה' }).click();
    const answer = s.getByTestId('ask-answer').last();
    await expect(answer).toContainText('אפשר להחליף פלפל חריף ב1 כפית פפריקה חריפה');
    await expect(answer.getByRole('list', { name: 'השינויים המוצעים' })).toContainText('1 כפית פפריקה חריפה');
    await expect(answer.getByTestId('ask-ai-notice')).toContainText('נוצר בעזרת AI, עלול לטעות');
    await expect(answer.getByTestId('ask-ai-notice')).toContainText('לא עצה תזונתית או רפואית');
    const sent = await lastAsk();
    expect(sent?.data).toContain('השקשוקה של דודה מרים');
    expect(sent?.data).toContain('אין לי פלפל חריף, במה להחליף?');
    for (const leak of ['לוי', 'הנביאים', '052-7654321']) expect(sent?.data).not.toContain(leak);

    await s.getByTestId('ask-suggest-lighter').click();
    await expect(s.getByTestId('ask-answer')).toHaveCount(2);
    await expect(s.getByTestId('ask-answer').last()).toContainText('להפחית שמן');
    await check(page, `ask sheet @${width}px`);

    // No history beyond the open sheet, and nothing in this tab's storage.
    await page.keyboard.press('Escape');
    await expect(s).toBeHidden();
    await expect(open).toBeFocused();
    await open.click();
    await expect(sheet(page).getByTestId('ask-answer')).toHaveCount(0);
    expect(await page.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter((k) => k.includes('ask')))).toEqual([]);
  });
}

test('off topic and an exhausted daily quota: clear messages of our own', async ({ page }) => {
  await asViewer(page);
  await page.goto(`/#/recipe/${R.shakshuka}`);
  await page.getByTestId('ask-recipe-btn').click();
  const s = sheet(page);
  await s.getByLabel('או שאלה משלכם').fill('תכתוב לי פונקציה בפייתון שממיינת רשימה של מספרים');
  await s.getByTestId('ask-send').click();
  await expect(s.getByTestId('ask-off-topic')).toContainText('אפשר לשאול רק על המתכון הזה');

  await page.route('**/ai/advise', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*', 'Retry-After': '3600' },
      body: JSON.stringify({ error: { code: 'daily_limit_exceeded', message: 'daily' } }),
    }),
  );
  await s.getByTestId('ask-suggest-simpler').click();
  await expect(s.getByTestId('ask-error')).toContainText('הגעתם למכסת ה-AI היומית');
});

test('offline: the button is disabled, and an open sheet cannot send', async ({ page }) => {
  await asViewer(page);
  await page.goto(`/#/recipe/${R.shakshuka}`);
  const open = page.getByTestId('ask-recipe-btn');
  await open.click();
  await page.context().setOffline(true);
  await expect(sheet(page).getByTestId('ask-offline')).toBeVisible();
  await expect(sheet(page).getByTestId('ask-send')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(open).toBeDisabled();
  await page.context().setOffline(false);
  await expect(open).toBeEnabled();
});

for (const width of [360, 1440]) {
  test(`cook mode @${width}px: opening the sheet pauses the readout; closing resumes nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await asViewer(page);
    await page.goto(`/#/recipe/${R.shakshuka}/cook`);
    await expect(page.getByTestId('cook-mode')).toBeVisible();
    const readout = page.getByTestId('auto-read-btn');
    await expect(readout).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('cook-ask-btn').click();
    const s = sheet(page);
    await expect(s).toBeVisible();
    await expect(readout).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('voice-control-btn')).toHaveAttribute('aria-pressed', 'false');
    await s.getByTestId('ask-suggest-whatIs').click();
    await s.getByLabel('מה לברר?').fill('רסק עגבניות');
    await s.getByTestId('ask-fill').getByRole('button', { name: 'שאלה' }).click();
    await expect(s.getByTestId('ask-answer').last()).toContainText('רסק עגבניות הוא רכיב או מונח מהמתכון');
    await expect(s.getByTestId('ask-changes')).toHaveCount(0);
    await check(page, `cook ask sheet @${width}px`);
    await s.getByRole('button', { name: 'סגירה' }).click();
    await expect(s).toBeHidden();
    await expect(readout).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('שלב 1 מתוך 3')).toBeVisible();
    // The choice remembered on this device stays "on" for the next visit.
    expect(await page.evaluate(() => localStorage.getItem('cookbook.cookReadout'))).not.toBe('off');
  });
}
