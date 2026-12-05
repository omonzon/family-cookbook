// Windows-only stand-in for the Hosting emulator in e2e runs.
// Why: superstatic (the Hosting emulator's server) passes request paths and header globs through
// glob-slasher, which uses the platform path separator, so on Windows "/" becomes "\" and no
// `headers` rule ever matches; the emulator then serves no CSP at all. CI (Linux) uses the real
// Hosting emulator. This server applies the same config the same way: `public` dir, the
// `rewrites` SPA fallback, and every `headers` block matched by glob (`source`, minimatch, as
// superstatic does) or `regex` against the POSIX path.
//   node scripts/serve-hosting.mjs firebase.emulator.json 5000
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { minimatch } from 'minimatch';

const [configFile = 'firebase.emulator.json', portArg = '5000'] = process.argv.slice(2);
const hosting = JSON.parse(readFileSync(configFile, 'utf8')).hosting;
const root = path.resolve(hosting.public);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

export function headersFor(urlPath) {
  const out = [];
  for (const block of hosting.headers ?? []) {
    const hit = block.regex !== undefined ? new RegExp(block.regex, 'u').test(urlPath) : minimatch(urlPath, block.source);
    if (hit) out.push(...block.headers);
  }
  return out;
}

function fileFor(urlPath) {
  const candidate = path.join(root, decodeURIComponent(urlPath));
  if (candidate !== root && !candidate.startsWith(root + path.sep)) return null; // no path traversal
  try {
    const st = statSync(candidate);
    if (st.isFile()) return candidate;
    if (st.isDirectory() && statSync(path.join(candidate, 'index.html')).isFile()) return path.join(candidate, 'index.html');
  } catch {
    /* not found */
  }
  return null;
}

createServer((req, res) => {
  const urlPath = new URL(req.url ?? '/', 'http://x').pathname;
  let file = fileFor(urlPath);
  if (!file && hosting.rewrites?.some((r) => r.destination && minimatch(urlPath, r.source))) {
    file = path.join(root, 'index.html');
  }
  for (const h of headersFor(urlPath)) res.setHeader(h.key, h.value);
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
}).listen(Number(portArg), '127.0.0.1', () => {
  console.log(`serve-hosting: ${configFile} on http://127.0.0.1:${portArg} (Windows stand-in for the Hosting emulator)`);
});
