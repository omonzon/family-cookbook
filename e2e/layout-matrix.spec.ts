import AxeBuilder from '@axe-core/playwright';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { TEMPLATE_IDS } from '../src/model/layout';
import { fakeCloudinary } from './support/cloudinary';
import { runGuards } from './support/guards';

// PLAN.md §13א features 4–5: every template × light/dark × 360/768/1440 × 100/150% with the
// extreme fixture (layout-matrix.setup.ts), seeded random block orders, print on A4, and a
// screenshot baseline per template. Each theme × size is a member whose profile stores it.
const DIR = path.resolve('test-results/.matrix');
const ids = (): Record<string, string> => JSON.parse(readFileSync(path.join(DIR, 'layout-ids.json'), 'utf8')) as Record<string, string>;
const state = (theme: string, size: number) => path.join(DIR, `state-${theme}-${size}.json`);
const WIDTHS = [360, 768, 1440] as const;
const THEMES = ['light', 'dark'] as const;
const SIZES = [100, 150] as const;
/** A4 minus 12 mm margins at 96 dpi. */
const A4 = { width: 703, height: 1031 };

async function open(page: Page, id: string) {
  await fakeCloudinary(page.context());
  await page.goto(`/#/recipe/${id}`);
  await expect(page.locator('[data-recipe-page]')).toBeVisible();
  // Photos are lazy and these pages are very long: load them all, then measure from the top.
  await page.evaluate(() => {
    for (const img of Array.from(document.images)) img.loading = 'eager';
    window.scrollTo(0, document.body.scrollHeight);
  });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function check(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} (${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(', ')})`);
  expect(serious, label).toEqual([]);
}

for (const theme of THEMES) {
  for (const size of SIZES) {
    test.describe(`${theme} ${size}%`, () => {
      test.use({ storageState: state(theme, size) });
      for (const t of TEMPLATE_IDS) {
        for (const width of WIDTHS) {
          test(`${t} @${width}px ${theme} ${size}%`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme: theme });
            await open(page, ids()[t] ?? '');
            await expect(page.locator('[data-recipe-page]')).toHaveAttribute('data-template', t);
            // 150% text never squeezes two columns into a tablet; wide screens get the template's two.
            const cols = await page.locator('[data-columns]').getAttribute('data-columns');
            if (width === 360 || (width === 768 && size === 150)) expect(cols).toBe('1');
            if (width === 1440 && size === 100) expect(cols).toBe('2');
            await check(page, `${t} ${width} ${theme} ${size}`);
          });
        }
      }
    });
  }
}

test.describe('seeded random block orders', () => {
  test.use({ storageState: state('light', 100) });
  for (const seed of [1, 2, 3]) {
    for (const width of [360, 1440]) {
      test(`seed ${seed} @${width}px`, async ({ page }) => {
        const key = Object.keys(ids()).find((k) => k.startsWith(`seed-${seed}-`)) ?? '';
        await page.setViewportSize({ width, height: 900 });
        await open(page, ids()[key] ?? '');
        await check(page, `${key} (reproduce: mulberry32 seed ${seed}) @${width}`);
      });
    }
  }
});

test.describe('print on A4', () => {
  test.use({ storageState: state('light', 100) });
  for (const t of TEMPLATE_IDS) {
    test(`${t}: photos kept whole, no orphan headings, no app chrome`, async ({ page }) => {
      await page.setViewportSize(A4);
      await open(page, ids()[t] ?? '');
      await page.emulateMedia({ media: 'print' });
      await expect(page.getByRole('banner')).toBeHidden();
      const report = await runGuards(page, { print: { pageHeightPx: A4.height } });
      expect(report.violations, formatViolations(report.violations)).toEqual([]);
      const pdf = await page.pdf({ format: 'A4', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
      expect(pdf.byteLength).toBeGreaterThan(20_000);
    });
  }
});

test.describe('screenshot baseline per template', () => {
  test.use({ storageState: state('light', 100) });
  for (const t of TEMPLATE_IDS) {
    test(`${t} @1440px`, async ({ page }, info) => {
      // Baselines are per platform; CI (Linux) skips until its own are recorded with --update-snapshots.
      test.skip(!!process.env.CI && !existsSync(info.snapshotPath(`template-${t}.png`)), 'no baseline for this platform yet');
      await page.setViewportSize({ width: 1440, height: 1000 });
      await open(page, ids()[t] ?? '');
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`template-${t}.png`, { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.01 });
    });
  }
});
