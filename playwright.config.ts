import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from './scripts/e2e-ports.mjs';

// The Hosting emulator, so the firebase.json headers (CSP included) apply in every e2e run.
// Every e2e server uses its own port (scripts/e2e-ports.mjs), never the Firebase defaults.
const BASE_URL = e2eOrigin(E2E_PORTS.hosting);
const WINDOWS = process.platform === 'win32';
/**
 * CI shows every server's output, so a server that dies on start says why (stdout is hidden by
 * default). Servers stop with SIGINT and time to clean up: a plain kill leaves the Firebase CLI's
 * Java emulators running, and the next `playwright test` step then finds their ports taken
 * (Linux CI runs several steps in a row; on Windows the signal is ignored).
 */
const SERVER_LOGS = {
  gracefulShutdown: { signal: 'SIGINT', timeout: 20_000 },
  ...(process.env.CI ? ({ stdout: 'pipe', stderr: 'pipe' } as const) : {}),
} as const;
/** The emulator build reads these (src/firebase/app.ts, src/images/config.ts). */
const BUILD_ENV = {
  VITE_AUTH_EMULATOR_PORT: String(E2E_PORTS.auth),
  VITE_FIRESTORE_EMULATOR_PORT: String(E2E_PORTS.firestore),
  VITE_WORKER_URL: e2eOrigin(E2E_PORTS.worker),
};
/**
 * S6: the Worker's daily AI caps live in a Durable Object, which `wrangler dev` stores on disk. Each
 * run keeps that state in a fresh folder, so a second run on the same day starts from 0 (the old
 * in-memory counter did too) and never inherits the first run's counts.
 */
