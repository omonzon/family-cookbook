import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PRICES_BASE_URL } from '../src/prices/config';
import { APP_DOCUMENT_PATHS, EMBED_ORIGINS, EMULATOR_ORIGINS, PRICES_ORIGIN, WORKER_ORIGINS, parseCsp, withEmulatorOrigins } from './hosting-headers.mjs';

type HeaderBlock = { source?: string; regex?: string; headers: { key: string; value: string }[] };
type FirebaseJson = { hosting: { headers: HeaderBlock[] } };

const firebaseJson = JSON.parse(readFileSync('firebase.json', 'utf8')) as FirebaseJson;

function headersFor(config: FirebaseJson, path: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of config.hosting.headers) {
    const matches = block.regex !== undefined ? new RegExp(block.regex).test(path) : block.source === '**';
    if (matches) for (const h of block.headers) out.set(h.key.toLowerCase(), h.value);
  }
  return out;
}

describe('Hosting security headers (firebase.json, production and staging)', () => {
  const app = headersFor(firebaseJson, '/');

  it('serves a strict CSP with exactly the sources the app needs today', () => {
    expect(parseCsp(app.get('content-security-policy') ?? '')).toEqual({
      'default-src': ["'self'"],
      'script-src': ["'self'", 'https://apis.google.com'],
      // UX D3: the fonts are served by the app itself, so no outside style or font source.
      'style-src': ["'self'"],
      'font-src': ["'self'"],
      // Phase 3: Cloudinary delivery, and blob: for the local preview of a photo being uploaded.
      // Phase 4: Firestore's WebChannel probes connectivity with this exact image when offline.
      'img-src': ["'self'", 'blob:', 'https://res.cloudinary.com', 'https://www.google.com/images/cleardot.gif'],
      'connect-src': [
        "'self'",
        'https://firestore.googleapis.com',
        'https://identitytoolkit.googleapis.com',
        'https://securetoken.googleapis.com',
        'https://www.googleapis.com',
        'https://generativelanguage.googleapis.com',
        'https://api.cloudinary.com',
        // Phase 4: the service worker fetches (and caches) recipe photos itself.
        'https://res.cloudinary.com',
        // The price card reads the public price files (static JSON on GitHub Pages) in the browser.
        'https://omonzon.github.io',
        ...WORKER_ORIGINS,
      ],
      'worker-src': ["'self'"],
      'manifest-src': ["'self'"],
      // Phase 5: the import page reads a chosen video's duration from a local blob: URL (no upload).
      'media-src': ['blob:'],
      // Phase 5: the official reel/video players, click-to-load only (src/import/SourcePanel.tsx).
      'frame-src': ['https://my-family-cooks.web.app', 'https://my-family-cooks-staging.web.app', ...EMBED_ORIGINS],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
      'upgrade-insecure-requests': [],
    });
  });

  it('mentions neither Google Fonts host (UX D3: self-hosted fonts), in the deployed or the emulator CSP', () => {
    const emulator = headersFor(withEmulatorOrigins(firebaseJson) as FirebaseJson, '/').get('content-security-policy') ?? '';
    for (const csp of [app.get('content-security-policy') ?? '', emulator]) {
      expect(csp).not.toContain('fonts.googleapis.com');
      expect(csp).not.toContain('fonts.gstatic.com');
    }
    expect(readFileSync('firebase.json', 'utf8')).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it('allows exactly the staging and production Worker origins (workers.dev, https)', () => {
    expect(WORKER_ORIGINS).toHaveLength(2);
    expect(WORKER_ORIGINS[0]).toMatch(/^https:\/\/family-cookbook-worker-staging\.[a-z0-9-]+\.workers\.dev$/);
    expect(WORKER_ORIGINS[1]).toMatch(/^https:\/\/family-cookbook-worker\.[a-z0-9-]+\.workers\.dev$/);
  });

  it('never allows inline/eval script or a local origin in the deployed policy', () => {
    const csp = app.get('content-security-policy') ?? '';
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic|\*/);
    expect(csp).not.toMatch(/localhost|127\.0\.0\.1|http:/);
  });

  it('sends the other hardening headers', () => {
    expect(app.get('x-frame-options')).toBe('DENY');
    expect(app.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
    expect(app.get('x-content-type-options')).toBe('nosniff');
    expect(app.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(app.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    const pp = Object.fromEntries((app.get('permissions-policy') ?? '').split(',').map((p) => p.trim().split('=')));
    expect(pp.camera).toBe('(self)'); // photo capture, Phase 3
    expect(pp['clipboard-write']).toBe('(self)'); // "copy invite link"
    // Phase 4 cook mode: full screen, keep the screen awake, optional voice "הבא"/"הקודם".
    expect(pp.fullscreen).toBe('(self)');
    expect(pp['screen-wake-lock']).toBe('(self)');
    expect(pp.microphone).toBe('(self)');
    // The price card's "מצא סניפים קרובים", only on a click; the position never leaves the device.
    expect(pp.geolocation).toBe('(self)');
    const allowed = new Set(['camera', 'clipboard-write', 'fullscreen', 'screen-wake-lock', 'microphone', 'geolocation']);
    const others = Object.entries(pp).filter(([k]) => !allowed.has(k));
    expect(others.length).toBeGreaterThan(10);
    expect(others.filter(([, v]) => v !== '()')).toEqual([]);
  });

  it('never lets browsers or Hosting cache the service worker (updates must reach everyone)', () => {
    expect(headersFor(firebaseJson, '/sw.js').get('cache-control')).toBe('no-cache');
    expect(headersFor(firebaseJson, '/manifest.webmanifest').get('content-type')).toBe('application/manifest+json');
  });

  it('never caches /version.json (a running tab compares it with its own build, Phase 8a)', () => {
    expect(headersFor(firebaseJson, '/version.json').get('cache-control')).toBe('no-cache, no-store, max-age=0');
  });

  it.each(APP_DOCUMENT_PATHS)('applies the document headers to %s', (path) => {
    const h = headersFor(firebaseJson, path);
    expect(h.get('content-security-policy')).toBeTruthy();
    expect(h.get('x-frame-options')).toBe('DENY');
  });

  it.each(['/__/auth/handler', '/__/auth/iframe', '/__/firebase/init.json'])(
    "leaves Firebase's reserved %s alone (the auth iframe must stay frameable by the app)",
    (path) => {
      const h = headersFor(firebaseJson, path);
      expect(h.get('content-security-policy')).toBeUndefined();
      expect(h.get('x-frame-options')).toBeUndefined();
      expect(h.get('cross-origin-opener-policy')).toBeUndefined();
      expect(h.get('strict-transport-security')).toBeTruthy();
    },
  );
});

describe('emulator variant of the CSP (e2e only, never deployed)', () => {
  const emulatorConfig = withEmulatorOrigins(firebaseJson) as FirebaseJson;
  const prod = parseCsp(headersFor(firebaseJson, '/').get('content-security-policy') ?? '');
  const emu = parseCsp(headersFor(emulatorConfig, '/').get('content-security-policy') ?? '');

  it('adds only the Auth and Firestore emulator origins and the local Worker', () => {
    // Dedicated e2e ports (scripts/e2e-ports.mjs), never the Firebase defaults.
    expect(EMULATOR_ORIGINS).toEqual(['http://127.0.0.1:9199', 'http://127.0.0.1:8180', 'http://127.0.0.1:8797']);
    expect(emu['connect-src']).toEqual([...(prod['connect-src'] ?? []), ...EMULATOR_ORIGINS]);
    expect(emu['frame-src']).toEqual([...(prod['frame-src'] ?? []), 'http://127.0.0.1:9199']);
    // upgrade-insecure-requests would rewrite the http emulator URLs to https.
    const changed = new Set(['connect-src', 'frame-src', 'upgrade-insecure-requests']);
    const rest = (csp: Record<string, string[]>) => Object.entries(csp).filter(([k]) => !changed.has(k));
    expect(rest(emu)).toEqual(rest(prod));
    expect(emu['upgrade-insecure-requests']).toBeUndefined();
  });

  it('does not modify firebase.json itself', () => {
    expect(JSON.stringify(firebaseJson)).not.toContain('127.0.0.1:9099"');
    expect(headersFor(firebaseJson, '/').get('content-security-policy')).not.toContain('127.0.0.1');
  });
});

describe('price files host (connect-src)', () => {
  it('is exactly one origin, the one the app reads from, in the deployed and the emulator CSP, and nowhere else', () => {
    expect(PRICES_ORIGIN).toBe('https://omonzon.github.io');
    expect(new URL(PRICES_BASE_URL).origin).toBe(PRICES_ORIGIN);
    expect(PRICES_BASE_URL.startsWith('https://')).toBe(true);
    for (const config of [firebaseJson, withEmulatorOrigins(firebaseJson) as FirebaseJson]) {
      const csp = parseCsp(headersFor(config, '/').get('content-security-policy') ?? '');
      expect(csp['connect-src']?.filter((s) => s.includes('github.io'))).toEqual([PRICES_ORIGIN]);
      for (const [directive, sources] of Object.entries(csp)) {
        if (directive !== 'connect-src') expect(sources, directive).not.toContain(PRICES_ORIGIN);
      }
    }
  });
});

describe('Phase 5: video embeds', () => {
  it('frames only the four official players, by exact https origin (no wildcards, no scripts)', () => {
    expect(EMBED_ORIGINS).toEqual(['https://www.youtube-nocookie.com', 'https://www.instagram.com', 'https://www.tiktok.com', 'https://www.facebook.com']);
    const cfg = JSON.parse(readFileSync('firebase.json', 'utf8')) as { hosting: { headers: { headers: { key: string; value: string }[] }[] } };
    const value = cfg.hosting.headers.flatMap((b) => b.headers).find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const csp = parseCsp(value);
    for (const o of EMBED_ORIGINS) {
      expect(csp['frame-src']).toContain(o);
      expect(csp['script-src']).not.toContain(o);
    }
    expect(value).not.toMatch(/\*\./);
  });
});
