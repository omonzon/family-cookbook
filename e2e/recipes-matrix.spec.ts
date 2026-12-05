import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { runGuards } from './support/guards';

// PLAN.md §13א feature 5 on every Phase 2 page, with the extreme fixture from
// recipes-matrix.setup.ts: widths × light/dark × text sizes (the same matrix as the demo pages).
const DIR = path.resolve('test-results/.matrix');
const WIDTHS = [360, 390, 768, 1024, 1440] as const;
const THEMES = ['light', 'dark'] as const;
const TEXT_SIZES = [87.5, 100, 150] as const;

interface Ids {
  familyId: string;
  live: string;
  trashed: string;
}
const ids = (): Ids => JSON.parse(readFileSync(path.join(DIR, 'ids.json'), 'utf8')) as Ids;

const PAGES: { name: string; path: (i: Ids) => string; ready: (p: Page) => Promise<void> }[] = [
  { name: 'home', path: () => '/#/', ready: (p) => expect(p.getByTestId('recipe-card').first()).toBeVisible() },
  {
    name: 'home+filters',
    path: () => '/#/',
    ready: async (p) => {
      await p.getByText('סינון', { exact: true }).click();
      await expect(p.getByRole('button', { name: 'ארוחת בוקר' })).toBeVisible();
    },
  },
  { name: 'recipe', path: (i) => `/#/recipe/${i.live}`, ready: (p) => expect(p.getByRole('heading', { name: 'אופן ההכנה' })).toBeVisible() },
  { name: 'editor', path: (i) => `/#/recipe/${i.live}/edit`, ready: (p) => expect(p.getByRole('heading', { level: 1, name: 'עריכת מתכון' })).toBeVisible() },
  { name: 'categories', path: () => '/#/categories', ready: (p) => expect(p.getByTestId('option-row').first()).toBeVisible() },
  { name: 'trash', path: () => '/#/trash', ready: (p) => expect(p.getByTestId('trash-row').first()).toBeVisible() },
  // Phase 4: cook mode with the extreme fixture (60 steps, 100 ingredients), calculators, Shabbat.
  { name: 'cook', path: (i) => `/#/recipe/${i.live}/cook`, ready: (p) => expect(p.getByTestId('cook-step-text')).toBeVisible() },
  { name: 'calculators', path: () => '/#/calculators', ready: (p) => expect(p.getByRole('heading', { level: 1, name: 'מחשבונים למטבח' })).toBeVisible() },
  { name: 'shabbat', path: () => '/#/shabbat', ready: (p) => expect(p.getByRole('heading', { level: 1, name: 'תפריט לשבת' })).toBeVisible() },
];

for (const theme of THEMES) {
  for (const size of TEXT_SIZES) {
    // A member whose profile stores this theme and size (see recipes-matrix.setup.ts).
    test.describe(`${theme} ${size}%`, () => {
      test.use({ storageState: path.join(DIR, `state-${theme}-${size}.json`) });
      for (const pg of PAGES) {
        for (const width of WIDTHS) {
        test(`${pg.name} @${width}px ${theme} ${size}%`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme: theme });
          await page.goto(pg.path(ids()));
          await pg.ready(page);
          const applied = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, fontSize: document.documentElement.style.fontSize }));
          expect(applied).toEqual({ theme, fontSize: `${size}%` });

          const report = await runGuards(page);
          expect(report.violations, formatViolations(report.violations)).toEqual([]);
          const axe = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .options({ preload: false })
            .analyze();
          const serious = axe.violations
            .filter((v) => v.impact === 'serious' || v.impact === 'critical')
            .map((v) => `${v.id}: ${v.help} (${v.nodes.slice(0, 5).map((n) => n.target.join(' ')).join(', ')})`);
          expect(serious).toEqual([]);
        });
        }
      }
    });
  }
}
