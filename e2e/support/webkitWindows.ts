import type { BrowserContext } from '@playwright/test';

/**
 * Playwright's WebKit on Windows (the WinCairo port, networking through libcurl) now and then fails
 * a POST with "Send failed since rewinding of the data stream failed" (curl error 65: it tries the
 * request again on a fresh connection and cannot send the body a second time). Firestore's
 * WebChannel sends it again at once, but after two failures in a row it waits: in one run a listen
 * request went out 14 s later, and the page it fed was still "טוענים…" when the 30 s check ended.
 * Safari on macOS and iOS (CFNetwork) has no such path, and Chromium never shows the error.
 *
 * So in that browser only, Firestore's channel POSTs (short requests; the long-lived GET that
 * streams the answers is left alone) are sent by Playwright and the server's answer is handed back
 * unchanged. A page route that holds these requests should hand them on with `route.fallback()`.
 */
export async function sendFirestorePostsFromPlaywright(ctx: BrowserContext): Promise<void> {
  if (process.platform !== 'win32' || ctx.browser()?.browserType().name() !== 'webkit') return;
  await ctx.route(/\/google\.firestore\.v1\.Firestore\/(Listen|Write)\/channel\?/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    try {
      await route.fulfill({ response: await route.fetch() });
    } catch {
      await route.abort().catch(() => {}); // the page is gone, or the server is: WebChannel retries as it would
    }
  });
}
