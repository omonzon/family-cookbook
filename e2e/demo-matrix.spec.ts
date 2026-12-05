import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { runGuards } from './support/guards';

// PLAN.md §13א feature 5 matrix: widths × light/dark × text sizes, on every public page.
// Signed-in pages get the same checks in family.spec.ts.
const WIDTHS = [360, 390, 768, 1024, 1440] as const;
const THEMES = ['light', 'dark'] as const;
const TEXT_SIZES = [87.5, 100, 150] as const;

interface DemoPage {
  name: string;
  path: string;
  /** Text of the page's h1, so checks never run on the loading state. */
  ready: string | RegExp;
  /** Extra UI state to put the page in before checking. */
  prepare?: (page: Page) => Promise<void>;
}

const PAGES: DemoPage[] = [
  { name: 'signin', path: '/', ready: 'כניסה לספר המתכונים' },
  { name: 'demo', path: '/#/demo', ready: 'ספר לדוגמה' },
  {
    name: 'demo+settings',
    path: '/#/demo',
    ready: 'ספר לדוגמה',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'תצוגה' }).click();
      await expect(page.getByRole('region', { name: 'הגדרות תצוגה' })).toBeVisible();
    },
  },
  // Phase 8a: the new public legal documents (the version/update panel is in demo+settings).
  { name: 'terms', path: '/#/terms', ready: 'תנאי שימוש' },
  { name: 'ai-info', path: '/#/ai', ready: 'הבינה המלאכותית באתר' },
  // The help page, with the iPhone-shortcut section open (it holds a web address inside Hebrew text).
  {
    name: 'help',
    path: '/#/help',
    ready: 'עזרה',
    prepare: async (page) => {
      await page.getByRole('heading', { name: 'ייבוא ישירות מאינסטגרם באייפון' }).click();
      await expect(page.locator('#help-import-iphone li').first()).toBeVisible();
    },
  },
  { name: 'recipe', path: '/#/demo/recipe/r_7fK2mQ9xLp', ready: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה' },
  { name: 'recipe-long-title-no-image', path: '/#/demo/recipe/r_Xy9Zw8Vu7T', ready: /^מרק עוף צלול/ },
];

async function open(page: Page, demo: DemoPage, width: number, theme: string, size: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: theme === 'dark' ? 'dark' : 'light' });
  await page.addInitScript(
    ([t, s]) => {
      localStorage.setItem('cookbook.theme', t);
      localStorage.setItem('cookbook.textSize', s);
    },
    [theme, String(size)] as const,
  );
  await page.goto(demo.path);
  await expect(page.getByRole('heading', { level: 1, name: demo.ready })).toBeVisible();
  await demo.prepare?.(page);
}

for (const demo of PAGES) {
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      for (const size of TEXT_SIZES) {
        test(`${demo.name} @${width}px ${theme} ${size}%`, async ({ page }) => {
          await open(page, demo, width, theme, size);

          // the persisted prefs really applied
          const applied = await page.evaluate(() => ({
            theme: document.documentElement.dataset.theme,
            fontSize: document.documentElement.style.fontSize,
            dir: document.documentElement.dir,
            lang: document.documentElement.lang,
          }));
          expect(applied).toEqual({ theme, fontSize: `${size}%`, dir: 'rtl', lang: 'he' });

          const report = await runGuards(page);
          expect(report.violations, formatViolations(report.violations)).toEqual([]);
          expect(report.checked.boxes).toBeGreaterThan(5);

          const axe = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .options({ preload: false }) // no XHR re-fetch of cross-origin stylesheets (the CSP blocks it); the fonts are self-hosted since UX D3
            .analyze();
          const serious = axe.violations
            .filter((v) => v.impact === 'serious' || v.impact === 'critical')
            .map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`);
          expect(serious).toEqual([]);
        });
      }
    }
  }
}

test('theme switcher and text-size control persist across reloads', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: 'תצוגה' }).click();
  await page.getByRole('radio', { name: 'כהה' }).check({ force: true });
  await page.getByRole('button', { name: 'הגדלת הטקסט' }).click();
  await page.getByRole('button', { name: 'הגדלת הטקסט' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveCSS('font-size', '20px'); // 125% of 16px

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveCSS('font-size', '20px');

  await page.getByRole('button', { name: 'תצוגה' }).click();
  await page.getByRole('radio', { name: 'לפי המכשיר' }).check({ force: true });
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  // the step buttons clamp at 150% and disable themselves
  for (let i = 0; i < 5; i++) {
    const plus = page.getByRole('button', { name: 'הגדלת הטקסט' });
    if (await plus.isDisabled()) break;
    await plus.click();
  }
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  await expect(page.getByRole('button', { name: 'הגדלת הטקסט' })).toBeDisabled();
});

test('fractional quantities keep their visual order in RTL (1½, not ½1)', async ({ page }) => {
  await page.goto('/#/demo/recipe/r_7fK2mQ9xLp');
  const qty = page.locator('[data-qty]').filter({ hasText: '1½' }).first();
  await expect(qty).toBeVisible();
  // Read the glyphs left-to-right as rendered on screen.
  const visual = await qty.evaluate((el) => {
    const node = el.firstChild;
    if (!node?.textContent) return '';
    return [...node.textContent]
      .map((c, i) => {
        const r = document.createRange();
        r.setStart(node, i);
        r.setEnd(node, i + 1);
        return { c, x: r.getBoundingClientRect().left };
      })
      .sort((a, b) => a.x - b.x)
      .map((g) => g.c)
      .join('');
  });
  expect(visual).toBe('1½');
});

test('unknown recipe id shows a friendly message, not a crash', async ({ page }) => {
  await page.goto('/#/demo/recipe/r_doesNotExist');
  await expect(page.getByText('המתכון לא נמצא')).toBeVisible();
});
