import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { formatViolations } from '../src/layout-guards/format';
import { expect, test } from './support/csp';
import { seedCreators, signIn } from './support/emulator';
import { runGuards } from './support/guards';

// Batch 2 item 2 end to end: the recipe editor's AI assistant takes photos of the recipe (picked,
// or pasted with Ctrl+V), shows thumbnails that can be removed, sends them through the local Worker
// to the stub Gemini (e2e/support/fake-external.mjs), and fills in only what the form is missing.
// A photo with no recipe leaves the form as it was. Offline, the photo buttons are off.
test.describe.configure({ mode: 'serial' });

const OWNER = 'tmuna.savta@example.com';
const STUB = e2eOrigin(E2E_PORTS.fakeExternal);
const TITLE = 'בבקה שוקולד של סבתא רחל';
const SHOTS = process.env.E2E_SHOTS_DIR;

interface StubCall {
  url: string;
  data: string;
}
const lastAdapt = async () => ((await (await fetch(`${STUB}/__log`)).json()) as StubCall[]).filter((c) => c.url.endsWith(':generateContent') && /^ADVISOR TASK: adapt\./.test(c.data)).at(-1);

/** A portrait "cookbook page": the stub reads a 960x1280 photo (after the app shrinks it) as a recipe. */
const recipePage = () =>
  sharp({ create: { width: 1500, height: 2000, channels: 3, background: { r: 250, g: 244, b: 230 } } })
    .png()
    .toBuffer();

async function check(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}

/** Ctrl+V of a screenshot into the assistant box (a real ClipboardEvent with a PNG file). */
async function pasteImage(page: Page) {
  await page.locator('#f-ai-assistant').evaluate(async (box) => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f5ecd7';
      ctx.fillRect(0, 0, 900, 1200);
    }
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob ?? new Blob()], 'צילום מסך 2026-11-22.png', { type: 'image/png' }));
    (box as HTMLTextAreaElement).focus();
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
}

async function openEditor(page: Page) {
  await page.goto('/#/recipe/new');
  await page.getByLabel('שם המתכון').fill(TITLE);
  await page.getByTestId('toggle-ai-assistant').click();
  await expect(page.getByTestId('ai-photos')).toBeVisible();
}

test('setup: a family book', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת התמונות');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת התמונות' })).toBeVisible();
});

for (const width of [360, 1440]) {
  test(`@${width}px: pick and paste photos, remove one, run with no words: the missing steps are filled from the photo`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, OWNER);
    await openEditor(page);
    await expect(page.getByLabel('שלב 1', { exact: true })).toHaveValue('');

    await page.getByTestId('ai-photo-input').setInputFiles({ name: 'דף-מתכון.png', mimeType: 'image/png', buffer: await recipePage() });
    await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(1);
    await pasteImage(page);
    await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(2);
    await expect(page.getByTestId('ai-photo-count')).toHaveText('2/3 תמונות');
    await expect(page.getByRole('img', { name: 'תמונה 2 שצירפתם' })).toBeVisible();
    if (SHOTS) await page.getByTestId('ai-photos').screenshot({ path: `${SHOTS}/editor-photo-thumbs-${width}.png` });
    await check(page, `assistant with photos @${width}px`);

    await page.getByRole('button', { name: 'הסרת תמונה 2' }).click();
    await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(1);

    await page.getByTestId('run-ai-assistant').click();
    await expect(page.getByLabel('שלב 1', { exact: true })).toHaveValue('לשים בצק רך ומניחים להתפיח שעה.');
    await expect(page.getByLabel('שם המתכון')).toHaveValue(TITLE);
    await expect(page.getByText('השלמתי מהצילום את שלבי ההכנה ואת המילוי.')).toBeVisible();
    // A successful run drops the photos: they go with one request only.
    await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(0);
    const sent = await lastAdapt();
    expect(sent?.data.match(/\[image\]/g)).toHaveLength(1);
    expect(sent?.data).toContain("<<<UNTRUSTED_DATA>>> (the cook's words)\nהשלם מה שחסר מהצילום");
    expect(sent?.data).toContain('a photo of the recipe follows');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-photo-filled-${width}.png`, fullPage: false });

    // The undo that was already there takes the whole AI change back.
    await page.getByRole('button', { name: 'ביטול שינוי ה-AI האחרון' }).click();
    await expect(page.getByLabel('שלב 1', { exact: true })).toHaveValue('');
  });
}

test('a photo with no recipe: a clear message, and the form is left as it was', async ({ page }) => {
  await signIn(page, OWNER);
  await openEditor(page);
  await page.getByLabel('שלב 1', { exact: true }).fill('מחממים תנור ל-175 מעלות.');
  // A landscape snapshot (2000x1500): the stub finds no recipe in it.
  await page.getByTestId('ai-photo-input').setInputFiles('e2e/fixtures/gps-photo.jpg');
  await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(1);
  await page.getByLabel('מה תרצו שהעוזר יעשה במתכון?').fill('הוסף את הרכיבים מהתמונה');
  await page.getByTestId('run-ai-assistant').click();
  await expect(page.getByRole('alert').filter({ hasText: 'לא נמצא מתכון בצילום' })).toBeVisible();
  await expect(page.getByLabel('שלב 1', { exact: true })).toHaveValue('מחממים תנור ל-175 מעלות.');
  await expect(page.getByLabel('שם המתכון')).toHaveValue(TITLE);
  await expect(page.getByRole('button', { name: 'ביטול שינוי ה-AI האחרון' })).toHaveCount(0);
  // The photo stays, so the person can remove it or try other words.
  await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(1);
  expect((await lastAdapt())?.data).toContain('הוסף את הרכיבים מהתמונה');
});

// Offline is not tested here: the editor itself is online-only (SignedInApp: canEdit needs `online`),
// so offline the whole page is replaced. The photo buttons' own offline state is in AssistantPhotos.test.tsx.
test('three at most: a fourth photo is left out with a Hebrew message', async ({ page }) => {
  await signIn(page, OWNER);
  await openEditor(page);
  const page1 = await recipePage();
  await page
    .getByTestId('ai-photo-input')
    .setInputFiles(['1', '2', '3', '4'].map((n) => ({ name: `עמוד-${n}.png`, mimeType: 'image/png', buffer: page1 })));
  await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(3);
  await expect(page.getByTestId('ai-photo-error')).toHaveText('אפשר לצרף עד 3 תמונות, ולכן צירפנו רק 3 תמונות.');
  await expect(page.getByTestId('ai-photo-attach')).toBeDisabled();

  await page.getByRole('button', { name: 'הסרת תמונה 1' }).click();
  await expect(page.getByTestId('ai-photo-attach')).toBeEnabled();
  await pasteImage(page);
  await expect(page.getByTestId('ai-photo-thumb')).toHaveCount(3);
  await expect(page.getByTestId('ai-photo-attach')).toBeDisabled();
});
