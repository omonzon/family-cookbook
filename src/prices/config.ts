// The one place that names where the price files live: static JSON published by GitHub Pages
// (family-cookbook-prices). The CSP's connect-src allows exactly this origin (firebase.json,
// scripts/hosting-headers.mjs) and the privacy text lists it (src/legal/content.ts). Nothing about the
// person is in any URL: the files are the same for everyone.
export const PRICES_BASE_URL = 'https://omonzon.github.io/family-cookbook-prices/';

/** How long one price file may be reused from the device before it is fetched again. */
export const PRICES_TTL_MS = 12 * 60 * 60 * 1000;
/** A request that has not finished in this long is given up. */
export const PRICES_TIMEOUT_MS = 8000;
