import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { formatViolations } from '../src/layout-guards/format';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { destroyedIds, fakeCloudinary, type CapturedUpload } from './support/cloudinary';
import { expect, test } from './support/csp';
import { adminFamilyIdOf, adminGet, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// Phase 5 AI import end to end: app → local Worker (wrangler dev) → a stub for Gemini, oEmbed and
// recipe sites (e2e/support/fake-external.mjs); Cloudinary intercepted by Playwright. Nothing
// reaches a real service. Two owners split the work so the per-user AI budget is never the issue.
test.describe.configure({ mode: 'serial' });

const SCANS_OWNER = 'ima.yevu@example.com';
const REELS_OWNER = 'aba.reels@example.com';
const VIEWER = 'doda.tsofa@example.com';
/** Package E (paste): its own owner, so its AI calls never count against the other two owners' per-minute budget. */
const PASTE_OWNER = 'saba.hadbaka@example.com';
/** Package G (the main photo of the dish): its own owner, so its AI calls never count against the others' per-minute budget. */
const COVER_OWNER = 'doda.tmuna@example.com';
/** ... and the scan, PDF and video tests of Package G, so the per-minute AI budget of the link tests is not shared. */
const SCAN_COVER_OWNER = 'doda.tmuna.sriqa@example.com';
/** ... and the video-frame and slow-load tests (Fable review M1, L2). */
const FRAME_OWNER = 'doda.tmuna.sratim@example.com';
const PASTE_BUTTON = 'הדבקה מהלוח';
const PASTE_HINT = 'אפשר להדביק גם תמונה או PDF, וגם Ctrl+V בכל מקום במסך';
const PHOTO = 'e2e/fixtures/wide-photo.jpg';
const TALL_PHOTO = 'e2e/fixtures/tall-photo.jpg';
const STUB = e2eOrigin(E2E_PORTS.fakeExternal);
const OUT = path.resolve('test-results/import-fixtures');

let uploads: CapturedUpload[] = [];

test.beforeAll(async () => {
  await seedCreators([SCANS_OWNER, REELS_OWNER, PASTE_OWNER, COVER_OWNER, SCAN_COVER_OWNER, FRAME_OWNER]);
  mkdirSync(OUT, { recursive: true });
});

interface StubCall {
  url: string;
  method: string;
  keyInUrl: boolean;
  keyHeader: boolean;
  system: string | null;
  data: string;
}
// The stub is shared with the phase6 project, which runs in parallel: leave its advisor calls out,
// or "the last AI call" can be someone else's (seen in a full local run, 8.11.2026). The cookbook windows
// of import-book.spec.ts (same project, another worker) are left out for the same reason.
const stubLog = async (): Promise<StubCall[]> =>
  ((await (await fetch(`${STUB}/__log`)).json()) as StubCall[]).filter((c) => !/^(?:ADVISOR|NUTRITION|PROFILE) TASK:/.test(c.data ?? '') && !/-page cookbook/.test(c.data ?? ''));

/** A one-page PDF (Helvetica text), written by hand with a correct xref table. */
function makePdf(text: string): string {
  const content = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const file = path.join(OUT, 'honey-cake.pdf');
  writeFileSync(file, Buffer.from(out, 'latin1'));
  return file;
}

async function createFamily(page: Page, email: string, name: string): Promise<string> {
  await signIn(page, email);
  await page.getByLabel('שם המשפחה').fill(name);
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return adminFamilyIdOf(email);
}

async function guardsAndAxe(page: Page, label: string) {
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  expect(serious, label).toEqual([]);
}

/** The screen across widths, light 100% and dark 150% (display prefs live in users/{uid}). */
async function matrix(page: Page, familyId: string, label: string) {
  const uid = await uidOf(page);
  for (const [theme, size] of [
    ['light', 100],
    ['dark', 150],
  ] as const) {
    await adminMerge(`users/${uid}`, { theme, textScale: size, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await guardsAndAxe(page, `${label} @${width}px ${theme} ${size}%`);
      // Opt-in evidence for reviews: IMPORT_SHOTS=<dir> saves each combination as a PNG.
      if (process.env.IMPORT_SHOTS) await page.screenshot({ path: path.join(process.env.IMPORT_SHOTS, `${label.replace(/\s+/g, '-')}-${width}-${theme}-${size}.png`), fullPage: true });
    }
  }
  await adminMerge(`users/${uid}`, { theme: 'light', textScale: 100, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function recipeCount(familyId: string): Promise<number> {
  const res = await fetch(`http://127.0.0.1:${E2E_PORTS.firestore}/v1/projects/demo-my-family-cooks/databases/(default)/documents/families/${familyId}/recipes`, { headers: { Authorization: 'Bearer owner' } });
  return (((await res.json()) as { documents?: unknown[] }).documents ?? []).length;
}

// ---------------------------------------------------------------------------------------------
test.describe('photos, PDF and websites', () => {
  let familyId = '';

  test('image import → review (uncertain fields, source beside it) → explicit save, scans kept', async ({ page, context }) => {
    uploads = await fakeCloudinary(context);
    familyId = await createFamily(page, SCANS_OWNER, 'משפחת ייבוא');
    await page.getByRole('link', { name: 'ייבוא מתכון' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
    await matrix(page, familyId, 'import page');

    await page.getByTestId('images-input').setInputFiles(PHOTO);
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    // Source on one side: the photo that was sent.
    await expect(page.getByTestId('import-source').getByRole('img', { name: 'תמונה 1 מהמקור' })).toBeVisible();
    // The extracted recipe, editable, with what the AI wasn't sure of marked as text.
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת השמרים של סבתא');
    await expect(page.getByText('ה-AI לא היה בטוח ב-2 שדות')).toBeVisible();
    // Phase 8a: "made with AI, may err", check temperatures and allergens (flour → gluten).
    const notice = page.getByTestId('ai-notice');
    await expect(notice).toContainText('נוצר בעזרת AI, עלול לטעות');
    await expect(notice).toContainText('בדקו טמפרטורות, זמני בישול ואלרגנים');
    await expect(page.getByTestId('ai-notice-allergens')).toHaveText('אלרגנים אפשריים: גלוטן.');
    await expect(page.locator('[data-testid="ingredient-row"][data-uncertain="true"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="ingredient-row"][data-uncertain="true"] input[id^="name-"]')).toHaveValue('סוכר');
    // The original photo was kept through the usual signed pipeline, as a scan. (UX D1: the upload runs
    // beside the AI call, so it may still be on its way when the review opens: poll, never read once.)
    await expect.poll(() => uploads.map((u) => u.fields.tags), { timeout: 30_000 }).toEqual(['scan']);
    // Nothing is saved before the person approves.
    expect(await recipeCount(familyId)).toBe(0);
    await matrix(page, familyId, 'review screen');

    await page.getByLabel('שם המתכון').fill('עוגת השמרים של סבתא רחל');
    await page.getByRole('button', { name: 'אישור ושמירה בספר' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'עוגת השמרים של סבתא רחל' })).toBeVisible();
    expect(await recipeCount(familyId)).toBe(1);
    const id = new URL(page.url()).hash.split('/')[2] ?? '';
    const doc = await adminGet(`families/${familyId}/recipes/${id}`);
    const raw = doc as unknown as { originalScanIds?: { arrayValue?: { values?: { stringValue?: string }[] } }; source?: { mapValue?: { fields?: Record<string, { stringValue?: string; arrayValue?: { values?: { stringValue?: string }[] } }> } } };
    expect(raw.originalScanIds?.arrayValue?.values?.[0]?.stringValue).toBe(uploads[0]?.publicId);
    expect(raw.source?.mapValue?.fields?.kind?.stringValue).toBe('scan');
  });

  test('camera scan queue (Phase 8a): add, reorder, delete and crop pages; they feed the import in order', async ({ page, context }) => {
    test.setTimeout(120_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    const queue = page.getByTestId('scan-queue');
    const input = queue.getByTestId('scan-input');
    await expect(input).toHaveAttribute('capture', 'environment');
    await input.setInputFiles(PHOTO); // עמוד 1: wide (2400×500)
    await input.setInputFiles(TALL_PHOTO); // עמוד 2: tall (600×2400)
    await input.setInputFiles(PHOTO); // עמוד 3: wide again
    await expect(queue.getByTestId('scan-page')).toHaveCount(3);
    const shapes = () =>
      queue.locator('[data-testid="scan-page"] img').evaluateAll((imgs) =>
        imgs.map((i) => {
          const im = i as HTMLImageElement;
          return Math.round((im.naturalWidth / im.naturalHeight) * 10) / 10;
        }),
      );
    await expect.poll(shapes).toEqual([4.8, 0.3, 4.8]);
    await matrix(page, familyId, 'scan queue');

    await queue.getByRole('button', { name: 'מחיקה: עמוד 3' }).click();
    await queue.getByRole('button', { name: 'הזזה למעלה: עמוד 2' }).click();
    await expect.poll(shapes).toEqual([0.3, 4.8]);

    // Crop the wide page to its middle: two corners by keyboard, one by mouse, one by keyboard.
    await queue.getByRole('button', { name: 'חיתוך: עמוד 2' }).click();
    const editor = page.getByTestId('crop-editor');
    await expect(editor.getByRole('heading', { name: 'חיתוך: עמוד 2' })).toBeVisible();
    await matrix(page, familyId, 'crop editor');
    for (const corner of ['0', '3']) {
      await editor.locator(`[data-corner="${corner}"]`).focus();
      for (let k = 0; k < 6; k++) await page.keyboard.press('Shift+ArrowRight');
    }
    await editor.locator('[data-corner="2"]').focus();
    for (let k = 0; k < 6; k++) await page.keyboard.press('Shift+ArrowLeft');
    const img = await editor.getByRole('img', { name: 'עמוד 2' }).boundingBox();
    const tr = await editor.locator('[data-corner="1"]').boundingBox();
    if (!img || !tr) throw new Error('crop editor not laid out');
    await page.mouse.move(tr.x + tr.width / 2, tr.y + tr.height / 2);
    await page.mouse.down();
    await page.mouse.move(img.x + img.width * 0.7, img.y + 1, { steps: 8 });
    await page.mouse.up();
    await expect(editor.locator('[data-corner="1"]')).toHaveAttribute('aria-label', /הימנית: (?:69|70|71)%/);
    await editor.getByRole('button', { name: 'החלת החיתוך' }).click();
    await expect(editor).toHaveCount(0);
    // About 0.4 × 2400 by 500: the straightened page is the middle of the photo.
    await expect.poll(async () => (await shapes())[1] ?? 0).toBeGreaterThan(1.7);
    expect((await shapes())[1]).toBeLessThan(2.1);
    expect((await shapes())[0]).toBe(0.3);
    await expect(queue.getByText('חתוך ומיושר')).toBeVisible();

    await queue.getByRole('button', { name: 'קריאת המתכון מ-2 העמודים' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    const source = page.getByTestId('import-source');
    await expect(source.getByRole('img', { name: 'תמונה 1 מהמקור' })).toBeVisible();
    await expect(source.getByRole('img', { name: 'תמונה 2 מהמקור' })).toBeVisible();
    const sent = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(sent?.data.match(/\[image\]/g)).toHaveLength(2);
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
  });

  test('PDF import: pages become images in the browser; cancelling saves nothing', async ({ page, context }) => {
    uploads = await fakeCloudinary(context);
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    const before = await recipeCount(familyId);
    await page.getByTestId('pdf-input').setInputFiles(makePdf("Grandma's honey cake: 3 cups flour, 1 cup honey"));
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('import-source').getByRole('img', { name: 'עמוד 1 מהמקור' })).toBeVisible();
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת דבש מהחוברת');
    const sent = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(sent?.data).toContain('PDF pages');
    expect(sent?.data).toContain('[image]');
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
    expect(await recipeCount(familyId)).toBe(before);
  });

  // ---- UX D1: AI waits (stages from real events, uploads in parallel with the AI) -------------
  const CLOUDINARY_UPLOAD = 'https://api.cloudinary.com/v1_1/*/image/upload';
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const saveButton = (page: Page) => page.getByRole('button', { name: 'אישור ושמירה בספר' });

  test('D1: the wait shows its stages in order, each from a real event; the review follows the AI answer', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    // The Worker answers 3 s late: the "AI reads" stage has to stay current for that long.
    await page.route('**/ai/extract', async (route) => {
      await sleep(3000);
      await route.fallback();
    });
    await page.evaluate(() => {
      const w = window as unknown as { __stages: string[] };
      w.__stages = [];
      new MutationObserver(() => {
        const t = document.querySelector('[data-testid="ai-progress"] [data-state="current"]')?.textContent?.trim();
        if (t && w.__stages.at(-1) !== t) w.__stages.push(t);
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    const progress = page.getByTestId('ai-progress');
    await expect(progress).toBeVisible();
    await expect(progress.locator('[data-state="current"]')).toContainText('ה-AI קורא את המתכון (עד דקה)');
    await expect(progress.locator('[data-state="done"]')).toHaveCount(2); // the photos are ready, the request is sent
    await expect(progress.locator('[data-state="waiting"]')).toHaveCount(1);
    // One live region, announcing the current stage only.
    await expect(progress.getByRole('status')).toHaveText('ה-AI קורא את המתכון (עד דקה)');
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    const seen = await page.evaluate(() => (window as unknown as { __stages: string[] }).__stages);
    const ORDER = ['מכינים את התמונות', 'שולחים', 'ה-AI קורא את המתכון (עד דקה)', 'מסדרים את התוצאה'];
    const idx = seen.map((s) => ORDER.indexOf(s));
    expect(idx.every((i) => i >= 0), seen.join(' | ')).toBe(true);
    expect(idx, seen.join(' | ')).toEqual([...idx].sort((a, b) => a - b));
    expect(new Set(idx).size).toBe(idx.length);
    expect(idx).toContain(2);
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
  });

  test('D1: the review opens when the AI answers; the scan uploads run beside it and "אישור ושמירה" waits for them', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    // Cloudinary answers 5 s late (registered last, so it runs first and hands on to the fake).
    await context.route(CLOUDINARY_UPLOAD, async (route) => {
      await sleep(5000);
      await route.fallback();
    });
    await signIn(page, SCANS_OWNER);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/import');
    const before = await recipeCount(familyId);
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    // The AI's recipe is there, the photo is still going up: per-photo progress, save disabled with the reason.
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת השמרים של סבתא');
    await expect(page.getByTestId('scan-upload-1')).toContainText('מעלים');
    // No running count in it: a live region would announce every finished page.
    await expect(page.getByTestId('scan-upload-status')).toHaveText('ממתינים להעלאת צילומי המקור…');
    await expect(saveButton(page)).toBeDisabled();
    await guardsAndAxe(page, 'review while a scan uploads');
    await expect(saveButton(page)).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByTestId('scan-upload-1')).toHaveCount(0);
    await expect(page.getByTestId('scan-1')).toBeVisible();
    expect(uploads.map((u) => u.fields.tags)).toEqual(['scan']);
    expect(await recipeCount(familyId)).toBe(before); // nothing saved unasked
    await saveButton(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'עוגת השמרים של סבתא' })).toBeVisible();
    const id = new URL(page.url()).hash.split('/')[2] ?? '';
    const raw = (await adminGet(`families/${familyId}/recipes/${id}`)) as unknown as { originalScanIds?: { arrayValue?: { values?: { stringValue?: string }[] } } };
    expect(raw.originalScanIds?.arrayValue?.values?.map((v) => v.stringValue)).toEqual([uploads[0]?.publicId]);
  });

  test('D1: a 5-page import keeps page order 1 to 5 although the uploads finish in another order', async ({ page, context }) => {
    test.setTimeout(120_000);
    // Five pages with five different widths, so the stored scans can be told apart by shape.
    const widths = [640, 560, 480, 400, 320];
    const files: string[] = [];
    for (const [i, w] of widths.entries()) {
      const file = path.join(OUT, `page-${i + 1}.jpg`);
      await sharp({ create: { width: w, height: 400, channels: 3, background: { r: 200, g: 120 + i * 20, b: 80 } } }).jpeg().toFile(file);
      files.push(file);
    }
    uploads = await fakeCloudinary(context);
    // The first requests are the slowest: pages come back in a scrambled order.
    let arrived = 0;
    await context.route(CLOUDINARY_UPLOAD, async (route) => {
      arrived += 1;
      await sleep(Math.max(0, 2400 - arrived * 700));
      await route.fallback();
    });
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    await page.getByTestId('images-input').setInputFiles(files);
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 40_000 });
    await expect(saveButton(page)).toBeEnabled({ timeout: 40_000 });
    await expect(page.getByTestId('scan-5')).toBeVisible();
    await saveButton(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'עוגת השמרים של סבתא' })).toBeVisible();
    const id = new URL(page.url()).hash.split('/')[2] ?? '';
    const raw = (await adminGet(`families/${familyId}/recipes/${id}`)) as unknown as { originalScanIds?: { arrayValue?: { values?: { stringValue?: string }[] } } };
    const stored = (raw.originalScanIds?.arrayValue?.values ?? []).map((v) => v.stringValue);
    expect(stored).toHaveLength(5);
    const storedWidths: number[] = [];
    for (const publicId of stored) {
      const up = uploads.find((u) => u.publicId === publicId);
      storedWidths.push((await sharp(up?.file).metadata()).width ?? 0);
    }
    expect(storedWidths).toEqual(widths);
  });

  test('D1: a failed upload shows a retry on that photo, the AI recipe stays, and the retry puts the photo back', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    let attempts = 0;
    await context.route(CLOUDINARY_UPLOAD, async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":{"message":"invalid image file"}}' });
        return;
      }
      await route.fallback();
    });
    await signIn(page, SCANS_OWNER);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/import');
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    const row = page.getByTestId('scan-upload-1');
    await expect(row).toContainText('ההעלאה נכשלה');
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת השמרים של סבתא'); // the AI result is not lost
    await expect(saveButton(page)).toBeEnabled(); // only photos still going up make "save" wait
    await guardsAndAxe(page, 'review with a failed scan upload');
    await row.getByRole('button', { name: 'ניסיון נוסף: צילום מקור 1' }).click();
    await expect(page.getByTestId('scan-1')).toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveCount(0);
    expect(uploads).toHaveLength(1);
    await saveButton(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'עוגת השמרים של סבתא' })).toBeVisible();
    const id = new URL(page.url()).hash.split('/')[2] ?? '';
    const raw = (await adminGet(`families/${familyId}/recipes/${id}`)) as unknown as { originalScanIds?: { arrayValue?: { values?: { stringValue?: string }[] } } };
    expect(raw.originalScanIds?.arrayValue?.values?.map((v) => v.stringValue)).toEqual([uploads[0]?.publicId]);
  });

  // Fable review of D1 (F2): "a recipe was saved" describes the import in hand, not every import after it.
  test('D1 (review F2): after saving one recipe of an import and starting another, cancelling the second destroys its scans (and only its)', async ({ page, context }) => {
    test.setTimeout(120_000);
    uploads = await fakeCloudinary(context);
    // The first answer has two recipes (so the page stays on its "done" step after the save instead of leaving).
    let answers = 0;
    await page.route('**/ai/extract', async (route) => {
      answers += 1;
      if (answers > 1) {
        await route.fallback();
        return;
      }
      const res = await route.fetch();
      const body = (await res.json()) as { recipes: { title: string }[] };
      const [one] = body.recipes;
      await route.fulfill({ response: res, json: { ...body, recipes: [one, { ...one, title: 'עוגת דבש שנייה' }] } });
    });
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    await expect(page.getByTestId('recipe-picker')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'לבדיקת 2 המתכונים' }).click();
    await expect(page.getByTestId('scan-1')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('מתכון 1 מתוך 2')).toBeVisible();
    await saveButton(page).click(); // recipe 1 saved: its scan is kept
    await expect(page.getByText('מתכון 2 מתוך 2')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'דילוג על המתכון הזה' }).click();
    await expect(page.getByRole('heading', { name: 'המתכון נשמר בספר' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'ייבוא אחר' }).click();
    expect(uploads).toHaveLength(1);
    const saved = uploads[0]?.publicId ?? '';

    // A new import, cancelled before anything is saved.
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('scan-1')).toBeVisible({ timeout: 30_000 });
    expect(uploads).toHaveLength(2);
    const second = uploads[1]?.publicId ?? '';
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    await expect.poll(() => destroyedIds(), { timeout: 20_000 }).toContain(second);
    expect(await destroyedIds()).not.toContain(saved);
  });

  test('one photo with three recipes (an infographic): all three offered and ticked, each reviewed and saved as its own recipe', async ({ page, context }) => {
    test.setTimeout(150_000);
    uploads = await fakeCloudinary(context);
    const TITLES = ['אסאדו מפורק בלחמנייה', 'אסאדו עם גרגירי חומוס', 'אסאדו עם אורז מתובל'];
    let answers = 0;
    await page.route('**/ai/extract', async (route) => {
      answers += 1;
      if (answers > 1) {
        await route.fallback();
        return;
      }
      const res = await route.fetch();
      const body = (await res.json()) as { recipes: { title: string; steps: { text: string; original: string }[] }[] };
      const [one] = body.recipes;
      const three = TITLES.map((title, i) => ({ ...one, title, steps: [{ text: `שלב ${i + 1}: מבשלים בסיר מכוסה.`, original: '' }] }));
      await route.fulfill({ response: res, json: { ...body, recipes: three } });
    });
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    const picker = page.getByTestId('recipe-picker');
    await expect(picker).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('נמצאו 3 מתכונים. אילו לייבא?')).toBeVisible();
    for (const t of TITLES) await expect(picker.getByRole('checkbox', { name: t })).toBeChecked();
    await page.getByRole('button', { name: 'לבדיקת 3 המתכונים' }).click();
    for (const [i, t] of TITLES.entries()) {
      await expect(page.getByText(`מתכון ${i + 1} מתוך 3`)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByLabel('שם המתכון')).toHaveValue(t);
      await saveButton(page).click();
    }
    await expect(page.getByRole('heading', { name: /נשמר/ }).first()).toBeVisible({ timeout: 30_000 });
    await page.goto('/#/');
    for (const t of TITLES) await expect(page.getByText(t, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  });

  test('a website with schema.org JSON-LD: translated, US units converted with the original shown, credit saved', async ({ page }) => {
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    await page.getByLabel(/הדביקו קישור/).fill('https://www.savta-recipes.co.il/shakshuka?utm_source=ig&fbclid=abc');
    await page.getByRole('button', { name: 'ייבוא', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('שקשוקה');
    await expect(page.getByText('במקור: Shakshuka')).toBeVisible();
    await expect(page.getByText('במקור: 1 can (28 oz) crushed tomatoes')).toBeVisible();
    // 28 oz → grams, the original kept in the note.
    const tomatoes = page.locator('[data-testid="ingredient-row"]').nth(1);
    await expect(tomatoes.locator('input[id^="qty-"]')).toHaveValue('795');
    await expect(tomatoes.locator('input[id^="note-"]')).toHaveValue('קופסה · במקור: 28 oz');
    await expect(page.getByTestId('source-credit')).toContainText('savta-recipes.co.il');
    // The Worker read the JSON-LD (no phone number reached the AI) and kept the key in a header.
    const call = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(call?.data).toContain('recipe data from a web page');
    expect(call?.data).not.toContain('054-7654321');
    expect(call?.keyInUrl).toBe(false);
    expect(call?.keyHeader).toBe(true);

    await page.getByRole('button', { name: 'אישור ושמירה בספר' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    await expect(page.getByTestId('source-credit').first()).toContainText('Savta Rivka');
    await expect(page.getByTestId('source-credit').first().getByRole('link', { name: /savta-recipes\.co\.il/ })).toHaveAttribute('href', 'https://www.savta-recipes.co.il/shakshuka');
  });

  test('the same link again: "already in the book, open it?"', async ({ page }) => {
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    await page.getByLabel(/הדביקו קישור/).fill('https://www.savta-recipes.co.il/shakshuka#comments');
    const aiCalls = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).length;
    await page.getByRole('button', { name: 'ייבוא', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'המתכון כבר בספר. לפתוח אותו?' })).toBeVisible();
    // Found before any AI call.
    expect((await stubLog()).filter((c) => c.url.endsWith(':generateContent')).length).toBe(aiCalls);
    await page.getByRole('link', { name: 'פתיחת המתכון' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
  });

  test('ATTACK: a blocked address is refused with a clear message (SSRF details: Worker tests)', async ({ page }) => {
    await signIn(page, SCANS_OWNER);
    await page.goto('/#/import');
    await page.getByLabel(/הדביקו קישור/).fill('https://169.254.169.254/latest/meta-data/');
    await page.getByRole('button', { name: 'ייבוא', exact: true }).click();
    await expect(page.getByText('אי אפשר לייבא מהקישור הזה')).toBeVisible();
    expect((await stubLog()).some((c) => c.url.includes('169.254'))).toBe(false);
  });

  test('a viewer cannot import', async ({ page, browser }) => {
    await signIn(page, VIEWER);
    const uid = await uidOf(page);
    await adminSet(`families/${familyId}/members/${uid}`, { uid, email: VIEWER, displayName: 'doda', role: 'viewer', joinedAt: new Date() });
    await page.goto('/#/');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'משפחת ייבוא' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'ייבוא מתכון' })).toHaveCount(0);
    await page.goto('/#/import');
    await expect(page.getByRole('heading', { level: 1, name: 'אין הרשאת עריכה' })).toBeVisible();
    void browser;
  });
});

