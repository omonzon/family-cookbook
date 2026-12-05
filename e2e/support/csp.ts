import { test as base, expect, type BrowserContext } from '@playwright/test';
import { sendFirestorePostsFromPlaywright } from './webkitWindows';

declare global {
  interface Window {
    __reportCspViolation?: (v: { directive: string; blockedURI: string; message: string }) => Promise<void>;
  }
}

/**
 * Known, harmless violations that the CSP blocks on purpose. Each entry is one exact case
 * (directive + blocked URL prefix) with its reason; never add broad patterns here.
 */
const ALLOWED: { name: string; directive: string; blockedPrefix: string }[] = [
  {
    // Google's gapi script (loaded for the Google sign-in popup) sometimes pings its telemetry
    // endpoint. connect-src blocks it by design; the CSP stays unchanged (coordinator decision,
    // OPEN_QUESTIONS.md [phase2]). Chrome reports it as the event and as two console errors.
    name: 'Google gapi telemetry ping',
    directive: 'connect-src',
    blockedPrefix: 'https://apis.google.com/js/gen_204',
  },
];

/**
 * Exact console warnings that are not violations. Each entry is one whole message with its reason.
 */
const ALLOWED_CONSOLE: { name: string; text: string }[] = [
  {
    // Playwright's Chromium on Linux (CI) is built without Web Bluetooth, so it doesn't know the
    // feature and warns about `bluetooth=()` in our Permissions-Policy. The header stays: browsers
    // with Bluetooth (Chrome/Edge on desktop and Android) apply the denial.
    name: 'Linux Chromium without Web Bluetooth',
    text: "Error with Permissions-Policy header: Unrecognized feature: 'bluetooth'.",
  },
];

function allowedEvent(directive: string, blockedURI: string): boolean {
  return ALLOWED.some((a) => a.directive === directive && blockedURI.startsWith(a.blockedPrefix));
}

/**
 * The browser's console errors for the same blocked request. Every form names the blocked URL first.
 * Chrome: "Connecting to '<url>' violates … directive: "connect-src …"" and
 * "Fetch API cannot load <url>. Refused to connect because it violates …".
 * WebKit (Safari): "Refused to connect to <url> because it does not appear in the connect-src
 * directive of the Content Security Policy." (one console error; its securitypolicyviolation
 * event is matched by allowedEvent like Chrome's).
 */
function allowedConsole(text: string): boolean {
  if (ALLOWED_CONSOLE.some((a) => a.text === text)) return true;
  const first = /https?:\/\/[^\s'"]+/.exec(text)?.[0] ?? '';
  return ALLOWED.some(
    (a) =>
      first.startsWith(a.blockedPrefix) &&
      a.directive === 'connect-src' &&
      (/^Connecting to '/.test(text) ||
        /^Fetch API cannot load /.test(text) ||
        new RegExp(`^Refused to connect to \\S+ because it does not appear in the ${a.directive} directive of the Content Security Policy\\.$`).test(text)),
  );
}

/**
 * Records every `securitypolicyviolation` event (any frame) and every console error about
 * CSP or Permissions-Policy in this context into `sink`, except the ALLOWED cases.
 */
export async function watchCsp(ctx: BrowserContext, sink: string[]): Promise<void> {
  await ctx.exposeBinding('__reportCspViolation', (_source, v: { directive: string; blockedURI: string; message: string }) => {
    if (!allowedEvent(v.directive, v.blockedURI)) sink.push(v.message);
  });
  await ctx.addInitScript(() => {
    window.addEventListener(
      'securitypolicyviolation',
      (e) => {
        void window.__reportCspViolation?.({
          directive: e.effectiveDirective,
          blockedURI: e.blockedURI,
          message: `${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'} on ${e.documentURI} at ${e.sourceFile}:${e.lineNumber}`,
        });
      },
      true,
    );
  });
  ctx.on('console', (msg) => {
    const text = msg.text();
    if (/Content Security Policy|Permissions[- ]Policy/i.test(text) && !allowedConsole(text)) sink.push(`console ${msg.type()}: ${text}`);
  });
}

type CspFixture = { watch: (ctx: BrowserContext) => Promise<void>; violations: string[] };

/** `test` that fails whenever the app (default context or any watched one) violates the CSP. */
export const test = base.extend<{ csp: CspFixture }>({
  csp: [
    async ({ context }, use) => {
      const violations: string[] = [];
      // Every context of a spec goes through `watch`, so the WebKit-on-Windows network workaround is set here too.
      const watch = async (ctx: BrowserContext) => {
        await watchCsp(ctx, violations);
        await sendFirestorePostsFromPlaywright(ctx);
      };
      await watch(context);
      await use({ watch, violations });
      expect(violations, 'CSP / Permissions-Policy violations').toEqual([]);
    },
    { auto: true },
  ],
  // Opt-in slow-phone runs: E2E_CPU_THROTTLE=6 slows the test page's CPU 6x (Chromium, CDP), which
  // surfaces races CI's slower Linux runners hit (ui-1113: snapshot remount, scan order, consent).
  page: async ({ page }, provide) => {
    const rate = Number(process.env.E2E_CPU_THROTTLE ?? '');
    if (rate > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    }
    await provide(page);
  },
});

export { expect };
