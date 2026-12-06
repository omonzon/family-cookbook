import { test as base, expect } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { EMBED_ORIGINS, PRICES_ORIGIN, parseCsp } from '../scripts/hosting-headers.mjs';
import { watchCsp } from './support/csp';

// The e2e server is the Hosting emulator serving firebase.emulator.json: the firebase.json
// headers plus the emulator origins. scripts/hosting-headers.test.ts pins the deployed value.

base('the app document is served with the CSP and hardening headers', async ({ request }) => {
  for (const path of ['/', '/index.html', '/?mode=signIn&oobCode=x', '/?shared_url=https%3A%2F%2Fwww.instagram.com%2Freel%2FC9xYz12AbCd%2F']) {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    const h = res.headers();
    const csp = parseCsp(h['content-security-policy'] ?? '');
    expect(csp['script-src'], path).toEqual(["'self'", 'https://apis.google.com']);
    expect(csp['object-src'], path).toEqual(["'none'"]);
    expect(csp['frame-ancestors'], path).toEqual(["'none'"]);
    expect(csp['connect-src'], path).toContain(e2eOrigin(E2E_PORTS.auth));
    expect(csp['connect-src'], path).toContain(PRICES_ORIGIN);
    expect(csp['img-src'], path).toContain('https://res.cloudinary.com');
    // Phase 5: exactly the official players, for the click-to-load embed (also the share target path).
    for (const o of EMBED_ORIGINS) expect(csp['frame-src'], path).toContain(o);
    expect(h['x-frame-options'], path).toBe('DENY');
    expect(h['cross-origin-opener-policy'], path).toBe('same-origin-allow-popups');
    expect(h['permissions-policy'], path).toContain('camera=(self)');
    for (const p of ['fullscreen=(self)', 'screen-wake-lock=(self)', 'microphone=(self)', 'geolocation=(self)', 'payment=()']) {
      expect(h['permissions-policy'], path).toContain(p);
    }
  }
});

// UX D3: Assistant and Frank Ruhl Libre come from the app's own origin (@fontsource), so no
// request leaves for Google Fonts and the CSP has nothing to allow there.
base('D3: the fonts are served by the app itself: nothing goes to Google Fonts, both faces load, no CSP violation', async ({ page, context }) => {
  const violations: string[] = [];
  await watchCsp(context, violations);
  const external: string[] = [];
  const fonts: string[] = [];
  page.on('request', (r) => {
    if (/fonts\.(googleapis|gstatic)\.com/.test(r.url())) external.push(r.url());
  });
  page.on('response', (r) => {
    if (/\.woff2?(\?|$)/.test(r.url())) fonts.push(new URL(r.url()).origin);
  });
  const consoleWarnings: string[] = [];
  page.on('console', (m) => {
    if (/preload/i.test(m.text())) consoleWarnings.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const result = await page.evaluate(async () => {
    await document.fonts.load('700 16px "Frank Ruhl Libre"', 'שלום');
    await document.fonts.load('400 16px "Assistant"', 'שלום hello');
    return {
      check: document.fonts.check('700 16px "Frank Ruhl Libre"') && document.fonts.check('400 16px "Assistant"'),
      loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/"/g, '')} ${f.weight}`),
      stylesheets: [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => (l as HTMLLinkElement).href),
    };
  });
  expect(external).toEqual([]);
  expect(result.stylesheets.every((href) => new URL(href).origin === new URL(page.url()).origin)).toBe(true);
  expect(result.check).toBe(true);
  expect(result.loaded).toEqual(expect.arrayContaining(['Frank Ruhl Libre 700', 'Assistant 400']));
  expect(fonts.length).toBeGreaterThan(0);
  expect(new Set(fonts)).toEqual(new Set([new URL(page.url()).origin]));
  await page.waitForTimeout(500);
  expect(violations).toEqual([]);
  expect(consoleWarnings).toEqual([]);
});

base('the watcher catches a violation (so a clean run means something)', async ({ page, context }) => {
  const violations: string[] = [];
  await watchCsp(context, violations);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Page-side DOM injection of an inline script and a foreign image: both must be blocked.
  const ran = await page.evaluate(async () => {
    const s = document.createElement('script');
    s.textContent = 'window.__inlineRan = true';
    document.body.append(s);
    const img = document.createElement('img');
    img.src = 'https://example.com/pixel.png';
    document.body.append(img);
    await new Promise((r) => setTimeout(r, 300));
    return (window as unknown as { __inlineRan?: boolean }).__inlineRan === true;
  });
  expect(ran).toBe(false);
  await expect.poll(() => violations.join('\n')).toContain('script-src-elem blocked inline');
  await expect.poll(() => violations.join('\n')).toContain('img-src blocked https://example.com/pixel.png');
});

// UX iOS: the "browser too old" notice (public/browser-check.js). A browser that lacks what the build needs
// (an iPad on iOS 12 shows a blank page without it) gets a Hebrew message instead; a normal one never sees it.
// The CSP guard stays on: the notice styles itself through the CSSOM only.
const TOO_OLD = 'הדפדפן במכשיר הזה ישן מדי כדי להפעיל את ספר המתכונים. נסו לפתוח אותו מטלפון או ממחשב עם דפדפן עדכני.';

base('iOS: a normal browser loads the app and sees no "too old" notice; the check script is served with the CSP', async ({ page, request, context }) => {
  const violations: string[] = [];
  await watchCsp(context, violations);
  const res = await request.get('/browser-check.js');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/javascript/);
  expect(res.headers()['content-security-policy'] ?? '').toContain("script-src 'self'");
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-browser-too-old]')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-app-started', ''); // the backstop is disarmed once the entry module runs
  expect(await page.locator('#root > *').count()).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});

base('iOS: a browser without Array.prototype.at gets the Hebrew notice instead of a blank page, and the app is not mounted', async ({ page, context }) => {
  const violations: string[] = [];
  await watchCsp(context, violations);
  await page.addInitScript(() => {
    // What Safari 12 lacks (the build needs 15.4 or newer): the check runs before the app does.
    delete (Array.prototype as { at?: unknown }).at;
  });
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/');
  const notice = page.locator('[data-browser-too-old]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(TOO_OLD);
  await expect(notice).toHaveAttribute('dir', 'rtl');
  await expect(notice).toHaveAttribute('lang', 'he');
  await expect(page.locator('#root')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1); // the notice's own title only
  const shot = process.env.IOS_NOTICE_SHOT;
  if (shot) await page.screenshot({ path: shot });
  expect(violations).toEqual([]);
});