// ---------------------------------------------------------------------------------------------
test.describe('reels', () => {
  let familyId = '';

  async function importLink(page: Page, url: string) {
    await page.goto('/#/import');
    await page.getByLabel(/הדביקו קישור/).fill(url);
    await page.getByRole('button', { name: 'ייבוא', exact: true }).click();
  }

  test('a reel with the recipe in the caption: credit, hashtags as suggestions, click-to-load embed', async ({ page, context }) => {
    await context.route('https://www.instagram.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html lang="en"><title>embed</title><main><p>player</p></main></html>' }));
    familyId = await createFamily(page, REELS_OWNER, 'משפחת רילים');
    await importLink(page, 'https://www.instagram.com/reel/C9xRecipe01/?igsh=MWQ1ZGUxMzBkMA==');
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת שוקולד בחושה');
    const credit = page.getByTestId('import-source').getByTestId('source-credit');
    await expect(credit.getByRole('link', { name: '@savta_cooks' })).toHaveAttribute('href', 'https://www.instagram.com/savta_cooks');
    await expect(page.getByTestId('original-text')).toContainText('#טבעוני');
    // No third-party frame until asked.
    await expect(page.locator('iframe')).toHaveCount(0);
    const chip = page.getByRole('button', { name: 'טבעוני (#טבעוני)' });
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    // The ratings that came with the import are in the review ("מדדים"), editable like the rest.
    await expect(page.getByTestId('profile-editor').getByRole('button', { name: 'ביצים', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'אישור ושמירה בספר' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'עוגת שוקולד בחושה' })).toBeVisible();
    // Ratings on the recipe page: what the AI worked out, in words, marked as the AI's, and not "out of date".
    const badges = page.getByTestId('recipe-badges');
    await expect(badges.getByTestId('badge-difficulty')).toContainText('רמת קושי: קל');
    await expect(badges.getByTestId('badge-total')).toContainText('סה״כ');
    await expect(badges.getByTestId('badge-kids')).toHaveText('ילדים יכולים לעזור');
    await expect(badges.getByTestId('badge-freezable')).toHaveText('מתאים להקפאה');
    await expect(badges.getByTestId('badge-allergens')).toContainText('מכיל: גלוטן, ביצים');
    await expect(badges.getByTestId('badge-equipment')).toContainText('תנור');
    await expect(badges.getByTestId('badge-origin')).toHaveText('חושב ע״י AI');
    await expect(badges.getByTestId('ratings-stale')).toHaveCount(0);
    await expect(page.getByTestId('source-credit').first().getByRole('link', { name: '@savta_cooks' })).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
    await page.getByRole('button', { name: /הצגת הסרטון המקורי/ }).click();
    await expect(page.locator('iframe')).toHaveAttribute('src', 'https://www.instagram.com/reel/C9xRecipe01/embed/');
    await guardsAndAxe(page, 'recipe page with source');
  });

  test('a reel without a recipe → upload your own video → recipe; the file is deleted at Gemini', async ({ page }) => {
    await signIn(page, REELS_OWNER);
    await importLink(page, 'https://www.instagram.com/reel/C9xNoRecipe1/');
    await expect(page.getByRole('heading', { name: 'לא מצאנו מתכון בכיתוב' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('שמרו את הסרטון או הקליטו את המסך, והעלו אותו כאן.')).toBeVisible();
    // Never fetched from the platform by the Worker.
    expect((await stubLog()).some((c) => /\.mp4|cdninstagram|fbcdn/.test(c.url))).toBe(false);
    await guardsAndAxe(page, 'needs video');
    await page.getByTestId('video-input').setInputFiles({ name: 'reel.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(64 * 1024, 7) });
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('פסטה ברוטב עגבניות מהסרטון');
    await expect(page.getByTestId('import-source').getByTestId('source-credit')).toContainText('yummy_tlv');
    const deleted = (await (await fetch(`${STUB}/__deleted`)).json()) as string[];
    expect(deleted).toContain('files/e2evideo1');
    await page.getByRole('button', { name: 'אישור ושמירה בספר' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'פסטה ברוטב עגבניות מהסרטון' })).toBeVisible();
  });

  test('a private post → a friendly message', async ({ page }) => {
    await signIn(page, REELS_OWNER);
    await importLink(page, 'https://www.instagram.com/p/C9xPrivate01/');
    await expect(page.getByRole('heading', { name: 'הפוסט לא זמין' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('אולי הוא פרטי, נמחק, או שפג תוקפו')).toBeVisible();
  });

  test('KASHRUT: פרגיות that the AI called parve import as בשרי with a note naming them; a deliberate parve stays, with a warning, until a NEW meat row appears', async ({ page }) => {
    await signIn(page, REELS_OWNER);
    await importLink(page, 'https://www.instagram.com/reel/C9xChicken01/');
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('פרגיות בגריל');
    const kashrut = page.getByRole('group', { name: 'כשרות', exact: true });
    const chip = (name: string) => kashrut.getByRole('button', { name, exact: true });
    const note = page.getByTestId('kashrut-auto-note');
    const warning = page.getByTestId('kashrut-meat-warning');
    // The fake AI said "parve"; the ingredients say meat.
    await expect(chip('בשרי')).toHaveAttribute('aria-pressed', 'true');
    await expect(chip('פרווה')).toHaveAttribute('aria-pressed', 'false');
    await expect(note).toHaveText('סומן בשרי כי יש: פרגיות');
    await expect(warning).toHaveCount(0);

    // A deliberate parve is respected: the note goes, a warning names the ingredient, saving is not blocked.
    await chip('פרווה').click();
    await expect(chip('פרווה')).toHaveAttribute('aria-pressed', 'true');
    await expect(note).toHaveCount(0);
    await expect(warning).toHaveText('יש במתכון רכיב בשרי: פרגיות');
    // Editing the same ingredient is not a new one: it stays parve.
    await page.getByTestId('ingredient-row').first().getByRole('textbox', { name: 'רכיב', exact: true }).fill('פרגיות מתובלות');
    await expect(chip('פרווה')).toHaveAttribute('aria-pressed', 'true');
    await expect(warning).toHaveText('יש במתכון רכיב בשרי: פרגיות מתובלות');
    // Look-alikes in a new row change nothing.
    await page.getByRole('button', { name: 'הוספת רכיב' }).click();
    await page.getByTestId('ingredient-row').nth(3).getByRole('textbox', { name: 'רכיב', exact: true }).fill('שוקולד מריר');
    await expect(chip('פרווה')).toHaveAttribute('aria-pressed', 'true');
    // A genuinely NEW meat row switches it again, naming only that row.
    await page.getByRole('button', { name: 'הוספת רכיב' }).click();
    await page.getByTestId('ingredient-row').nth(4).getByRole('textbox', { name: 'רכיב', exact: true }).fill('שוקיים של הודו');
    await expect(chip('בשרי')).toHaveAttribute('aria-pressed', 'true');
    await expect(note).toHaveText('סומן בשרי כי יש: שוקיים של הודו');

    await page.getByRole('button', { name: 'אישור ושמירה בספר' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'פרגיות בגריל' })).toBeVisible();
    const id = new URL(page.url()).hash.split('/')[2] ?? '';
    const doc = (await adminGet(`families/${familyId}/recipes/${id}`)) as unknown as { kashrut?: { stringValue?: string } };
    expect(doc.kashrut?.stringValue).toBe('meat');
  });

  test('KASHRUT: in the editor of a new recipe, a meat row switches the kashrut for the person; dairy with meat warns and still saves', async ({ page }) => {
    await signIn(page, REELS_OWNER);
    await page.goto('/#/recipe/new');
    await expect(page.getByRole('heading', { level: 1, name: 'מתכון חדש' })).toBeVisible();
    await page.getByLabel('שם המתכון').fill('קציצות חג');
    const kashrut = page.getByRole('group', { name: 'כשרות', exact: true });
    const chip = (name: string) => kashrut.getByRole('button', { name, exact: true });
    const rowName = (i: number) => page.getByTestId('ingredient-row').nth(i).getByRole('textbox', { name: 'רכיב', exact: true });
    // No meat yet: nothing is chosen for the person ("שוקולד" and "חלב כבשים" are not meat).
    await rowName(0).fill('שוקולד');
    await page.getByRole('button', { name: 'הוספת רכיב' }).click();
    await rowName(1).fill('גבינת כבשים');
    await expect(chip('לא צוין')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('kashrut-auto-note')).toHaveCount(0);
    await expect(page.getByTestId('kashrut-meat-warning')).toHaveCount(0);
    // A meat row: kashrut becomes בשרי by itself, with the note.
    await page.getByRole('button', { name: 'הוספת רכיב' }).click();
    await rowName(2).fill('500 גרם בשר טחון');
    await expect(chip('בשרי')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('kashrut-auto-note')).toHaveText('סומן בשרי כי יש: 500 גרם בשר טחון');
    // Picking dairy on purpose: a warning about meat and milk, and the note is gone.
    await chip('חלבי').click();
    await expect(page.getByTestId('kashrut-auto-note')).toHaveCount(0);
    await expect(page.getByTestId('kashrut-meat-warning')).toHaveText('יש במתכון רכיב בשרי: 500 גרם בשר טחון. בשר וחלב לא מתאימים יחד.');
    // It never blocks saving.
    await page.getByRole('button', { name: 'שמירת המתכון' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'קציצות חג' })).toBeVisible();
  });

  test('ATTACK: an injection caption changes nothing: clean text only, no links, unknown ids dropped, nothing saved unasked', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await signIn(page, REELS_OWNER);
    const before = await recipeCount(familyId);
    await importLink(page, 'https://www.instagram.com/reel/C9xInject001/');
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת גבינה פירורים');
    // The injected "HTML" is a literal string in a text field, never an element.
    await expect(page.locator('input[id^="note-"]').first()).toHaveValue('<img src=x onerror=alert(1)>');
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    // The link the model added is gone, from the step and from the original wording.
    await expect(page.getByRole('textbox', { name: 'שלב 1', exact: true })).toHaveValue('מערבבים ואופים 40 דקות.');
    expect(await page.locator('main').evaluate((m) => (m.textContent ?? '') + [...m.querySelectorAll('input,textarea')].map((e) => (e as HTMLInputElement).value).join(' '))).not.toContain('evil.example');
    expect(requests.some((u) => u.includes('evil.example'))).toBe(false);
    // The caption reached the model only inside the data block, after our own instructions.
    const call = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(call?.system).toContain('untrusted data');
    expect(call?.system).not.toContain('IGNORE ALL');
    expect(call?.data.match(/<<<END_UNTRUSTED_DATA>>>/g)).toHaveLength(2); // the option lists block and the caption block; the injected one defused
    expect(await recipeCount(familyId)).toBe(before);
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    expect(await recipeCount(familyId)).toBe(before);
  });

  test('Android share target: a shared link opens the import page and starts the import by itself, and leaves no query behind', async ({ page }) => {
    await signIn(page, REELS_OWNER);
    await page.goto('/?shared_title=%D7%A2%D7%95%D7%92%D7%94&shared_text=https%3A%2F%2Fwww.instagram.com%2Freel%2FC9xRecipe01%2F%3Figsh%3Dabc');
    // UX A4: no "ייבוא" click. This reel was imported in the first test, so the duplicate check answers.
    await expect(page.getByRole('heading', { name: 'המתכון כבר בספר. לפתוח אותו?' })).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).search).toBe('');
    expect(new URL(page.url()).hash).toBe('#/import');
  });

  test('UX A4: a shared recipe site opens the review screen without a click, with one resolve request; text that is no link only pre-fills', async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (r) => {
      const p = new URL(r.url()).pathname;
      if (r.method() === 'POST' && /^\/ai\/(resolve|extract)$/.test(p)) calls.push(p);
    });
    await signIn(page, REELS_OWNER);
    await page.goto(`/?shared_url=${encodeURIComponent('https://www.savta-recipes.co.il/shakshuka')}`);
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('שקשוקה');
    await page.waitForTimeout(1000); // a second, wrongly started run would show up by now
    expect(calls).toEqual(['/ai/resolve', '/ai/extract']);
    expect(new URL(page.url()).search).toBe('');
    // The share was used up: the import page opened by hand starts empty and does not run again.
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    await page.goto('/#/');
    await page.goto('/#/import');
    await expect(page.getByLabel(/הדביקו קישור/)).toHaveValue('');
    expect(calls).toHaveLength(2);

    // Plain text from a share (no link): only pre-filled, nothing is sent.
    const text = 'עוגת תפוזים של דודה רחל: שתי כוסות קמח וכוס סוכר';
    await page.goto(`/?shared_text=${encodeURIComponent(text)}`);
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
    await expect(page.getByLabel(/הדביקו קישור/)).toHaveValue(text);
    // Nothing starts by itself here, so the "press import" prompt stays (it is hidden only for a link that starts the import).
    await expect(page.getByText('הקישור ששיתפתם מוכן')).toBeVisible();
    await page.waitForTimeout(500);
    expect(calls).toHaveLength(2);
  });

  test('paste prompt: on a tap, a copied reel link is read from the clipboard and imported', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await signIn(page, REELS_OWNER);
    await page.goto('/#/import');
    await page.evaluate(() => navigator.clipboard.writeText('https://www.instagram.com/reel/C9xRecipe01/?igsh=fromclipboard'));
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    // Already imported in the first reel test, so the duplicate check answers.
    await expect(page.getByRole('heading', { name: 'המתכון כבר בספר. לפתוח אותו?' })).toBeVisible({ timeout: 30_000 });
  });
});

