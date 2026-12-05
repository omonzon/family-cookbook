import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROCESSORS } from '../src/legal/content';
import { parseCsp } from './hosting-headers.mjs';

// Phase 8a item 3 (PLAN.md §13ג): the privacy policy stays true to the code. Every outside host
// the app, the Worker or the backup scripts reach must belong to a listed processor, and the
// external hosts in the deployed CSP must be exactly the processors' browser hosts. Adding a new
// service without updating src/legal/content.ts (and the CSP for browser calls) fails here.

/** Links people open themselves, identifiers and XML namespaces: no data of ours is sent. */
const LINK_ONLY: { host: string; why: string }[] = [
  { host: 'console.firebase.google.com', why: 'owners open the Firebase usage page themselves' },
  { host: 'console.cloudinary.com', why: 'owners open the Cloudinary usage page themselves' },
  { host: 'aistudio.google.com', why: 'owners open the Gemini usage page themselves' },
  { host: 'wa.me', why: 'users open WhatsApp themselves to share an invite, recipe, shopping list or plan' },
  { host: 'www.shufersal.co.il', why: 'users open the chain search for a shopping item themselves (privacy policy: online order)' },
  { host: 'www.rami-levy.co.il', why: 'users open the chain search for a shopping item themselves (privacy policy: online order)' },
  { host: 'www.victoryonline.co.il', why: 'users open the chain site themselves (privacy policy: online order)' },
  { host: 'www.carrefour.co.il', why: 'users open the chain site themselves (privacy policy: online order)' },
  { host: 'www.tivtaam.co.il', why: 'users open the chain site themselves (privacy policy: online order)' },
  { host: 'example.com', why: 'the demo book fixture' },
  { host: 'www.w3.org', why: 'SVG namespace' },
  { host: 'ns.adobe.com', why: 'XMP namespace in the EXIF stripper' },
];

const ROOTS = ['src', 'worker/src', 'index.html', 'scripts/backup-firestore.mjs', 'scripts/backup-cloudinary.mjs'];

function walk(p: string, out: string[] = []): string[] {
  if (statSync(p).isFile()) return [...out, p];
  for (const name of readdirSync(p)) {
    const child = join(p, name);
    if (statSync(child).isDirectory()) walk(child, out);
    else if (/\.(ts|tsx|mjs|html)$/.test(name) && !/\.test\.|\.d\.m?ts$/.test(name)) out.push(child);
  }
  return out;
}

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function hostsInCode(): Map<string, string> {
  const hosts = new Map<string, string>();
  for (const file of ROOTS.flatMap((r) => walk(r))) {
    const text = readFileSync(file, 'utf8');
    const found = [
      ...[...text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map((m) => m[1] ?? ''),
      // Hosts written without a scheme (e.g. the Gemini base URL built from parts).
      ...[...text.matchAll(/\b([a-z0-9-]+\.(?:googleapis\.com|cloudinary\.com|workers\.dev|groq\.com))\b/gi)].map((m) => m[1] ?? ''),
    ];
    for (const h of found) if (h && !hosts.has(h.toLowerCase())) hosts.set(h.toLowerCase(), relative('.', file).replace(/\\/g, '/'));
  }
  return hosts;
}

function cspHosts(): Set<string> {
  const config = JSON.parse(readFileSync('firebase.json', 'utf8')) as { hosting: { headers: { headers: { key: string; value: string }[] }[] } };
  const value = config.hosting.headers.flatMap((b) => b.headers).find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
  const out = new Set<string>();
  for (const sources of Object.values(parseCsp(value))) {
    for (const s of sources) {
      const m = /^https:\/\/([^/]+)/.exec(s);
      if (m?.[1]) out.add(m[1]);
    }
  }
  return out;
}

describe('the privacy policy lists every service that receives data', () => {
  it('every outside host in the code belongs to a listed processor (or is a plain link)', () => {
    const listed = PROCESSORS.flatMap((p) => [...p.browserHosts, ...p.serverDomains]);
    const unlisted = [...hostsInCode()]
      .filter(([host]) => !LINK_ONLY.some((l) => within(host, l.host)))
      .filter(([host]) => !listed.some((d) => within(host, d)))
      .map(([host, file]) => `${host} (${file})`);
    expect(unlisted).toEqual([]);
  });

  it("the CSP's outside hosts are exactly the processors' browser hosts", () => {
    const browser = new Set(PROCESSORS.flatMap((p) => p.browserHosts));
    expect([...cspHosts()].sort()).toEqual([...browser].sort());
  });

  it('the scan really sees the services (a broken scan would pass everything)', () => {
    const hosts = [...hostsInCode().keys()];
    for (const h of ['res.cloudinary.com', 'api.cloudinary.com', 'generativelanguage.googleapis.com', 'firestore.googleapis.com', 'graph.facebook.com']) {
      expect(hosts).toContain(h);
    }
  });

  it('does not list Google Fonts any more: the fonts are served by the app itself (UX D3)', () => {
    expect(PROCESSORS.map((p) => p.name)).not.toContain('Google Fonts');
    expect(PROCESSORS.flatMap((p) => [...p.browserHosts, ...p.serverDomains])).not.toContain('fonts.googleapis.com');
    expect(PROCESSORS.flatMap((p) => [...p.browserHosts, ...p.serverDomains])).not.toContain('fonts.gstatic.com');
  });

  it('each processor says what it gets, why and where', () => {
    for (const p of PROCESSORS) {
      expect(p.name.length).toBeGreaterThan(2);
      for (const field of [p.purpose, p.data, p.location]) expect(field.length).toBeGreaterThan(2);
      expect(p.browserHosts.length + p.serverDomains.length).toBeGreaterThan(0);
    }
  });
});
