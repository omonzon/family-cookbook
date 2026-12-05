import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { GuardOptions, GuardReport } from '../../src/layout-guards';
import { GUARDS_BUNDLE_PATH } from './paths';

declare global {
  interface Window {
    LayoutGuards?: typeof import('../../src/layout-guards');
  }
}

let bundle: string | undefined;

export async function runGuards(page: Page, options: GuardOptions = {}): Promise<GuardReport> {
  if (!(await page.evaluate(() => Boolean(window.LayoutGuards)))) {
    // evaluate(), not addScriptTag(): an injected inline <script> is (rightly) blocked by the app's CSP.
    bundle ??= `${readFileSync(GUARDS_BUNDLE_PATH, 'utf8')}\n;window.LayoutGuards = LayoutGuards;`;
    await page.evaluate(bundle);
  }
  return page.evaluate(async (opts) => {
    const g = window.LayoutGuards;
    if (!g) throw new Error('layout-guards bundle did not load');
    await g.waitForLayoutReady();
    return g.runLayoutGuards(opts);
  }, options);
}