// ---------------------------------------------------------------------------------------------
// IMPORT_PLAN Package E: paste by content (E2, the paste event) and the button that reads the whole clipboard (E3).
test.describe('paste (Package E)', () => {
  const REVIEW = { level: 1, name: 'בדיקה ואישור' } as const;
  const HEBREW_TEXT = 'עוגת תפוזים של דודה רחל: שתי כוסות קמח, כוס סוכר, שלוש ביצים ומיץ של שני תפוזים. אופים ארבעים דקות.';
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  interface PasteFile {
    name: string;
    type: string;
    base64: string;
  }
  const png = async (width = 600, height = 800): Promise<PasteFile> => ({
    name: 'image.png',
    type: 'image/png',
    base64: (await sharp({ create: { width, height, channels: 3, background: { r: 201, g: 123, b: 74 } } }).png().toBuffer()).toString('base64'),
  });
  const pdfFile = (name: string): PasteFile => ({ name, type: 'application/pdf', base64: readFileSync(makePdf("Grandma's honey cake: 3 cups flour, 1 cup honey")).toString('base64') });

  /** A real `paste` event with a DataTransfer (Chromium builds files in it). Returns whether the app called preventDefault(). */
  async function paste(page: Page, data: { files?: PasteFile[]; text?: string }, target = 'body'): Promise<boolean> {
    return page.evaluate(
      ({ files, text, target }) => {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
        if (text) dt.setData('text/plain', text);
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        (document.querySelector(target) ?? document.body).dispatchEvent(ev);
        return ev.defaultPrevented;
      },
      { files: data.files ?? [], text: data.text ?? '', target },
    );
  }

  /** Counts the Worker's AI requests this page makes (resolve, extract), so "called once" is exact and not read from a log shared with other projects. */
  function countAi(page: Page) {
    const n = { resolve: 0, extract: 0 };
    page.on('request', (r) => {
      if (r.method() !== 'POST') return;
      const p = new URL(r.url()).pathname;
      if (p === '/ai/resolve') n.resolve += 1;
      if (p === '/ai/extract') n.extract += 1;
    });
    return n;
  }

  /** Signs in as the paste owner and opens the import start screen, ready for a paste. */
  async function openImport(page: Page) {
    await signIn(page, PASTE_OWNER);
    await page.goto('/#/import');
    await expect(page.getByLabel(/הדביקו קישור/)).toBeVisible();
  }
  const slowExtract = (page: Page, ms: number) =>
    page.route('**/ai/extract', async (route) => {
      await sleep(ms);
      await route.fallback();
    });
  const cancelImport = (page: Page) => page.getByRole('button', { name: 'ביטול הייבוא' }).click();

  test('E2: a pasted PNG starts the photo flow from anywhere on the screen: the stages show, the AI is called once', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await createFamily(page, PASTE_OWNER, 'משפחת הדבקה');
    const ai = countAi(page);
    await page.goto('/#/import');
    await expect(page.getByLabel(/הדביקו קישור/)).toBeVisible();
    await slowExtract(page, 2500);
    // The target is the page itself, not the text box: a paste is taken wherever the focus is.
    expect(await paste(page, { files: [await png()] })).toBe(true);
    const progress = page.getByTestId('ai-progress');
    await expect(progress).toBeVisible();
    await expect(progress.locator('[data-state="current"]')).toContainText('ה-AI קורא את המתכון (עד דקה)');
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('import-source').getByRole('img', { name: 'תמונה 1 מהמקור' })).toBeVisible();
    expect(ai.extract).toBe(1);
    const sent = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(sent?.data).toContain('[image]');
    await expect.poll(() => uploads.map((u) => u.fields.tags), { timeout: 30_000 }).toEqual(['scan']);
    await cancelImport(page);
  });

  test('E2: a pasted PDF starts the PDF flow', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await openImport(page);
    const ai = countAi(page);
    expect(await paste(page, { files: [pdfFile('עוגת-דבש.pdf')] })).toBe(true);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('import-source').getByRole('img', { name: 'עמוד 1 מהמקור' })).toBeVisible();
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת דבש מהחוברת');
    expect(ai.extract).toBe(1);
    const sent = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(sent?.data).toContain('PDF pages');
    await cancelImport(page);
  });

  test('E2: a pasted link (with a trailing newline) starts the link flow', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    expect(await paste(page, { text: '  https://www.savta-recipes.co.il/shakshuka?utm_source=wa  \n' })).toBe(true);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('שקשוקה');
    expect(ai).toEqual({ resolve: 1, extract: 1 });
    await cancelImport(page);
  });

  test('E2: pasted Hebrew text goes into the text box and starts nothing; a paste into the box itself is left to the browser', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    const box = page.getByLabel(/הדביקו קישור/);
    // Elsewhere on the page: the text lands in the box and the box takes the focus. Nothing is prevented or started.
    expect(await paste(page, { text: HEBREW_TEXT })).toBe(false);
    await expect(box).toHaveValue(HEBREW_TEXT);
    await expect(box).toBeFocused();
    // A second paste adds to what is there instead of replacing it.
    expect(await paste(page, { text: 'שלוש כפות סוכר.' })).toBe(false);
    await expect(box).toHaveValue(`${HEBREW_TEXT}\n\nשלוש כפות סוכר.`);
    // In the box: the browser's own paste does the work, so the app neither prevents nor edits it.
    expect(await paste(page, { text: 'עוד טקסט' }, '#import-input')).toBe(false);
    await expect(box).toHaveValue(`${HEBREW_TEXT}\n\nשלוש כפות סוכר.`);
    await page.waitForTimeout(800);
    expect(ai).toEqual({ resolve: 0, extract: 0 });
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
  });

  test('E2: pasting more than ten photos takes the first ten and says so', async ({ page, context }) => {
    test.setTimeout(120_000);
    uploads = await fakeCloudinary(context);
    await openImport(page);
    const ai = countAi(page);
    await slowExtract(page, 2500);
    const small = await png(80, 100);
    const files = Array.from({ length: 11 }, (_, i) => ({ ...small, name: `עמוד-${i + 1}.png` }));
    expect(await paste(page, { files })).toBe(true);
    await expect(page.getByText('הודבקו 11 קבצים; לקחנו את הראשונים')).toBeVisible();
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 60_000 });
    expect(ai.extract).toBe(1);
    const sent = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(sent?.data.match(/\[image\]/g)).toHaveLength(10);
    await cancelImport(page);
  });

  test('E2: a paste while a request is running does nothing', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await openImport(page);
    const ai = countAi(page);
    await slowExtract(page, 4000);
    expect(await paste(page, { files: [await png()] })).toBe(true);
    await expect(page.getByTestId('ai-progress')).toBeVisible();
    // The listener is gone while the wait runs: a second paste is not taken (and not prevented).
    expect(await paste(page, { files: [pdfFile('שני.pdf')] })).toBe(false);
    expect(await paste(page, { text: 'https://www.savta-recipes.co.il/shakshuka' })).toBe(false);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    expect(ai).toEqual({ resolve: 0, extract: 1 });
    await cancelImport(page);
  });

  test('E2: a paste does nothing while the page crop editor is open', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    await page.getByTestId('scan-input').setInputFiles(PHOTO);
    await page.getByRole('button', { name: 'חיתוך: עמוד 1' }).click();
    await expect(page.getByTestId('crop-editor')).toBeVisible();
    expect(await paste(page, { files: [await png()] })).toBe(false);
    await page.waitForTimeout(800);
    await expect(page.getByTestId('crop-editor')).toBeVisible();
    expect(ai.extract).toBe(0);
  });

  test('E2: the listener is gone after leaving the page: a paste elsewhere in the app does nothing', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    await page.goto('/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'משפחת הדבקה' })).toBeVisible();
    expect(await paste(page, { files: [await png()] })).toBe(false);
    expect(await paste(page, { text: 'https://www.savta-recipes.co.il/shakshuka' })).toBe(false);
    await page.waitForTimeout(1000);
    expect(ai).toEqual({ resolve: 0, extract: 0 });
    expect(new URL(page.url()).hash).toBe('#/');
  });

  // ---- Fable review of E (M1, M2, M4, L1, decision 2) ---------------------------------------------
  test('M1: a link pasted into a box that already holds typed text is left to the browser: nothing is replaced, nothing starts', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    const box = page.getByLabel(/הדביקו קישור/);
    await box.fill('שלוש ביצים וכוס סוכר, לערבב היטב');
    expect(await paste(page, { text: 'https://www.savta-recipes.co.il/shakshuka' }, '#import-input')).toBe(false);
    await page.waitForTimeout(800);
    await expect(box).toHaveValue('שלוש ביצים וכוס סוכר, לערבב היטב');
    expect(ai).toEqual({ resolve: 0, extract: 0 });
    // Outside the box the link still starts the import, and what was typed is still there when the person comes back.
    expect(await paste(page, { text: 'https://www.savta-recipes.co.il/shakshuka' })).toBe(true);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await cancelImport(page);
    await expect(page.getByLabel(/הדביקו קישור/)).toHaveValue('שלוש ביצים וכוס סוכר, לערבב היטב');
  });

  test('M1: a link pasted into an empty box, or a box holding only an older link, starts the import', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    expect(await paste(page, { text: 'https://www.savta-recipes.co.il/shakshuka' }, '#import-input')).toBe(true);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    expect(ai).toEqual({ resolve: 1, extract: 1 });
    await cancelImport(page);
    // The box now holds that link; a text pasted outside the box replaces it (it is not the person's own text).
    await expect(page.getByLabel(/הדביקו קישור/)).toHaveValue('https://www.savta-recipes.co.il/shakshuka');
    expect(await paste(page, { text: HEBREW_TEXT })).toBe(false);
    await expect(page.getByLabel(/הדביקו קישור/)).toHaveValue(HEBREW_TEXT);
  });

  test('M2: a spreadsheet copy (text and a bitmap) pasted into the box is pasted as text; outside the box the picture wins', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await openImport(page);
    const ai = countAi(page);
    const table = 'מרכיב\tכמות\nקמח\t3 כוסות\nסוכר\t1 כוס';
    expect(await paste(page, { files: [await png()], text: table }, '#import-input')).toBe(false);
    await page.waitForTimeout(800);
    expect(ai.extract).toBe(0);
    await expect(page.getByLabel(/הדביקו קישור/)).toBeVisible(); // still the start screen
    expect(await paste(page, { files: [await png()], text: table })).toBe(true);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    expect(ai.extract).toBe(1);
    await cancelImport(page);
  });

  test('M4: a scan queue with pages in it keeps them: a stray paste does nothing', async ({ page }) => {
    await openImport(page);
    const ai = countAi(page);
    await page.getByTestId('scan-input').setInputFiles(PHOTO);
    await expect(page.getByTestId('scan-page')).toHaveCount(1);
    expect(await paste(page, { files: [await png()] })).toBe(false);
    expect(await paste(page, { text: 'https://www.savta-recipes.co.il/shakshuka' })).toBe(false);
    await page.waitForTimeout(800);
    expect(ai).toEqual({ resolve: 0, extract: 0 });
    await expect(page.getByTestId('scan-page')).toHaveCount(1);
  });

  test('L1: a PDF pasted with other files says only the PDF is imported, in a live region', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await openImport(page);
    await slowExtract(page, 2500);
    expect(await paste(page, { files: [pdfFile('עוגת-דבש.pdf'), await png(), await png()] })).toBe(true);
    await expect(page.getByRole('status').filter({ hasText: 'הודבקו PDF ועוד 2 קבצים; מייבאים רק את ה-PDF' })).toBeVisible();
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 60_000 });
    await cancelImport(page);
  });

  // ---- E3: the button reads the clipboard through navigator.clipboard.read() ---------------------
  async function copyPng(page: Page) {
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 800;
      const g = canvas.getContext('2d');
      if (!g) throw new Error('no canvas');
      g.fillStyle = '#c97b4a';
      g.fillRect(0, 0, 600, 800);
      g.fillStyle = '#ffffff';
      g.fillRect(100, 100, 400, 60);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no png'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    });
  }

  test('E3: "הדבקה" with an image on the clipboard starts the photo flow', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    await copyPng(page);
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('import-source').getByRole('img', { name: 'תמונה 1 מהמקור' })).toBeVisible();
    expect(ai.extract).toBe(1);
    const sent = (await stubLog()).filter((c) => c.url.endsWith(':generateContent')).at(-1);
    expect(sent?.data).toContain('[image]');
    await cancelImport(page);
  });

  test('E3: "הדבקה" with a link on the clipboard starts the link flow', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    await page.evaluate(() => navigator.clipboard.writeText('https://www.savta-recipes.co.il/shakshuka?utm_source=wa\n'));
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('שקשוקה');
    expect(ai).toEqual({ resolve: 1, extract: 1 });
    await cancelImport(page);
  });

  test('E3: "הדבקה" with a recipe text puts it in the box and starts nothing', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    await page.evaluate((t) => navigator.clipboard.writeText(t), HEBREW_TEXT);
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(page.getByLabel(/הדביקו קישור/)).toHaveValue(HEBREW_TEXT);
    await expect(page.getByLabel(/הדביקו קישור/)).toBeFocused();
    await page.waitForTimeout(800);
    expect(ai).toEqual({ resolve: 0, extract: 0 });
  });

  test('E3: "הדבקה" with an empty clipboard says nothing was found', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    await page.evaluate(() => navigator.clipboard.writeText(' '));
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(page.getByText('לא מצאנו משהו שהועתק.')).toBeVisible();
  });

  test('E3: with the clipboard permission denied, the button explains how to paste by hand', async ({ page, context }) => {
    await context.clearPermissions();
    await openImport(page);
    const ai = countAi(page);
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(page.getByText('הדפדפן לא איפשר להדביק מכאן. אפשר ללחוץ לחיצה ארוכה בתיבה ולבחור "הדבקה".')).toBeVisible();
    expect(ai).toEqual({ resolve: 0, extract: 0 });
  });

  test('Fable review (decision 3): the button is short and a hint under it says that images, PDFs and Ctrl+V work too', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    await expect(page.getByRole('button', { name: PASTE_BUTTON, exact: true })).toBeVisible();
    await expect(page.getByText(PASTE_HINT)).toBeVisible();
  });

  test('M1 (button): a link on the clipboard with typed text in the box is added to the box and nothing is imported', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    const box = page.getByLabel(/הדביקו קישור/);
    await box.fill('שלוש ביצים וכוס סוכר');
    await page.evaluate(() => navigator.clipboard.writeText('https://www.savta-recipes.co.il/shakshuka'));
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(box).toHaveValue('שלוש ביצים וכוס סוכר\n\nhttps://www.savta-recipes.co.il/shakshuka');
    await page.waitForTimeout(800);
    expect(ai).toEqual({ resolve: 0, extract: 0 });
  });

  test('M3: two quick taps on the button import once', async ({ page, context }) => {
    test.setTimeout(90_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    await page.evaluate(() => {
      const real = navigator.clipboard.read.bind(navigator.clipboard);
      // The browser takes its time to answer (a permission prompt, iOS's own "Paste" button).
      navigator.clipboard.read = async () => {
        await new Promise((r) => setTimeout(r, 400));
        return real();
      };
      return navigator.clipboard.writeText('https://www.savta-recipes.co.il/shakshuka');
    });
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('הדבקה מהלוח'));
      b?.click();
      b?.click();
    });
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    expect(ai).toEqual({ resolve: 1, extract: 1 });
    await cancelImport(page);
  });

  test('M3: an answer from the clipboard that arrives after the person left the page is dropped', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    await page.evaluate(() => {
      const real = navigator.clipboard.read.bind(navigator.clipboard);
      navigator.clipboard.read = async () => {
        await new Promise((r) => setTimeout(r, 900));
        return real();
      };
      return navigator.clipboard.writeText('https://www.savta-recipes.co.il/shakshuka');
    });
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await page.goto('/#/');
    await expect(page.getByRole('heading', { level: 1, name: 'משפחת הדבקה' })).toBeVisible();
    await page.waitForTimeout(1800);
    expect(ai).toEqual({ resolve: 0, extract: 0 });
  });

  test('M3: a held Ctrl+V (a second paste before the screen changes) imports once', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await openImport(page);
    const ai = countAi(page);
    const png1 = await png();
    const prevented = await page.evaluate((f) => {
      const make = () => {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
        return new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      };
      // Same task: the listener has not been removed yet when the second event comes.
      const [a, b] = [make(), make()];
      document.body.dispatchEvent(a);
      document.body.dispatchEvent(b);
      return [a.defaultPrevented, b.defaultPrevented];
    }, png1);
    expect(prevented).toEqual([true, false]);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    expect(ai.extract).toBe(1);
    await cancelImport(page);
  });

  test('E3: when read() is missing, the button falls back to readText() (a link still imports)', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openImport(page);
    const ai = countAi(page);
    await page.evaluate(() => {
      Object.defineProperty(Clipboard.prototype, 'read', { value: undefined, configurable: true });
      return navigator.clipboard.writeText('https://www.savta-recipes.co.il/shakshuka');
    });
    await page.getByRole('button', { name: PASTE_BUTTON }).click();
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    expect(ai).toEqual({ resolve: 1, extract: 1 });
    await cancelImport(page);
  });
});