const WRANGLER_STATE = join(tmpdir(), `cookbook-e2e-wrangler-${process.pid}-${Date.now()}`);

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/support/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // A private repo's runner has 2 vCPUs, so the default would be one worker (the signed-in suite
  // then outruns the job limit); the tests are I/O-bound and run fully parallel locally.
  workers: process.env.CI ? 2 : undefined,
  // The editor matrix takes ~25 s per test on a 2-vCPU runner; give CI headroom over the 30 s default.
  timeout: process.env.CI ? 60_000 : 30_000,
  // `list` shows progress in the CI log (the github reporter only prints at the end).
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE_URL,
    locale: 'he-IL',
    trace: 'retain-on-failure',
    // Service workers would answer requests before Playwright's routes; only pwa.spec allows them.
    serviceWorkers: 'block',
  },
  projects: [
    // Library tests against deliberately broken fixtures (no server needed).
    { name: 'layout-guards-lib', testMatch: /layout-guards\.spec\.ts/ },
    // Public pages: layout guards + axe across the width × theme × text-size matrix; served headers.
    { name: 'app', testMatch: /(demo-matrix|csp|help|auto-update)\.spec\.ts/ },
    // Signed-in flows against the Auth + Firestore emulators.
    { name: 'emulator', testMatch: /family\.spec\.ts/ },
    // Phase 2 flows; after the Phase 1 file, which resets the emulators when it starts.
    { name: 'recipes', testMatch: /recipes\.spec\.ts/, dependencies: ['emulator'] },
    // Phase 2 pages across the matrix, signed in once with the extreme fixture.
    { name: 'recipes-matrix-setup', testMatch: /recipes-matrix\.setup\.ts/, dependencies: ['recipes'] },
    { name: 'recipes-matrix', testMatch: /recipes-matrix\.spec\.ts/, dependencies: ['recipes-matrix-setup'] },
    // Phase 3 photos through the local Worker and a fake Cloudinary.
    { name: 'photos', testMatch: /photos\.spec\.ts/, dependencies: ['recipes'] },
    // Phase 4: service worker, offline reload, manifest.
    { name: 'pwa', testMatch: /pwa\.spec\.ts/, dependencies: ['recipes'] },
    { name: 'phase4', testMatch: /phase4\.spec\.ts/, dependencies: ['recipes'] },
    // Phase 4b: the page editor, and every template across the matrix with the extreme fixture.
    { name: 'page-editor', testMatch: /page-editor\.spec\.ts/, dependencies: ['recipes'] },
    // Phase 5: AI import through the local Worker, with Gemini, oEmbed and recipe sites faked.
    // Package F (cookbook PDFs) is in import-book.spec.ts, in this same project.
    { name: 'import', testMatch: /import(-book)?\.spec\.ts/, dependencies: ['recipes'] },
    // Phase 6: the AI advisor (stub Gemini) and shopping lists (two browsers, offline); the owner's
    // "עדכון כל המתכונים" (bulk-update.spec.ts, its own family) is part of the advisor.
    { name: 'phase6', testMatch: /(phase6|bulk-update)\.spec\.ts/, dependencies: ['recipes'] },
    // The shopping list's price card: public price files faked on the GitHub Pages origin, geolocation, a viewer.
    { name: 'prices', testMatch: /prices\.spec\.ts/, dependencies: ['recipes'] },
    // Recipe ratings ("מדדים"): badges, health lights, clarity, filters, the backfill and the editor override (stub Gemini).
    { name: 'ratings', testMatch: /ratings\.spec\.ts/, dependencies: ['recipes'] },
    // "שאל על המתכון": a question about the open recipe, on its page and in cook mode (stub Gemini).
    { name: 'ask-recipe', testMatch: /ask-recipe\.spec\.ts/, dependencies: ['recipes'] },
    // Batch 2 item 2: photos in the recipe editor's AI assistant (stub Gemini).
    { name: 'editor-photo', testMatch: /editor-photo\.spec\.ts/, dependencies: ['recipes'] },
    // Phase 7: versions, "I made this", the planner, the book, backup, usage, privacy, account deletion.
    { name: 'phase7', testMatch: /phase7\.spec\.ts/, dependencies: ['recipes'] },
    // UX package A (UX_PLAN.md): recipe page, advisor note, shared link, home.
    { name: 'ux', testMatch: /ux\.spec\.ts/, dependencies: ['recipes'] },
    // Phase 8a: version + update check, the advisor's scope, legal consent, the camera scan queue.
    { name: 'phase8', testMatch: /phase8\.spec\.ts/, dependencies: ['recipes'] },
    // After recipes-matrix, not beside it: it adds photo recipes to the same family, and those
    // pages (home, Shabbat) would then show photos that project doesn't fake.
    { name: 'layout-matrix-setup', testMatch: /layout-matrix\.setup\.ts/, dependencies: ['recipes-matrix'] },
    { name: 'layout-matrix', testMatch: /layout-matrix\.spec\.ts/, dependencies: ['layout-matrix-setup'] },
    {
      name: 'webkit',
      testMatch: /(demo-matrix|ux)\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
      // Playwright's WebKit on Windows (the WinCairo port, not Safari's macOS/iOS build) answers each
      // IndexedDB request on the 15.6 ms Windows timer tick: 100 gets take ~1500 ms there and ~7 ms in
      // Chromium on the same machine. Firestore's persistent cache does hundreds of them per write,
      // so creating a book (106 docs in one batch) shows its page after ~20 s instead of <1 s. Only the
      // waiting time grows here; every assertion and guard is unchanged.
      ...(WINDOWS ? { timeout: 120_000, expect: { timeout: 30_000 } } : {}),
      dependencies: ['recipes'],
    },
  ],
  webServer: [
    {
      // Production build wired to the emulators (vite --mode emulator), served with
      // firebase.emulator.json (firebase.json + emulator origins in the CSP).
      // Demo project ID: the emulators never reach a real Firebase project.
      command:
        'npx vite build --mode emulator && node scripts/hosting-headers.mjs && ' +
        `npx firebase emulators:start --only ${WINDOWS ? 'auth,firestore' : 'auth,firestore,hosting'} --project demo-my-family-cooks --config firebase.emulator.json`,
      url: WINDOWS ? e2eOrigin(E2E_PORTS.firestore) : BASE_URL,
      env: BUILD_ENV,
      reuseExistingServer: !process.env.CI,
      ...SERVER_LOGS,
      timeout: 180_000,
    },
    // The upload Worker, locally: demo project + emulator tokens + Firestore emulator for roles,
    // and the fake Cloudinary admin API for destroy. Fake key/secret only (never real ones).
    {
      command:
        `node worker/node_modules/wrangler/bin/wrangler.js dev --cwd worker --ip 127.0.0.1 --port ${E2E_PORTS.worker} --log-level warn --show-interactive-dev-session=false --persist-to "${WRANGLER_STATE}"` +
        ` --var FIRESTORE_BASE:${e2eOrigin(E2E_PORTS.firestore)} --var ALLOWED_ORIGINS:${BASE_URL}` +
        ` --var CLOUDINARY_API_BASE:${e2eOrigin(E2E_PORTS.fakeCloudinary)}` +
        ' --var CLOUDINARY_API_KEY:111111111111111 --var CLOUDINARY_API_SECRET:fake-e2e-secret-not-real' +
        // Phase 5: a fake Gemini key, and every third-party call sent to the local stub below.
        ` --var GEMINI_API_KEY:fake-e2e-gemini-key-not-real --var EGRESS_STUB:${e2eOrigin(E2E_PORTS.fakeExternal)}`,
      url: `${e2eOrigin(E2E_PORTS.worker)}/health`,
      env: { WRANGLER_SEND_METRICS: 'false' },
      reuseExistingServer: !process.env.CI,
      ...SERVER_LOGS,
      timeout: 180_000,
    },
    {
      command: `node e2e/support/fake-cloudinary.mjs ${E2E_PORTS.fakeCloudinary}`,
      url: `${e2eOrigin(E2E_PORTS.fakeCloudinary)}/health`,
      reuseExistingServer: !process.env.CI,
      ...SERVER_LOGS,
      timeout: 30_000,
    },
    {
      command: `node e2e/support/fake-external.mjs ${E2E_PORTS.fakeExternal}`,
      url: `${e2eOrigin(E2E_PORTS.fakeExternal)}/health`,
      reuseExistingServer: !process.env.CI,
      ...SERVER_LOGS,
      timeout: 30_000,
    },
    // On Windows the Hosting emulator applies no headers (superstatic path-separator bug; see
    // scripts/serve-hosting.mjs), so a header-faithful stand-in serves the same config there.
    ...(WINDOWS
      ? [{ command: `node scripts/serve-hosting.mjs firebase.emulator.json ${E2E_PORTS.hosting}`, url: BASE_URL, reuseExistingServer: !process.env.CI, timeout: 180_000, ...SERVER_LOGS }]
      : []),
  ],
});
