// Helpers around the Hosting headers in firebase.json (the deployed source of truth).
// `node scripts/hosting-headers.mjs` writes firebase.emulator.json: the same config with the
// Auth/Firestore emulator origins added to the CSP, for e2e runs on the Hosting emulator only.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { E2E_PORTS, e2eOrigin } from './e2e-ports.mjs';

/** Paths that serve the app document or its assets; each must get the CSP. */
export const APP_DOCUMENT_PATHS = ['/', '/index.html', '/?mode=signIn&oobCode=x', '/assets/index-abc.js', '/prefs-boot.js', '/browser-check.js', '/demo/x.svg'];

/** The e2e Auth and Firestore emulators and `wrangler dev` (scripts/e2e-ports.mjs). Never deployed. */
export const EMULATOR_ORIGINS = [E2E_PORTS.auth, E2E_PORTS.firestore, E2E_PORTS.worker].map(e2eOrigin);

/** The emulators block for e2e: its own ports, no UI (see scripts/e2e-ports.mjs). */
export const E2E_EMULATORS = {
  singleProjectMode: true,
  auth: { host: '127.0.0.1', port: E2E_PORTS.auth },
  firestore: { host: '127.0.0.1', port: E2E_PORTS.firestore, websocketPort: E2E_PORTS.firestoreWebsocket },
  hosting: { host: '127.0.0.1', port: E2E_PORTS.hosting },
  hub: { host: '127.0.0.1', port: E2E_PORTS.hub },
  logging: { host: '127.0.0.1', port: E2E_PORTS.logging },
  ui: { enabled: false },
};

/**
 * The upload Worker (worker/wrangler.jsonc) for staging and production, on the account's
 * workers.dev subdomain. One firebase.json serves both projects, so both are listed.
 * "replace-with-subdomain" must be replaced once the Cloudflare account exists (README.md).
 */
/** Phase 5: the official reel/video players (frame-src), loaded only after a click. */
export const EMBED_ORIGINS = ['https://www.youtube-nocookie.com', 'https://www.instagram.com', 'https://www.tiktok.com', 'https://www.facebook.com'];

/**
 * The static host of the price files (src/prices/config.ts), read by the browser from the price card
 * (connect-src). Exactly this origin: no wildcard, and no other host. The emulator variant derives from
 * firebase.json, so it carries it too.
 */
export const PRICES_ORIGIN = 'https://omonzon.github.io';

export const WORKER_ORIGINS = [
  'https://family-cookbook-worker-staging.omonzon.workers.dev',
  'https://family-cookbook-worker.omonzon.workers.dev',
];
const AUTH_EMULATOR = EMULATOR_ORIGINS[0];

/** "a b; c" -> { a: ['b'], c: [] } */
export function parseCsp(value) {
  const out = {};
  for (const part of value.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) out[name] = sources;
  }
  return out;
}

export function serializeCsp(directives) {
  return Object.entries(directives)
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ');
}

export function withEmulatorOrigins(config) {
  const copy = structuredClone(config);
  copy.emulators = structuredClone(E2E_EMULATORS);
  for (const block of copy.hosting.headers) {
    for (const header of block.headers) {
      if (header.key.toLowerCase() !== 'content-security-policy') continue;
      const csp = parseCsp(header.value);
      csp['connect-src'] = [...(csp['connect-src'] ?? []), ...EMULATOR_ORIGINS];
      // The popup flow frames the Auth emulator's iframe (in production: authDomain/__/auth/iframe).
      csp['frame-src'] = [...(csp['frame-src'] ?? []), AUTH_EMULATOR];
      delete csp['upgrade-insecure-requests']; // would rewrite the http emulator URLs to https
      header.value = serializeCsp(csp);
    }
  }
  return copy;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(readFileSync('firebase.json', 'utf8'));
  writeFileSync('firebase.emulator.json', `${JSON.stringify(withEmulatorOrigins(config), null, 2)}\n`);
  console.log('wrote firebase.emulator.json (emulator CSP; never deploy it)');
}