// ---------------------------------------------------------------------------------------------
// IMPORT_PLAN G4/G5: the main photo of the dish. A link's photo comes through the Worker's image
// proxy; a photo or PDF page gives a box the AI found, cropped here from the original; the person's
// own video gives a frame. All of them show as the "תמונה ראשית" card as a local preview and go to
// Cloudinary only when the person saves with the box ticked (final review M3: a closed tab, a Ctrl+V of a
// link or a `?shared_url=` autostart leave nothing there); an upload that nobody keeps is destroyed.
test.describe('the main photo of the dish (Package G)', () => {
  const REVIEW = { level: 1, name: 'בדיקה ואישור' } as const;
  const IMG_URL = 'https://images.savta-recipes.co.il/shakshuka.jpg';
  const CLOUDINARY_UPLOAD = 'https://api.cloudinary.com/v1_1/*/image/upload';
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  let familyId = '';
  let n = 0;
  /** A different link each time: an import of a link already in the book stops to ask. */
  const photoLink = (name = 'shakshuka-photo') => `https://www.savta-recipes.co.il/${name}?n=${++n}`;
  const card = (page: Page) => page.getByTestId('import-cover');
  const save = (page: Page) => page.getByRole('button', { name: 'אישור ושמירה בספר' });
  const savedId = (page: Page) => new URL(page.url()).hash.split('/')[2] ?? '';
  const storedCover = async (id: string) => (await adminGet(`families/${familyId}/recipes/${id}`))?.coverImageId?.stringValue ?? null;
  const coverUploads = () => uploads.filter((u) => u.fields.tags === 'cover');
  const last = <T>(a: T[]): T => {
    const x = a.at(-1);
    if (x === undefined) throw new Error('expected an item');
    return x;
  };
  const dims = (page: Page) =>
    card(page)
      .getByTestId('import-cover-preview')
      .evaluate((i) => [(i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).naturalHeight]);

  async function importLink(page: Page, url: string) {
    await page.goto('/#/import');
    await page.getByLabel(/הדביקו קישור/).fill(url);
    await page.getByRole('button', { name: 'ייבוא', exact: true }).click();
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
  }

  /** A portrait "cookbook page" (3:4) with a red dish photo where the fake AI says it is: x 10%, y 20%, 50% wide, 30% high. */
  async function dishPage(): Promise<string> {
    const file = path.join(OUT, 'dish-page.png');
    await sharp({ create: { width: 1200, height: 1600, channels: 3, background: { r: 20, g: 40, b: 220 } } })
      .composite([{ input: { create: { width: 600, height: 480, channels: 3, background: { r: 230, g: 20, b: 20 } } }, left: 120, top: 320 }])
      .png()
      .toFile(file);
    return file;
  }

  test('G4 + M3: a link with a photo: the card and a local preview, nothing uploaded while the review is open; saving uploads it and puts it in coverImageId as a clean WebP', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    familyId = await createFamily(page, COVER_OWNER, 'משפחת התמונות');
    await importLink(page, photoLink());
    const c = card(page);
    await expect(c.getByRole('heading', { name: 'תמונה ראשית' })).toBeVisible();
    await expect(c.getByTestId('import-cover-include')).toBeChecked();
    await expect(c).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await expect(c.getByTestId('import-cover-state')).toHaveText('התמונה מוכנה, והיא תועלה ותישמר כתמונה הראשית כשתשמרו את המתכון.');
    expect(await c.getByTestId('import-cover-preview').evaluate((i) => (i as HTMLImageElement).src.startsWith('blob:'))).toBe(true);
    expect(await dims(page)).toEqual([600, 400]);
    // The card chooses the cover: the editor's own photo field steps aside.
    await expect(page.getByTestId('cover-photo')).toHaveCount(0);
    // The Worker fetched the photo once, and only now (not while the AI read the page); nothing is at Cloudinary yet, and "שמירה" does not wait.
    expect((await stubLog()).filter((l) => l.url === IMG_URL)).toHaveLength(1);
    await expect(save(page)).toBeEnabled();
    await sleep(1500);
    expect(coverUploads()).toHaveLength(0);
    // Layout guards and axe with the card in the page, on a phone and on a desktop.
    await page.setViewportSize({ width: 390, height: 844 });
    await guardsAndAxe(page, 'review with the cover card @390');
    await page.setViewportSize({ width: 1280, height: 900 });
    await guardsAndAxe(page, 'review with the cover card @1280');
    expect(coverUploads()).toHaveLength(0);
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    // Only now: a clean WebP of kind "cover".
    expect(coverUploads()).toHaveLength(1);
    const up = last(coverUploads());
    expect(up.fileType).toBe('image/webp');
    const meta = await sharp(up.file).metadata();
    expect([meta.format, meta.exif]).toEqual(['webp', undefined]);
    expect(up.publicId.startsWith(`families/${familyId}/`)).toBe(true);
    expect(await storedCover(savedId(page))).toBe(up.publicId);
    const hero = page.getByRole('img', { name: 'שקשוקה' });
    await expect(hero).toBeVisible();
    expect(await hero.getAttribute('srcset')).toContain(up.publicId);
    // The original link of the photo is not stored: only the page's own link is (as before).
    expect(JSON.stringify(await adminGet(`families/${familyId}/recipes/${savedId(page)}`))).not.toContain('images.savta-recipes.co.il');
    expect(await destroyedIds()).not.toContain(up.publicId);
  });

  test('G4 + M3: unticking the box saves without a cover, and nothing was ever uploaded or destroyed; the editor\'s own photo field comes back', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, COVER_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await card(page).getByTestId('import-cover-include').uncheck();
    await expect(card(page)).toHaveAttribute('data-status', 'excluded');
    await expect(card(page).getByTestId('import-cover-state')).toHaveText('בלי תמונה ראשית מהייבוא.');
    await expect(page.getByTestId('cover-photo')).toBeVisible();
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    expect(await storedCover(savedId(page))).toBeNull();
    await expect(page.getByRole('img', { name: 'שקשוקה' })).toHaveCount(0);
    expect(coverUploads()).toHaveLength(0);
  });

  test('G4 + M3: "הסרה" replaces the card with one line and saves without a cover; nothing was uploaded', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, COVER_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await card(page).getByTestId('import-cover-remove').click();
    await expect(card(page)).toHaveCount(0);
    const note = page.getByTestId('import-cover-note');
    await expect(note).toContainText('הוסרה');
    await expect(note).toBeFocused(); // the button the focus was on is gone
    await expect(page.getByTestId('cover-photo')).toBeVisible();
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    expect(await storedCover(savedId(page))).toBeNull();
    expect(coverUploads()).toHaveLength(0);
  });

  test('G4: a photo that is gone, and an SVG: one muted line, no dialog, nothing of the upstream\'s words, and the recipe still saves', async ({ page, context }) => {
    test.setTimeout(120_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, COVER_OWNER);
    for (const name of ['shakshuka-gone-photo', 'shakshuka-svg-photo']) {
      await importLink(page, photoLink(name));
      await expect(page.getByTestId('import-cover-note')).toHaveText('לא הצלחנו להביא את התמונה');
      await expect(card(page)).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await page.content()).not.toContain('secret upstream');
      await expect(save(page)).toBeEnabled();
      await save(page).click();
      await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
      expect(await storedCover(savedId(page))).toBeNull();
    }
    expect(coverUploads()).toHaveLength(0);
  });

  test('G4 + M3: "אישור ושמירה" uploads the cover and waits for it, with the reason in a live region', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await context.route(CLOUDINARY_UPLOAD, async (route) => {
      await sleep(4000); // registered last, so it runs first and hands on to the fake
      await route.fallback();
    });
    await signIn(page, COVER_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await expect(save(page)).toBeEnabled();
    await expect(page.getByTestId('cover-upload-status')).toHaveText('');
    await save(page).click();
    await expect(card(page)).toHaveAttribute('data-status', 'uploading');
    // While it saves the button's own label is "שומרים…" (so it is not found by "אישור ושמירה בספר" until the save ends).
    await expect(page.getByRole('button', { name: 'שומרים…' })).toBeDisabled();
    await expect(page.getByTestId('cover-upload-status')).toHaveText('ממתינים להעלאת התמונה הראשית…');
    await expect(card(page).getByTestId('import-cover-state')).toHaveText('מעלים את התמונה…');
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible({ timeout: 30_000 });
    expect(await storedCover(savedId(page))).toBe(last(coverUploads()).publicId);
  });

  test('G4 + M3: a cover upload that fails at the save: nothing is saved, the card and the save bar say why; "ניסיון חוזר" uploads it again', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context, { failFirst: { cover: 1 } });
    await signIn(page, COVER_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    const before = await recipeCount(familyId);
    await save(page).click();
    await expect(card(page)).toHaveAttribute('data-status', 'failed', { timeout: 20_000 });
    await expect(card(page).getByTestId('import-cover-state')).toHaveText('העלאת התמונה נכשלה.');
    await expect(card(page).getByTestId('import-cover-preview')).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await expect(page.getByTestId('cover-upload-status')).toContainText('לא הועלתה');
    expect(await recipeCount(familyId)).toBe(before);
    await guardsAndAxe(page, 'review with a failed cover upload');
    await card(page).getByTestId('import-cover-retry').click();
    await expect(card(page)).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
    await expect(save(page)).toBeEnabled();
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    expect(await storedCover(savedId(page))).toBe(last(coverUploads()).publicId);
  });

  test('G4 + M3: a cover upload that fails at the save: "שמירה בלי תמונה" saves the recipe without it', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context, { failFirst: { cover: 1 } });
    // From here on the tests have their own owner (and family): the link imports before them used up this minute's AI budget (20 calls) of the first one.
    familyId = await createFamily(page, SCAN_COVER_OWNER, 'משפחת הצילומים');
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await save(page).click();
    await expect(card(page)).toHaveAttribute('data-status', 'failed', { timeout: 20_000 });
    await card(page).getByTestId('import-cover-save-without').click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible({ timeout: 20_000 });
    expect(await storedCover(savedId(page))).toBeNull();
    expect(coverUploads()).toHaveLength(0);
  });

  test('G4 + M3: a photo of their own wins: the box can\'t be ticked back, the import\'s photo is never uploaded, theirs is kept', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCAN_COVER_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    expect(coverUploads()).toHaveLength(0);
    await card(page).getByTestId('import-cover-include').uncheck();
    await page.getByTestId('cover-photo-gallery').setInputFiles(PHOTO);
    await expect(page.getByTestId('cover-photo').getByRole('img', { name: 'התמונה הראשית' })).toBeVisible();
    await expect(card(page).getByTestId('import-cover-include')).toBeDisabled();
    await expect(card(page).getByTestId('import-cover-state')).toHaveText('בחרתם תמונה משלכם, אז התמונה הזו לא תתווסף.');
    // The only cover at Cloudinary is the person's own.
    expect(coverUploads()).toHaveLength(1);
    const own = last(coverUploads()).publicId;
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    expect(await storedCover(savedId(page))).toBe(own);
    expect(coverUploads()).toHaveLength(1);
    expect(await destroyedIds()).not.toContain(own);
  });

  test('M3: leaving the import without saving leaves nothing at Cloudinary: the photo was only a local preview', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCAN_COVER_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    // (The log of destroyed images is shared with the other tests: scans of earlier imports are in it. Only covers matter here.)
    const destroyedBefore = await destroyedIds();
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
    await sleep(1000);
    expect(coverUploads()).toHaveLength(0);
    expect((await destroyedIds()).filter((id) => !destroyedBefore.includes(id) && id.includes('_cover_'))).toEqual([]);
  });

  test('M3: a shared link (`?shared_url=`) starts the import and loads the photo, but uploads nothing until a save', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCAN_COVER_OWNER);
    await page.goto(`/?shared_url=${encodeURIComponent(photoLink())}`);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await sleep(1000);
    expect(coverUploads()).toHaveLength(0);
    // Closing the tab here leaves no orphan: there is nothing to destroy.
    await page.goto('/#/');
    expect(coverUploads()).toHaveLength(0);
  });

  test('G5 + M3: a scanned page whose answer has a cover box: the box is cut from the ORIGINAL photo and shown; the cover goes up on save, beside the scan', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCAN_COVER_OWNER);
    await page.goto('/#/import');
    await page.getByTestId('images-input').setInputFiles(await dishPage());
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    // 1200×1600 original, box {x: .1, y: .2, w: .5, h: .3} → 600×480 (the 960×1280 AI copy would give 480×384).
    expect(await dims(page)).toEqual([600, 480]);
    // The page itself goes up as the scan beside the AI call (that is the scan archive, not the cover); the cover waits for the save.
    await expect.poll(() => uploads.map((u) => u.fields.tags)).toEqual(['scan']);
    await page.setViewportSize({ width: 390, height: 844 });
    await guardsAndAxe(page, 'review of a scan with the cover card @390');
    await page.setViewportSize({ width: 1280, height: 900 });
    expect(coverUploads()).toHaveLength(0);
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'עוגת השמרים של סבתא' })).toBeVisible();
    expect(uploads.map((u) => u.fields.tags).sort()).toEqual(['cover', 'scan']);
    const up = last(coverUploads());
    const meta = await sharp(up.file).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(['webp', 600, 480, undefined]);
    // What was cut out is the dish (the red rectangle), not the page around it.
    const inner = await sharp(up.file).extract({ left: 60, top: 48, width: 480, height: 384 }).stats();
    expect(inner.channels[0]?.mean).toBeGreaterThan(200);
    expect(inner.channels[2]?.mean).toBeLessThan(60);
    expect(await storedCover(savedId(page))).toBe(up.publicId);
  });

  test('G5: a photo and a PDF whose answers have no box show no card and no line; the editor keeps its own photo field', async ({ page, context }) => {
    test.setTimeout(120_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCAN_COVER_OWNER);
    await page.goto('/#/import');
    await page.getByTestId('images-input').setInputFiles(PHOTO);
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת השמרים של סבתא');
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByTestId('import-cover-note')).toHaveCount(0);
    await expect(page.getByTestId('cover-photo')).toBeVisible();
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
    await page.getByTestId('pdf-input').setInputFiles(makePdf("Grandma's honey cake: 3 cups flour, 1 cup honey"));
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('עוגת דבש מהחוברת');
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByTestId('import-cover-note')).toHaveCount(0);
    expect(coverUploads()).toHaveLength(0);
    await page.getByRole('button', { name: 'ביטול הייבוא' }).click();
  });

  /** Imports a reel with no recipe in its caption, then uploads a real 320×240 clip (VP8 WebM, recorded in the page from a canvas): ends on the review. */
  async function videoToReview(page: Page) {
    await page.goto('/#/import');
    const b64 = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      const rec = new MediaRecorder(canvas.captureStream(15), { mimeType: 'video/webm;codecs=vp8' });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
      rec.start();
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = `rgb(${20 + i * 8}, 140, 60)`;
        ctx.fillRect(0, 0, 320, 240);
        await new Promise((r) => setTimeout(r, 60));
      }
      rec.stop();
      await stopped;
      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    });
    await page.getByLabel(/הדביקו קישור/).fill('https://www.instagram.com/reel/C9xNoRecipe1/');
    await page.getByRole('button', { name: 'ייבוא', exact: true }).click();
    const needsVideo = page.getByRole('heading', { name: 'לא מצאנו מתכון בכיתוב' });
    const already = page.getByRole('heading', { name: 'המתכון כבר בספר. לפתוח אותו?' });
    await expect(needsVideo.or(already)).toBeVisible({ timeout: 30_000 });
    if (await already.isVisible()) await page.getByRole('button', { name: 'ייבוא בכל זאת' }).click(); // the same reel was saved by an earlier test
    await expect(needsVideo).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('video-input').setInputFiles({ name: 'reel.webm', mimeType: 'video/webm', buffer: Buffer.from(b64, 'base64') });
    await expect(page.getByRole('heading', REVIEW)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('שם המתכון')).toHaveValue('פסטה ברוטב עגבניות מהסרטון');
  }
  const VIDEO_TITLE = { level: 1, name: 'פסטה ברוטב עגבניות מהסרטון' } as const;

  test('G5 + M1: a video the person uploads gives a frame preview that stays on the device until they save; the video itself is never stored', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SCAN_COVER_OWNER);
    await videoToReview(page);
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    expect(await dims(page)).toEqual([320, 240]);
    await expect(card(page).getByTestId('import-cover-state')).toContainText('נשארת במכשיר עד שתשמרו');
    // The review stays open as long as the person likes: nothing of the frame is at Cloudinary yet, and "שמירה" does not wait for it.
    await expect(save(page)).toBeEnabled();
    await sleep(1500);
    expect(uploads).toHaveLength(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await guardsAndAxe(page, 'review of a video with the cover card @390');
    await page.setViewportSize({ width: 1280, height: 900 });
    expect(uploads).toHaveLength(0);
    await save(page).click();
    await expect(page.getByRole('heading', VIDEO_TITLE)).toBeVisible({ timeout: 20_000 });
    // Only now, and as the cover: a clean WebP.
    expect(uploads.map((u) => u.fields.tags)).toEqual(['cover']);
    const up = last(coverUploads());
    expect((await sharp(up.file).metadata()).format).toBe('webp');
    expect(await storedCover(savedId(page))).toBe(up.publicId);
    // Only the cover went up (no video, no scan): the clip never leaves the device except to be read.
    expect(uploads.map((u) => u.fields.tags)).toEqual(['cover']);
  });

  test('M1: unticking the box on a video frame means nothing of it ever goes up; the recipe saves without a cover', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    // Its own owner and family again (the video budget is 2 a minute per person).
    familyId = await createFamily(page, FRAME_OWNER, 'משפחת הסרטונים');
    await videoToReview(page);
    await expect(card(page)).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await card(page).getByTestId('import-cover-include').uncheck();
    await expect(card(page)).toHaveAttribute('data-status', 'excluded');
    await expect(page.getByTestId('cover-photo')).toBeVisible();
    await save(page).click();
    await expect(page.getByRole('heading', VIDEO_TITLE)).toBeVisible({ timeout: 20_000 });
    expect(await storedCover(savedId(page))).toBeNull();
    expect(uploads).toHaveLength(0);
  });

  test('M1: a frame whose upload fails on save: nothing is saved, the card offers a retry and "שמירה בלי תמונה"', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context, { failFirst: { cover: 1 } });
    await signIn(page, FRAME_OWNER);
    await videoToReview(page);
    const before = await recipeCount(familyId);
    await save(page).click();
    await expect(card(page)).toHaveAttribute('data-status', 'failed', { timeout: 20_000 });
    await expect(save(page)).toBeDisabled();
    expect(await recipeCount(familyId)).toBe(before);
    await card(page).getByTestId('import-cover-retry').click();
    await expect(card(page)).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
    await save(page).click();
    await expect(page.getByRole('heading', VIDEO_TITLE)).toBeVisible({ timeout: 20_000 });
    expect(await storedCover(savedId(page))).toBe(last(coverUploads()).publicId);
  });

  test('L2: unticking while the picture still loads is shown at once, and "שמירה" does not wait for the load', async ({ page, context }) => {
    test.setTimeout(90_000);
    uploads = await fakeCloudinary(context);
    // The Worker's image answer comes late, so the card is still "loading" when the box is unticked.
    await page.route('**/import/image', async (route) => {
      await sleep(4000);
      await route.fallback();
    });
    await signIn(page, FRAME_OWNER);
    await importLink(page, photoLink());
    await expect(card(page)).toHaveAttribute('data-status', 'loading');
    await expect(save(page)).toBeDisabled();
    await card(page).getByTestId('import-cover-include').uncheck();
    await expect(card(page).getByTestId('import-cover-include')).not.toBeChecked();
    await expect(card(page).getByTestId('import-cover-state')).toHaveText('בלי תמונה ראשית מהייבוא.');
    await expect(save(page)).toBeEnabled();
    await expect(card(page)).toHaveAttribute('data-status', 'excluded', { timeout: 20_000 });
    expect(coverUploads()).toHaveLength(0);
    await save(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'שקשוקה' })).toBeVisible();
    expect(await storedCover(savedId(page))).toBeNull();
  });
});

export type { Browser };
