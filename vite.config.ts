/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Phase 8a item 1: the version (package.json) and the short commit, fixed at build time, shown in
// the settings menu and written to /version.json (served no-cache, never precached).
const APP_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;
function buildSha(): string {
  const fromCi = process.env.GITHUB_SHA;
  if (fromCi && /^[0-9a-f]{7,40}$/.test(fromCi)) return fromCi.slice(0, 7);
  try {
    const sha = execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return /^[0-9a-f]{7}$/.test(sha) ? sha : 'dev';
  } catch {
    return 'dev';
  }
}
const BUILD_SHA = buildSha();

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_SHA__: JSON.stringify(BUILD_SHA),
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'version-json',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION, sha: BUILD_SHA }) + '\n' });
      },
    },
    // UX D3: the fonts are self-hosted (src/fonts.css). The two Hebrew files the first paint needs
    // (body text, and the display weight of card titles) are preloaded: their hashed names exist only
    // after the build has emitted the CSS's url() assets, so the tags are added from the bundle.
    {
      name: 'font-preload',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(_html, ctx) {
          const wanted = ['assistant-hebrew-400-normal', 'frank-ruhl-libre-hebrew-700-normal'];
          return Object.values(ctx.bundle ?? {}).flatMap((file) =>
            file.type === 'asset' && file.fileName.endsWith('.woff2') && wanted.some((name) => file.fileName.includes(name))
              ? [{ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `/${file.fileName}` }, injectTo: 'head' as const }]
              : [],
          );
        },
      },
    },
    // PWA (PLAN.md §4 item 7): installable, offline app shell, recipe photos cached once seen.
    // Recipe *data* offline comes from Firestore's own persistent cache, not the service worker.
    VitePWA({
      // A new worker waits; the app activates it itself when it is opened or comes back after a while and nothing
      // is in progress (src/pwa/useAutoUpdate.ts), or when the person presses "רענון" on the banner.
      registerType: 'prompt',
      injectRegister: false, // registered from src/pwa/ (workbox-window via virtual:pwa-register)
      // Icons: scripts/gen-icons.mjs from assets/brand/family_cooks_icone.png.
      includeAssets: ['icons/favicon.ico', 'icons/favicon-*.png', 'icons/apple-touch-icon.png', 'prefs-boot.js', 'browser-check.js', 'demo/*.svg'],
      manifest: {
        name: 'ספר המתכונים של המשפחה',
        short_name: 'ספר המתכונים',
        description: 'המתכונים של המשפחה, במקום אחד, גם בלי רשת.',
        lang: 'he',
        dir: 'rtl',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#fbf6ec',
        theme_color: '#a8482a',
        // Android: "share to" the installed app (PLAN.md §13ב). src/import/share.ts reads these
        // parameters at start-up and moves the link to the import page (iOS uses paste instead).
        share_target: {
          action: '/',
          method: 'GET',
          params: { title: 'shared_title', text: 'shared_text', url: 'shared_url' },
        },
        // UX A5: long-press the app icon. Each URL is a route src/router.ts knows (e2e/pwa.spec.ts checks).
        shortcuts: [
          { name: 'מתכון חדש', short_name: 'מתכון חדש', url: '/#/recipe/new', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'רשימת קניות', short_name: 'קניות', url: '/#/shopping', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'תכנון שבועי', short_name: 'תכנון', url: '/#/planner', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
        ],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        globIgnores: ['**/heic-to-*.js'],
        navigateFallback: '/index.html',
        // Firebase's reserved paths (auth handler/iframe) must always hit the network.
        navigateFallbackDenylist: [/^\/__\//],
        cleanupOutdatedCaches: true,
        // Only Cloudinary photos are cached at runtime. Auth, Firestore, the Worker and uploads
        // (api.cloudinary.com) are never matched, so they always go to the network.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === 'https://res.cloudinary.com' && url.pathname.includes('/image/upload/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'recipe-photos',
              expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 60, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [200] }, // CORS responses only (CloudImage sets crossOrigin)
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts', 'e2e/support/**/*.test.ts'],
  },
});
