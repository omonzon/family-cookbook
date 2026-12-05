import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { formatViolations } from '../src/layout-guards/format';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { makeBookPdf } from './support/make-pdf';
import { expect, test } from './support/csp';
import sharp from 'sharp';
import { destroyedIds, fakeCloudinary, type CapturedUpload } from './support/cloudinary';
import { adminDelete, adminFamilyIdOf, adminListOptions, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// IMPORT_PLAN Package F, cookbook PDFs: a PDF of more than 10 pages is read in windows of 6 pages through
// the local Worker and the fake AI (e2e/support/fake-external.mjs, "book scenario"). Every group of tests
// has its own owner, so the per-user AI limit (20 requests a minute) is never shared between them.
test.describe.configure({ mode: 'serial' });

const PLAN_OWNER = 'sefer.tokhnit@example.com';
/** The runs of F3 (the first owner reads books quickly; the second one waits out retries, so its calls are spread over minutes). */
const RUN_OWNER = 'sefer.sriqa@example.com';
const RETRY_OWNER = 'sefer.nisayon@example.com';
/** F5: the review of a book scan. */
const REVIEW_OWNER = 'sefer.bdika@example.com';
/** F6: saving the recipes of a book. */
const SAVE_OWNER = 'sefer.shmira@example.com';
/** F7: resuming a scan after a reload. */
const RESUME_OWNER = 'sefer.hemshech@example.com';
const SHOTS = process.env.BOOK_SHOTS;
const STUB = e2eOrigin(E2E_PORTS.fakeExternal);

test.beforeAll(async () => {
  await seedCreators([PLAN_OWNER, RUN_OWNER, RETRY_OWNER, REVIEW_OWNER, SAVE_OWNER, RESUME_OWNER]);
});

/** A stored recipe as the emulator holds one (for "already in the book"). */
function storedRecipe(title: string) {
  const now = new Date();
  return {
    title,
    story: '',
    fromPerson: '',
    servings: null,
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
    createdBy: 'uSeedBook00000000001',
    createdAt: now,
    updatedBy: 'uSeedBook00000000001',
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
  };
}

/** The screen across widths, light 100% and dark 150% (display prefs live in users/{uid}); the guards and axe run at each. */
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
    }
  }
  await adminMerge(`users/${uid}`, { theme: 'light', textScale: 100, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** Tells the fake AI which windows of a book fail: `{ 11: 2 }` = the next two calls for the window that starts at page 11 answer 503. */
async function failWindows(fail: Record<number, number>) {
  await fetch(`${STUB}/__book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fail }) });
}

/** The windows (first page of each) this page sends to the Worker, in the order it sends them. */
function windowStarts(page: Page): () => number[] {
  const starts: number[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'POST' || !/\/ai\/extract$/.test(new URL(r.url()).pathname)) return;
    const w = (r.postDataJSON() as { window?: { start: number } } | null)?.window;
    if (w) starts.push(w.start);
  });
  return () => starts;
}

/** Records screen wake lock use: the app asks for it when a run starts and gives it back when the run ends. */
async function spyOnWakeLock(page: Page) {
  await page.addInitScript(() => {
    const spy = { requested: 0, released: 0 };
    (window as unknown as { __wake: typeof spy }).__wake = spy;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          spy.requested++;
          return { release: async () => void spy.released++, addEventListener: () => {}, removeEventListener: () => {} };
        },
      },
    });
  });
}
const wakeLock = (page: Page) => page.evaluate(() => (window as unknown as { __wake: { requested: number; released: number } }).__wake);

/** Holds every AI call for `ms`, so a screen that shows the wait can be looked at. */
const slowAi = (page: Page, ms: number) =>
  page.route('**/ai/extract', async (route) => {
    await new Promise((r) => setTimeout(r, ms));
    await route.fallback();
  });

async function createFamily(page: Page, email: string, name: string): Promise<void> {
  await signIn(page, email);
  await page.getByLabel('שם המשפחה').fill(name);
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

async function guardsAndAxe(page: Page, label: string) {
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  expect(serious, label).toEqual([]);
}

/** Both phone and desktop widths, then back to a desktop size. */
async function guardsAt(page: Page, label: string) {
  for (const [w, h] of [
    [390, 844],
    [1280, 900],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await guardsAndAxe(page, `${label} @${w}px`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${label.replace(/\s+/g, '-')}-${w}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

const BOOK_NAME = 'ספר המתכונים של סבתא רחל.pdf';
/** What the fake AI's 24-page book comes to after the windows are merged, in page order (see the "cookbook scenario" of fake-external.mjs). */
const BOOK_TITLES = ['עוגת שוקולד', 'פשטידת תרד', 'מרק עדשים כתום', 'לחם שבת', 'קוסקוס ירקות', 'אורז צהוב', 'עוגיות חמאה', 'פשטידת תרד', 'סלט כרוב', 'ריבת תות'];
const pdfBuffer = (pages: number) => makeBookPdf(pages);

/** Picks a generated PDF in the import screen's PDF picker. */
async function pickPdf(page: Page, pages: number, name = BOOK_NAME) {
  await page.getByTestId('pdf-input').setInputFiles({ name, mimeType: 'application/pdf', buffer: pdfBuffer(pages) });
}

/** The page's own AI requests (the stub's log is shared with the other import tests). */
function countAiCalls(page: Page): () => number {
  let n = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/ai\/extract$/.test(new URL(r.url()).pathname)) n++;
  });
  return () => n;
}

// ---------------------------------------------------------------------------------------------
test.describe('F1: book detection, limits and the cost screen', () => {
  const plan = (page: Page) => page.getByTestId('book-plan');

  test('a 24-page PDF opens the book screen: the file, the pages, 5 calls, the time, who pays; nothing is sent yet', async ({ page }) => {
    test.setTimeout(90_000);
    await createFamily(page, PLAN_OWNER, 'משפחת הספרים');
    const calls = countAiCalls(page);
    await page.goto('/#/import');
    await pickPdf(page, 24);
    await expect(plan(page)).toBeVisible({ timeout: 30_000 });
    await expect(plan(page).getByRole('heading', { name: 'נמצא ספר מתכונים' })).toBeVisible();
    // Final review L1: the wait screen that had the focus is gone, so the heading takes it.
    await expect(plan(page).getByRole('heading', { name: 'נמצא ספר מתכונים' })).toBeFocused();
    await expect(page.getByTestId('book-file-name')).toHaveText(BOOK_NAME);
    await expect(plan(page)).toContainText('24 עמודים');
    await expect(page.getByTestId('book-calls')).toContainText('5');
    await expect(page.getByTestId('book-minutes')).toContainText('כ-3 דקות');
    await expect(plan(page)).toContainText('הסריקה משתמשת במכסה המשותפת של המשפחה');
    await expect(page.getByTestId('book-from')).toHaveValue('1');
    await expect(page.getByTestId('book-to')).toHaveValue('24');
    expect(calls()).toBe(0);
    await guardsAt(page, 'book plan screen');
  });

  test('the page-range fields change the number of calls; a wrong range is refused with a reason', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    await pickPdf(page, 24);
    await expect(plan(page)).toBeVisible({ timeout: 30_000 });
    const calls = page.getByTestId('book-calls');
    await page.getByTestId('book-to').fill('6');
    await expect(calls).toContainText('1');
    await page.getByTestId('book-to').fill('11');
    await expect(calls).toContainText('2');
    await page.getByTestId('book-from').fill('4');
    await page.getByTestId('book-to').fill('24');
    await expect(calls).toContainText('4'); // pages 4-24 are 21 pages: 4-9, 9-14, 14-19, 19-24
    const start = page.getByRole('button', { name: 'התחלת סריקה' });
    await expect(start).toBeEnabled();
    for (const [from, to] of [
      ['0', '10'],
      ['1', '25'],
      ['9', '3'],
      ['א', '10'],
    ] as const) {
      await page.getByTestId('book-from').fill(from);
      await page.getByTestId('book-to').fill(to);
      await expect(page.getByTestId('book-range-error')).toBeVisible();
      await expect(start).toBeDisabled();
    }
    await page.getByTestId('book-from').fill('2');
    await page.getByTestId('book-to').fill('3');
    await expect(page.getByTestId('book-range-error')).toHaveCount(0);
    await expect(start).toBeEnabled();
  });

  test('"ביטול" goes back to the start of the import; a 10-page PDF keeps the single flow, an 11-page one is a book', async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    await pickPdf(page, 11);
    await expect(plan(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('book-calls')).toContainText('2');
    await page.getByRole('button', { name: 'ביטול' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ייבוא מתכון' })).toBeVisible();
    await expect(page.getByTestId('pdf-input')).toBeAttached();
    // 10 pages: today's flow, one request, the review of the recipe the fake AI "found".
    const calls = countAiCalls(page);
    await pickPdf(page, 10, 'חוברת קטנה.pdf');
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 40_000 });
    expect(calls()).toBe(1);
    await expect(plan(page)).toHaveCount(0);
  });

  test('a 9-page PDF keeps the old flow too', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    const calls = countAiCalls(page);
    await pickPdf(page, 9, 'חוברת של תשעה עמודים.pdf');
    await expect(page.getByRole('heading', { level: 1, name: 'בדיקה ואישור' })).toBeVisible({ timeout: 40_000 });
    expect(calls()).toBe(1);
  });

  test('a 151-page PDF is refused: too long, with the way out', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    const calls = countAiCalls(page);
    await pickPdf(page, 151, 'אנציקלופדיה.pdf');
    await expect(page.getByRole('alert').filter({ hasText: 'הספר ארוך מדי (עד 150 עמודים). אפשר לפצל את הקובץ.' })).toBeVisible({ timeout: 30_000 });
    expect(calls()).toBe(0);
    await expect(plan(page)).toHaveCount(0);
  });

  test('a 150-page PDF is the largest book: 30 calls', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    await pickPdf(page, 150, 'ספר גדול.pdf');
    await expect(plan(page)).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('book-calls')).toContainText('30');
    await expect(page.getByTestId('book-minutes')).toContainText('כ-13 דקות');
  });

  test('a damaged file gets today\'s message; a file over 80 MB is refused before it is opened', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    const calls = countAiCalls(page);
    await page.getByTestId('pdf-input').setInputFiles({ name: 'שבור.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 this is not a pdf') });
    await expect(page.getByRole('alert').filter({ hasText: 'לא הצלחנו לפתוח את קובץ ה-PDF.' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'ייבוא אחר' }).click();
    // 81 MB: made in the page (Playwright's own upload buffer is limited to 50 MB).
    await page.getByTestId('pdf-input').evaluate((input: HTMLInputElement) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(81 * 1024 * 1024)], 'ענק.pdf', { type: 'application/pdf' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.getByRole('alert').filter({ hasText: 'קובץ ה-PDF גדול מדי (עד 80MB).' })).toBeVisible({ timeout: 30_000 });
    expect(calls()).toBe(0);
  });

  // Final review L7: a short PDF is opened once; over 25 MB it is refused right after the page count, with no AI call.
  test('a 5-page PDF over 25 MB is refused with the 25 MB message and no AI call; a 60 MB book is still a book', async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    const calls = countAiCalls(page);
    const padded = (pages: number) => [...pdfBuffer(pages)];
    // The pages are real; the file is padded after its end marker (readers ignore trailing bytes), made in the page (Playwright's own upload buffer is limited to 50 MB).
    const pick = (pages: number, mb: number) =>
      page.getByTestId('pdf-input').evaluate(
        (input: HTMLInputElement, [bytes, size, name]: [number[], number, string]) => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(bytes), new Uint8Array(size)], name, { type: 'application/pdf' }));
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        },
        [padded(pages), mb * 1024 * 1024, BOOK_NAME] as [number[], number, string],
      );
    await pick(5, 26);
    await expect(page.getByRole('alert').filter({ hasText: 'קובץ ה-PDF גדול מדי (עד 25MB).' })).toBeVisible({ timeout: 60_000 });
    expect(calls()).toBe(0);
    await page.getByRole('button', { name: 'ייבוא אחר' }).click();
    await pick(14, 60);
    await expect(page.getByTestId('book-plan')).toBeVisible({ timeout: 60_000 });
    expect(calls()).toBe(0);
  });

  test('a pasted PDF takes the same road: the book screen', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, PLAN_OWNER);
    await page.goto('/#/import');
    await expect(page.getByLabel(/הדביקו קישור/)).toBeVisible(); // the paste listener is on once the start screen is drawn
    await page.evaluate(
      ([bytes, name]) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes as number[])], name as string, { type: 'application/pdf' }));
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      [[...pdfBuffer(14)], BOOK_NAME] as const,
    );
    await expect(plan(page)).toBeVisible({ timeout: 30_000 });
    await expect(plan(page)).toContainText('14 עמודים');
  });
});

// ---------------------------------------------------------------------------------------------
test.describe('F3: reading the book window by window', () => {
  const start = (page: Page) => page.getByRole('button', { name: 'התחלת סריקה' });
  const review = (page: Page) => page.getByTestId('book-review');

  /** Opens a generated book on the import screen and starts the scan. */
  async function scan(page: Page, pages = 24) {
    await page.goto('/#/import');
    await pickPdf(page, pages);
    await expect(page.getByTestId('book-plan')).toBeVisible({ timeout: 30_000 });
    await start(page).click();
  }

  test('a 24-page book is read in 5 calls, in order; the screen shows the pages, a bar, the count and the time; the screen stays awake and is released', async ({ page }) => {
    test.setTimeout(120_000);
    await spyOnWakeLock(page);
    await createFamily(page, RUN_OWNER, 'משפחת הסריקה');
    await failWindows({});
    const starts = windowStarts(page);
    await slowAi(page, 1200);
    await scan(page);
    const progress = page.getByTestId('book-progress');
    await expect(progress).toBeVisible();
    await expect(page.getByTestId('book-window')).toContainText('עמודים 1–6 מתוך 24');
    await expect(progress.getByRole('progressbar')).toBeVisible();
    await expect(progress.getByRole('heading', { name: 'סורקים את הספר' })).toBeFocused(); // final review L1
    await expect(progress.getByRole('button', { name: 'עצירה' })).toBeVisible();
    await expect(progress).toContainText('השאירו את המסך פתוח');
    // The second window is shown while it is read; the count of recipes found grows.
    await expect(page.getByTestId('book-window')).toContainText('עמודים 6–11 מתוך 24', { timeout: 30_000 });
    await expect(page.getByTestId('book-found')).not.toContainText('נמצאו עד עכשיו 0 ');
    expect((await wakeLock(page)).requested).toBe(1);
    await guardsAt(page, 'book progress screen');
    await expect(review(page)).toBeVisible({ timeout: 60_000 });
    expect(starts()).toEqual([1, 6, 11, 16, 21]);
    await expect(page.getByTestId('book-failed')).toHaveCount(0);
    expect(await wakeLock(page)).toEqual({ requested: 1, released: 1 });
    // F4: twelve answers of five windows are ten recipes in page order (the lentil soup joined, the couscous seen twice kept once).
    await expect(review(page).getByRole('heading', { name: 'נמצאו 10 מתכונים בספר' })).toBeVisible();
    await expect(page.getByTestId('book-recipes').getByRole('listitem')).toHaveCount(10);
    await expect(page.getByTestId('book-row-title')).toHaveText(BOOK_TITLES);
  });

  test('"עצירה" stops after the call in hand and shows what was found; the pages not read are listed to read again', async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page, RUN_OWNER);
    await failWindows({});
    const starts = windowStarts(page);
    await slowAi(page, 2500);
    await scan(page);
    await expect(page.getByTestId('book-window')).toContainText('עמודים 1–6 מתוך 24');
    await expect.poll(() => starts().length).toBe(1); // the first call is out (held for 2.5 s)
    await page.getByRole('button', { name: 'עצירה' }).click();
    await expect(page.getByRole('button', { name: /עוצרים אחרי הקריאה הנוכחית/ })).toBeDisabled();
    await expect(review(page)).toBeVisible({ timeout: 30_000 });
    expect(starts()).toEqual([1]);
    await expect(review(page)).toContainText('עצרתם את הסריקה');
    await expect(page.getByTestId('book-recipes').getByRole('listitem')).toHaveCount(3);
    const failed = page.getByTestId('book-failed');
    await expect(failed.getByTestId('book-failed-range')).toHaveText(['עמודים 6–11', 'עמודים 11–16', 'עמודים 16–21', 'עמודים 21–24']);
    // "ניסיון חוזר" reads only those windows, in order, and the list empties.
    await page.unroute('**/ai/extract');
    await failed.getByRole('button', { name: 'ניסיון חוזר' }).click();
    await expect(page.getByTestId('book-progress')).toBeVisible();
    await expect(review(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('book-failed')).toHaveCount(0);
    expect(starts()).toEqual([1, 6, 11, 16, 21]);
  });

  test('a hard error (the session is over) ends the run and keeps what was found, with the reason', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page, RUN_OWNER);
    await failWindows({});
    const starts = windowStarts(page);
    let n = 0;
    await page.route('**/ai/extract', async (route) => {
      if (++n === 2) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthenticated', message: 'expired' } }) });
      return route.fallback();
    });
    await scan(page);
    await expect(review(page)).toBeVisible({ timeout: 60_000 });
    expect(starts()).toEqual([1, 6]);
    await expect(review(page).getByRole('alert')).toContainText('צריך להתחבר מחדש כדי לייבא.');
    await expect(page.getByTestId('book-recipes').getByRole('listitem')).toHaveCount(3);
    await expect(page.getByTestId('book-failed').getByTestId('book-failed-range')).toHaveText(['עמודים 6–11', 'עמודים 11–16', 'עמודים 16–21', 'עמודים 21–24']);
  });

  test('leaving the screen while a window is being read stops the run: no further call is made', async ({ page }) => {
    test.setTimeout(90_000);
    await spyOnWakeLock(page);
    await signIn(page, RUN_OWNER);
    await failWindows({});
    const starts = windowStarts(page);
    await slowAi(page, 3000);
    await scan(page);
    await expect(page.getByTestId('book-window')).toContainText('עמודים 1–6 מתוך 24');
    await expect.poll(() => starts().length).toBe(1); // the first call is out (held for 3 s)
    await page.goto('/#/');
    await expect(page.getByTestId('book-progress')).toHaveCount(0);
    await page.waitForTimeout(6000); // the call in hand answers; a run that went on would have sent the second window by now
    expect(starts()).toEqual([1]);
    expect((await wakeLock(page)).released).toBeGreaterThanOrEqual(1);
  });

  test('a window that fails twice with a 503 is read again after 5 s and 15 s and then works', async ({ page }) => {
    test.setTimeout(120_000);
    await createFamily(page, RETRY_OWNER, 'משפחת הניסיונות');
    await failWindows({ 11: 2 });
    const starts = windowStarts(page);
    await scan(page);
    await expect(page.getByTestId('book-window')).toContainText('ממתינים לפני ניסיון נוסף', { timeout: 60_000 });
    await expect(review(page)).toBeVisible({ timeout: 90_000 });
    expect(starts()).toEqual([1, 6, 11, 11, 11, 16, 21]);
    await expect(page.getByTestId('book-failed')).toHaveCount(0);
    expect(await (await fetch(`${STUB}/__book`)).json()).toMatchObject({ fail: { 11: 0 } });
  });

  test('a window that fails three times is listed with "ניסיון חוזר", the run goes on, and the retry reads just that window', async ({ page }) => {
    test.setTimeout(150_000);
    await signIn(page, RETRY_OWNER);
    await failWindows({ 11: 3 }); // three calls fail (each is a main request and its fallback), the fourth works
    const starts = windowStarts(page);
    await scan(page);
    await expect(review(page)).toBeVisible({ timeout: 120_000 });
    expect(starts()).toEqual([1, 6, 11, 11, 11, 16, 21]);
    const failed = page.getByTestId('book-failed');
    await expect(failed.getByTestId('book-failed-range')).toHaveText(['עמודים 11–16']);
    await expect(page.getByTestId('book-recipes').getByRole('listitem')).toHaveCount(8);
    await guardsAt(page, 'book result with a failed window');
    await failed.getByRole('button', { name: 'ניסיון חוזר' }).click();
    await expect(page.getByTestId('book-progress')).toBeVisible();
    await expect(review(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('book-failed')).toHaveCount(0);
    expect(starts()).toEqual([1, 6, 11, 11, 11, 16, 21, 11]);
    await expect(page.getByTestId('book-recipes').getByRole('listitem')).toHaveCount(10);
  });
});

// ---------------------------------------------------------------------------------------------
test.describe('F5: the review of a book scan', () => {
  let familyId = '';
  const row = (page: Page, title: string, pagesText?: string) =>
    page
      .getByTestId('book-row')
      .filter({ has: page.getByTestId('book-row-title').getByText(title, { exact: true }) })
      .filter(pagesText ? { hasText: pagesText } : {});
  const saveBtn = (page: Page) => page.getByTestId('book-save');

  /** Reads a generated book and waits for the review. */
  async function review(page: Page, pages = 24) {
    await page.goto('/#/import');
    await pickPdf(page, pages);
    await expect(page.getByTestId('book-plan')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'התחלת סריקה' }).click();
    await expect(page.getByTestId('book-review')).toBeVisible({ timeout: 90_000 });
  }

  test('the rows are in page order with their pages; the boxes start ticked except an incomplete recipe and one already in the book; the count follows the boxes', async ({ page }) => {
    test.setTimeout(150_000);
    await createFamily(page, REVIEW_OWNER, 'משפחת הבדיקה');
    familyId = await adminFamilyIdOf(REVIEW_OWNER);
    // A recipe of the book's own list with the same title as one of the scan (typed with another spacing): "כבר בספר".
    await adminSet(`families/${familyId}/recipes/rSeedBookCake00000001`, storedRecipe('עוגת  שוקולד'));
    await failWindows({});
    await review(page);
    await expect(page.getByTestId('book-review').getByRole('heading', { name: 'נמצאו 10 מתכונים בספר' })).toBeVisible();
    await expect(page.getByTestId('book-row-title')).toHaveText(BOOK_TITLES);
    const pageChips = ['עמ׳ 1–2', 'עמ׳ 3–4', 'עמ׳ 5–7', 'עמ׳ 8–9', 'עמ׳ 10–12', 'עמ׳ 13', 'עמ׳ 15–16', 'עמ׳ 17–18', 'עמ׳ 20', 'עמ׳ 22–23'];
    const rows = page.getByTestId('book-row');
    for (const [i, chip] of pageChips.entries()) await expect(rows.nth(i)).toContainText(chip);
    // The two recipes called "פשטידת תרד" are two rows on two pages.
    await expect(row(page, 'פשטידת תרד')).toHaveCount(2);
    // Chips: what needs a look.
    await expect(row(page, 'עוגת שוקולד')).toContainText('כבר בספר');
    await expect(row(page, 'סלט כרוב')).toContainText('חסרים שלבים');
    await expect(row(page, 'לחם שבת')).toContainText('בלי קטגוריה');
    await expect(row(page, 'עוגיות חמאה')).not.toContainText('בלי קטגוריה'); // the fake AI put it in the cakes course
    // Default boxes: 10 recipes, minus the one already in the book and the incomplete one.
    const boxes = rows.getByRole('checkbox');
    await expect(boxes).toHaveCount(10);
    const ticked = await boxes.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked));
    expect(ticked).toEqual([false, true, true, true, true, true, true, true, false, true]);
    await expect(saveBtn(page)).toHaveText('שמירת 8 מתכונים');
    await row(page, 'סלט כרוב').getByRole('checkbox').check();
    await expect(saveBtn(page)).toHaveText('שמירת 9 מתכונים');
    await row(page, 'אורז צהוב').getByRole('checkbox').uncheck();
    await row(page, 'לחם שבת').getByRole('checkbox').uncheck();
    await expect(saveBtn(page)).toHaveText('שמירת 7 מתכונים');
    await page.getByRole('button', { name: 'בחירת הכול' }).click();
    await expect(saveBtn(page)).toHaveText('שמירת 10 מתכונים');
    await page.getByRole('button', { name: 'ניקוי הבחירה' }).click();
    await expect(saveBtn(page)).toHaveText('שמירת 0 מתכונים');
    await expect(saveBtn(page)).toBeDisabled();
    await row(page, 'ריבת תות').getByRole('checkbox').check();
    await expect(saveBtn(page)).toHaveText('שמירת מתכון אחד');
  });

  test('thumbnails: the cover\'s crop where there is a box (the red dish), a small page where there is none; "פתיחה" shows the recipe with its original pages', async ({ page }) => {
    test.setTimeout(150_000);
    await signIn(page, REVIEW_OWNER);
    await review(page);
    // A recipe with a cover box: the thumbnail is the box cut from the page (all red: the test PDF draws the dish there).
    const thumb = (title: string) => row(page, title).locator('img').first();
    await expect(thumb('עוגת שוקולד')).toHaveJSProperty('complete', true, { timeout: 30_000 });
    const red = async (title: string) =>
      thumb(title).evaluate((img: HTMLImageElement) => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx?.drawImage(img, 0, 0);
        return Array.from(ctx?.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data ?? []).slice(0, 3);
      });
    for (const title of ['עוגת שוקולד', 'לחם שבת', 'ריבת תות']) {
      // A row draws its thumbnail only when it is near the screen (the AI notice above the list, M1, pushed the last rows further down).
      await row(page, title).scrollIntoViewIfNeeded();
      await expect.poll(async () => (await thumb(title).evaluate((i: HTMLImageElement) => i.naturalWidth)) > 0, { timeout: 30_000 }).toBe(true);
      const [r, g, b] = await red(title);
      expect([r, g, b].map((v) => (v ?? 0) > 150)).toEqual([true, false, false]);
    }
    // A recipe with no box gets a small render of its first page (white page, drawn text).
    await row(page, 'אורז צהוב').scrollIntoViewIfNeeded();
    await expect.poll(async () => (await thumb('אורז צהוב').evaluate((i: HTMLImageElement) => i.naturalWidth)) > 0, { timeout: 30_000 }).toBe(true);
    // The preview of the joined lentil soup: the joined steps, and its three pages (5 to 7) beside it.
    const soup = row(page, 'מרק עדשים כתום');
    await soup.getByRole('button', { name: 'פתיחה' }).click();
    const preview = soup.getByTestId('book-preview');
    await expect(preview).toBeVisible();
    await expect(preview.locator('ol > li')).toHaveText(['קוצצים את הבצל והגזר ומטגנים בסיר.', 'מוסיפים עדשים ומים ומבשלים 20 דקות.', 'טוחנים בבלנדר ומתבלים בכמון.', 'מגישים חם עם לימון.']);
    await expect(preview.locator('ul > li')).toHaveText([/עדשים כתומות/, /בצל/, /גזר/, /מלח/]);
    await expect(preview.getByRole('img')).toHaveCount(3);
    for (const n of [5, 6, 7]) {
      const img = preview.getByRole('img', { name: `עמוד ${n} מהספר` });
      await expect.poll(async () => (await img.evaluate((i: HTMLImageElement) => i.naturalWidth)) > 0, { timeout: 30_000 }).toBe(true);
    }
    // It is read-only: no field in it. Opening it did not change the box.
    await expect(preview.locator('input, textarea, select')).toHaveCount(0);
    await expect(soup.getByRole('checkbox')).toBeChecked();
    await expect(soup.getByRole('button', { name: 'סגירה' })).toHaveAttribute('aria-expanded', 'true');
    await soup.getByRole('button', { name: 'סגירה' }).click();
    await expect(soup.getByTestId('book-preview')).toHaveCount(0);
  });

  test('layout: every width, theme and text size passes the guards and axe, the bar does not cover the last row, no horizontal scroll', async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page, REVIEW_OWNER);
    await review(page);
    await expect(page.getByTestId('book-row-title')).toHaveCount(10);
    await page.getByTestId('book-row').first().getByRole('button', { name: 'פתיחה' }).click(); // the preview open: the tallest state
    await expect(page.getByTestId('book-preview')).toBeVisible();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), undefined, { timeout: 30_000 });
    await matrix(page, familyId, 'book review');
    // The bar is sticky at the bottom edge and, at the end of the page, sits after the last row.
    await page.setViewportSize({ width: 390, height: 844 });
    const last = page.getByTestId('book-row').last();
    await last.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const bar = page.locator('[data-save-bar]');
    const [barBox, lastBox] = await Promise.all([bar.boundingBox(), last.boundingBox()]);
    expect((lastBox?.y ?? 0) + (lastBox?.height ?? 0)).toBeLessThanOrEqual((barBox?.y ?? 0) + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('a 120-character title wraps at 390 px (no horizontal scroll); at 1280 px the rows are two columns', async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page, REVIEW_OWNER);
    await review(page, 33);
    await expect(page.getByTestId('book-row-title')).toHaveCount(7);
    expect(((await page.getByTestId('book-row-title').first().textContent()) ?? '').length).toBe(120);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await guardsAndAxe(page, 'book review with long titles @390');
    const [a, b] = await Promise.all([page.getByTestId('book-row').nth(0).boundingBox(), page.getByTestId('book-row').nth(1).boundingBox()]);
    expect(b?.y ?? 0).toBeGreaterThan((a?.y ?? 0) + (a?.height ?? 0) - 1); // one column on a phone
    await page.setViewportSize({ width: 1280, height: 900 });
    await guardsAndAxe(page, 'book review with long titles @1280');
    const [c, d] = await Promise.all([page.getByTestId('book-row').nth(0).boundingBox(), page.getByTestId('book-row').nth(1).boundingBox()]);
    expect(Math.abs((c?.y ?? 0) - (d?.y ?? 99999))).toBeLessThan(4); // side by side
    expect(Math.abs((c?.x ?? 0) - (d?.x ?? 0))).toBeGreaterThan(200);
  });
});

// ---------------------------------------------------------------------------------------------
test.describe('F6: saving the chosen recipes', () => {
  let familyId = '';
  let uploads: CapturedUpload[] = [];
  const REST = `http://127.0.0.1:${E2E_PORTS.firestore}/v1/projects/demo-my-family-cooks/databases/(default)/documents`;
  const row = (page: Page, title: string, pagesText?: string) =>
    page
      .getByTestId('book-row')
      .filter({ has: page.getByTestId('book-row-title').getByText(title, { exact: true }) })
      .filter(pagesText ? { hasText: pagesText } : {});
  const save = (page: Page) => page.getByTestId('book-save');
  const summary = (page: Page) => page.getByTestId('book-summary');

  interface Stored {
    id: string;
    title: string;
    coverImageId: string | null;
    author: string | null;
    kind: string;
    extractedFrom: string[];
    courseIds: string[];
    version: number;
    createdBy: string;
    importedBy: string | null;
  }
  /** The recipes of the family as the emulator holds them (admin read, REST types unwrapped). */
  async function stored(): Promise<Stored[]> {
    const res = await fetch(`${REST}/families/${familyId}/recipes?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
    const docs = ((await res.json()) as { documents?: { name: string; fields: Record<string, any> }[] }).documents ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
    return docs
      .filter((d) => d.fields.deletedAt?.nullValue !== undefined || d.fields.deletedAt === undefined)
      .map((d) => ({
        id: d.name.split('/').pop() ?? '',
        title: d.fields.title?.stringValue ?? '',
        coverImageId: d.fields.coverImageId?.stringValue ?? null,
        author: d.fields.source?.mapValue?.fields?.author?.stringValue ?? null,
        kind: d.fields.source?.mapValue?.fields?.kind?.stringValue ?? '',
        extractedFrom: (d.fields.source?.mapValue?.fields?.extractedFrom?.arrayValue?.values ?? []).map((v: { stringValue: string }) => v.stringValue),
        courseIds: (d.fields.courseIds?.arrayValue?.values ?? []).map((v: { stringValue: string }) => v.stringValue),
        version: Number(d.fields.version?.integerValue ?? 0),
        createdBy: d.fields.createdBy?.stringValue ?? '',
        importedBy: d.fields.source?.mapValue?.fields?.importedBy?.stringValue ?? null,
      }));
  }

  /** Reads the 24-page book, clears the boxes and ticks exactly `titlesToTick` (each as [title, pages text]). */
  async function reviewAndTick(page: Page, tick: [string, string][]) {
    await page.goto('/#/import');
    await pickPdf(page, 24);
    await expect(page.getByTestId('book-plan')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'התחלת סריקה' }).click();
    await expect(page.getByTestId('book-review')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId('book-row')).toHaveCount(10);
    await page.getByRole('button', { name: 'ניקוי הבחירה' }).click();
    for (const [title, pages] of tick) await row(page, title, pages).getByRole('checkbox').check();
    await expect(save(page)).toHaveText(tick.length === 1 ? 'שמירת מתכון אחד' : `שמירת ${tick.length} מתכונים`);
  }

  /** Holds Firestore's write stream and remembers the recipe ids it carries (to refuse one of them later). */
  async function holdWritesAndSeeIds(page: Page) {
    const seen: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    await page.route(/Firestore\/Write\/channel/, async (route) => {
      let body = route.request().postData() ?? '';
      try {
        body = decodeURIComponent(body);
      } catch {
        /* keep the raw text */
      }
      const ids = [...body.matchAll(/\/recipes\/([A-Za-z0-9]{20})/g)].map((m) => m[1] ?? '');
      // Only a request that carries recipe writes is held (the session's handshake and the other writes go through).
      if (ids.length === 0) return route.continue().catch(() => {});
      for (const id of ids) if (!seen.includes(id)) seen.push(id);
      await gate;
      await route.continue().catch(() => {});
    });
    return { seen, release };
  }

  test('F6: five of ten recipes are saved with their covers: the recipes are in the book with the right data, the summary says 5 saved and 5 skipped', async ({ page, context }) => {
    test.setTimeout(180_000);
    uploads = await fakeCloudinary(context);
    await createFamily(page, SAVE_OWNER, 'משפחת השמירה');
    familyId = await adminFamilyIdOf(SAVE_OWNER);
    const uid = await uidOf(page);
    await failWindows({});
    await reviewAndTick(page, [
      ['עוגת שוקולד', 'עמ׳ 1–2'],
      ['פשטידת תרד', 'עמ׳ 3–4'],
      ['מרק עדשים כתום', 'עמ׳ 5–7'],
      ['לחם שבת', 'עמ׳ 8–9'],
      ['ריבת תות', 'עמ׳ 22–23'],
    ]);
    await save(page).click();
    await expect(page.getByTestId('book-saving').or(summary(page))).toBeVisible();
    await expect(summary(page)).toBeVisible({ timeout: 60_000 });
    await expect(summary(page).getByRole('heading', { name: 'השמירה הסתיימה' })).toBeFocused();
    await expect(page.getByTestId('book-summary-saved')).toHaveText('נשמרו 5');
    await expect(summary(page)).toContainText('דולגו 5');
    await expect(summary(page)).not.toContainText('נכשלו');
    // The recipes are in the book, as new recipes (version 1, by this person) from a PDF source with the file and pages as the credit.
    const recipes = await stored();
    expect(recipes.map((r) => r.title).sort()).toEqual(['לחם שבת', 'מרק עדשים כתום', 'עוגת שוקולד', 'פשטידת תרד', 'ריבת תות']);
    for (const r of recipes) expect([r.kind, r.extractedFrom, r.version, r.createdBy, r.importedBy]).toEqual(['scan', ['pdf'], 1, uid, uid]);
    const by = (title: string) => recipes.find((r) => r.title === title);
    expect(by('עוגת שוקולד')?.author).toBe('ספר המתכונים של סבתא רחל, עמ׳ 1-2');
    expect(by('מרק עדשים כתום')?.author).toBe('ספר המתכונים של סבתא רחל, עמ׳ 5-7');
    // Options are mapped by id: the cake is in the family's "עוגות" course (looked up here, by label, only for the check).
    const cakes = (await adminListOptions(familyId, 'course')).find((o) => o.label === 'עוגות')?.id ?? '';
    expect(cakes).not.toBe('');
    expect(by('עוגת שוקולד')?.courseIds).toEqual([cakes]);
    expect(by('פשטידת תרד')?.courseIds).toEqual([]);
    // Covers: the three recipes with a box got one each (a crop of the page, WebP, the red dish); the others none.
    expect(recipes.filter((r) => r.coverImageId).map((r) => r.title).sort()).toEqual(['לחם שבת', 'עוגת שוקולד', 'ריבת תות']);
    const covers = uploads.filter((u) => u.fields.tags === 'cover');
    expect(covers).toHaveLength(3);
    for (const u of covers) {
      const meta = await sharp(u.file).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.exif).toBeUndefined();
      // The box is 50% x 30% of a 612x792 page: a landscape crop of about 1.29:1.
      expect((meta.width ?? 0) / (meta.height ?? 1)).toBeGreaterThan(1.1);
      expect((meta.width ?? 0) / (meta.height ?? 1)).toBeLessThan(1.5);
      const { dominant } = await sharp(u.file).stats();
      expect([dominant.r > 150, dominant.g < 100, dominant.b < 100]).toEqual([true, true, true]);
    }
    // (The log of destroyed images is shared with the tests of other projects running at the same time: only this family's count.)
    expect((await destroyedIds()).filter((id) => id.includes(familyId))).toEqual([]);
    // Final review L2: five recipes were skipped, so the rest of the scan is still reachable: "חזרה לרשימה" shows the review
    // again with the five saved ones marked (and not tickable); the kept windows stay on the device (the scan is not forgotten).
    await expect(summary(page).getByRole('link', { name: 'לספר' })).toBeVisible();
    await summary(page).getByRole('button', { name: 'חזרה לרשימה' }).click();
    await expect(page.getByTestId('book-review')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'נמצאו 10 מתכונים בספר' })).toBeFocused();
    await expect(page.getByTestId('book-row').filter({ hasText: 'נשמר בספר' })).toHaveCount(5);
    await expect(page.getByTestId('book-row').filter({ hasText: 'נשמר בספר' }).getByRole('checkbox').first()).toBeDisabled();
    await expect(save(page)).toBeDisabled(); // the others were cleared before the save: nothing is ticked
    // "לספר": the five recipes are on the home page.
    await page.goto('/#/');
    await expect(page.getByTestId('recipe-card')).toHaveCount(5);
  });

  test('F6: a refused write fails that recipe only; the summary says 4 saved and 1 failed, and "ניסיון חוזר לנכשלים" saves it with the same cover and without a second upload; a title already in the book and one repeated in the batch get " (2)"', async ({ page, context }) => {
    test.setTimeout(180_000);
    uploads = await fakeCloudinary(context);
    await signIn(page, SAVE_OWNER);
    await failWindows({});
    const before = (await stored()).length;
    expect(before).toBe(5);
    const coversBefore = uploads.length;
    const { seen, release } = await holdWritesAndSeeIds(page);
    // Five recipes, three of them with titles that collide: "עוגת שוקולד" is in the book from the test before,
    // and the second "פשטידת תרד" is the same title twice in this batch.
    await reviewAndTick(page, [
      ['עוגת שוקולד', 'עמ׳ 1–2'],
      ['פשטידת תרד', 'עמ׳ 3–4'],
      ['פשטידת תרד', 'עמ׳ 17–18'],
      ['קוסקוס ירקות', 'עמ׳ 10–12'],
      ['אורז צהוב', 'עמ׳ 13'],
    ]);
    await expect(row(page, 'עוגת שוקולד')).toContainText('כבר בספר');
    await save(page).click();
    // The first write is held at the stream: refuse it (a stand-in document with its id exists, so the create is an update and the rules say no).
    await expect.poll(() => seen.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    const refused = seen[0] ?? '';
    await adminSet(`families/${familyId}/recipes/${refused}`, { title: 'מישהו כבר שמר כאן', version: 1, deletedAt: new Date(), deletedBy: 'uSeedBookSave000001' });
    release();
    await expect(summary(page)).toBeVisible({ timeout: 90_000 });
    // The database's client may blame other writes of the same stream for the refusal: the summary goes by what the server holds.
    await expect(page.getByTestId('book-summary-saved')).toHaveText('נשמרו 4');
    await expect(page.getByTestId('book-summary-failed')).toHaveText('נכשלו 1');
    await expect(summary(page).getByRole('alert')).toContainText('הספר לא אישר');
    // The refused recipe is not in the book; every other one is, and the titles that collided have their suffix.
    const mid = await stored();
    expect(mid.some((r) => r.id === refused)).toBe(false);
    expect(mid.map((r) => r.title).sort()).toEqual(['אורז צהוב', 'לחם שבת', 'מרק עדשים כתום', 'עוגת שוקולד', 'פשטידת תרד', 'פשטידת תרד (2)', 'פשטידת תרד (3)', 'קוסקוס ירקות', 'ריבת תות']);
    const coversNow = uploads.length - coversBefore;
    // The stand-in is removed (someone fixed what was wrong), and the retry writes the failed recipe again, with the id it had.
    await adminDelete(`families/${familyId}/recipes/${refused}`);
    await page.waitForTimeout(1500);
    await summary(page).getByRole('button', { name: 'ניסיון חוזר לנכשלים' }).click();
    await expect(page.getByTestId('book-summary-saved')).toHaveText(/^נשמרו 5/, { timeout: 60_000 });
    await expect(summary(page)).not.toContainText('נכשלו');
    const after = await stored();
    expect(after).toHaveLength(before + 5);
    expect(after.some((r) => r.id === refused && r.version === 1)).toBe(true);
    // The book's own "עוגת שוקולד" is untouched; the new one beside it has the suffix.
    const t = after.map((r) => r.title);
    expect(t.filter((x) => x === 'עוגת שוקולד')).toHaveLength(1);
    expect(t).toContain('עוגת שוקולד (2)');
    // The retry did not upload the covers again, and nothing was destroyed.
    expect(uploads.length - coversBefore).toBe(coversNow);
    expect((await destroyedIds()).filter((id) => id.includes(familyId))).toEqual([]);
  });

  test('F6: "עצירה" midway leaves the rest unsaved, the summary says so, and "שמירת השאר" saves them', async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page, SAVE_OWNER);
    await failWindows({});
    const before = (await stored()).length;
    const { seen, release } = await holdWritesAndSeeIds(page);
    await reviewAndTick(page, [
      ['אורז צהוב', 'עמ׳ 13'],
      ['עוגיות חמאה', 'עמ׳ 15–16'],
      ['סלט כרוב', 'עמ׳ 20'],
      ['קוסקוס ירקות', 'עמ׳ 10–12'],
      ['לחם שבת', 'עמ׳ 8–9'],
      ['ריבת תות', 'עמ׳ 22–23'],
    ]);
    await save(page).click();
    await expect(page.getByTestId('book-saving')).toBeVisible();
    await expect(page.getByTestId('book-save-count')).toHaveText('נשמרו 0 מתוך 6');
    await expect.poll(() => seen.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    await page.getByRole('button', { name: 'עצירה' }).click();
    await expect(page.getByRole('button', { name: /עוצרים אחרי/ })).toBeDisabled();
    release();
    await expect(summary(page)).toBeVisible({ timeout: 60_000 });
    await expect(summary(page).getByRole('heading', { name: 'השמירה נעצרה' })).toBeVisible();
    const savedNow = Number(/נשמרו (\d+)/.exec((await page.getByTestId('book-summary-saved').textContent()) ?? '')?.[1]);
    expect(savedNow).toBeGreaterThanOrEqual(1);
    expect(savedNow).toBeLessThan(6);
    await expect(summary(page)).toContainText(`${6 - savedNow} לא נשמרו כי עצרתם`);
    expect((await stored()).length).toBe(before + savedNow);
    await summary(page).getByRole('button', { name: 'שמירת השאר' }).click();
    await expect(page.getByTestId('book-summary-saved')).toHaveText(/^נשמרו 6/, { timeout: 60_000 });
    expect((await stored()).length).toBe(before + 6);
    // Nothing was saved twice.
    const ids = (await stored()).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ---------------------------------------------------------------------------------------------
test.describe('F7: resuming a scan after a reload', () => {
  const OUT = path.resolve('test-results/import-book-fixtures');
  // A fresh start: files left by an earlier run have dates the app may have a scan for.
  test.beforeAll(() => rmSync(OUT, { recursive: true, force: true }));
  /** Real files on disk: their name, size and date are the same each time they are picked, which is what the scan is recognised by. */
  const book = (name: string, pages = 24) => {
    mkdirSync(OUT, { recursive: true });
    const file = path.join(OUT, name);
    // Written once: writing it again would change its date, and it would no longer be the same file to the app.
    if (!existsSync(file)) writeFileSync(file, makeBookPdf(pages));
    return file;
  };
  const offer = (page: Page) => page.getByTestId('book-resume');

  /** The records of the book scan database, as the page sees them (to look at what is kept on the device). */
  const keptRecords = (page: Page) =>
    page.evaluate(
      () =>
        new Promise<{ key: string; json: string }[]>((resolve) => {
          const open = indexedDB.open('cookbook-import-book');
          open.onerror = () => resolve([]);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains('windows')) return resolve([]);
            const all = db.transaction('windows').objectStore('windows').getAll();
            all.onsuccess = () => {
              db.close();
              resolve((all.result as { key: string }[]).map((r) => ({ key: r.key, json: JSON.stringify(r) })));
            };
          };
        }),
    );
  const databaseExists = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'cookbook-import-book'));

  test('3 of 5 windows are read, the page is reloaded, the same file is picked: "עמודים 1–16" is offered and "המשך" reads only the 2 left', async ({ page }) => {
    test.setTimeout(180_000);
    const file = book('ספר-להמשך.pdf');
    await createFamily(page, RESUME_OWNER, 'משפחת ההמשך');
    await failWindows({});
    const first = windowStarts(page);
    await slowAi(page, 2500);
    await page.goto('/#/import');
    await page.getByTestId('pdf-input').setInputFiles(file);
    await expect(page.getByTestId('book-plan')).toBeVisible({ timeout: 30_000 });
    await expect(offer(page)).toHaveCount(0); // a first scan: nothing to resume
    await page.getByRole('button', { name: 'התחלת סריקה' }).click();
    await expect.poll(() => first().length, { timeout: 60_000 }).toBe(3);
    await page.getByRole('button', { name: 'עצירה' }).click(); // stops after the third call
    await expect(page.getByTestId('book-review')).toBeVisible({ timeout: 30_000 });
    expect(first()).toEqual([1, 6, 11]);
    await page.waitForTimeout(500);
    // What is kept is text, and only the three finished windows.
    const records = await keptRecords(page);
    expect(records.map((r) => r.key.split(':').pop()).sort()).toEqual(['1', '11', '6']);
    for (const r of records) {
      expect(r.json).not.toMatch(/data:image|base64|AAAA|webp|blob:/i);
      expect(r.json.length).toBeLessThan(20_000);
    }
    expect(records.map((r) => r.json).join('')).toContain('עוגת שוקולד');

    // A reload loses the page and its memory, not the three windows.
    await page.reload();
    await page.goto('/#/import');
    const again = windowStarts(page);
    await page.getByTestId('pdf-input').setInputFiles(file);
    await expect(offer(page)).toBeVisible({ timeout: 30_000 });
    await expect(offer(page)).toContainText('נמצאה סריקה קודמת של עמודים 1–16. להמשיך משם?');
    await guardsAt(page, 'book plan with the offer to resume');
    await offer(page).getByRole('button', { name: 'המשך' }).click();
    await expect(page.getByTestId('book-review')).toBeVisible({ timeout: 90_000 });
    expect(again()).toEqual([16, 21]); // only the two windows that were left
    await expect(page.getByTestId('book-failed')).toHaveCount(0);
    // The three kept windows and the two new ones make the same list as one scan would.
    await expect(page.getByTestId('book-row-title')).toHaveText(BOOK_TITLES);
    await expect.poll(async () => (await keptRecords(page)).length).toBe(5);
  });

  test('"להתחיל מחדש" forgets the earlier scan; another file (another name) is not offered it', async ({ page }) => {
    test.setTimeout(120_000);
    const file = book('ספר-להמשך.pdf'); // the same name, size and date as in the first test: the same file
    await signIn(page, RESUME_OWNER);
    await failWindows({});
    // (Every test has a browser of its own, with its own device storage: this one reads the whole book first.)
    await page.goto('/#/import');
    await page.getByTestId('pdf-input').setInputFiles(file);
    await page.getByRole('button', { name: 'התחלת סריקה' }).click();
    await expect(page.getByTestId('book-review')).toBeVisible({ timeout: 90_000 });
    await expect.poll(async () => (await keptRecords(page)).length).toBe(5);
    await page.reload();
    await page.goto('/#/import');
    await page.getByTestId('pdf-input').setInputFiles(file);
    await expect(offer(page)).toContainText('עמודים 1–24');
    await page.getByRole('button', { name: 'ביטול' }).click();
    // Another file of the same pages: not this scan, so no offer.
    await page.getByTestId('pdf-input').setInputFiles(book('ספר-אחר.pdf'));
    await expect(page.getByTestId('book-plan')).toBeVisible({ timeout: 30_000 });
    await expect(offer(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'ביטול' }).click();
    // Back to the first one: "להתחיל מחדש" removes what was kept, the offer goes, and so do its windows.
    await page.getByTestId('pdf-input').setInputFiles(file);
    await expect(offer(page)).toBeVisible();
    await offer(page).getByRole('button', { name: 'להתחיל מחדש' }).click();
    await expect(offer(page)).toHaveCount(0);
    await expect.poll(async () => (await keptRecords(page)).length).toBe(0);
  });

  test('signing out deletes the database, so the next person on the device finds nothing', async ({ page }) => {
    test.setTimeout(120_000);
    const file = book('ספר-להמשך.pdf');
    await signIn(page, RESUME_OWNER);
    await failWindows({});
    await page.goto('/#/import');
    await page.getByTestId('pdf-input').setInputFiles(file);
    await page.getByRole('button', { name: 'התחלת סריקה' }).click();
    await expect(page.getByTestId('book-review')).toBeVisible({ timeout: 90_000 });
    await page.waitForTimeout(500);
    expect(await databaseExists(page)).toBe(true);
    await page.getByRole('button', { name: 'הגדרות' }).click();
    await page.getByRole('button', { name: 'התנתקות' }).click();
    await expect(page.getByRole('button', { name: 'הגדרות' })).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => databaseExists(page), { timeout: 10_000 }).toBe(false);
  });
});
