// Fails if the built client bundle contains anything that looks like a secret (PLAN.md §7.4).
// The two public Firebase web API keys from src/firebase/config.ts are the only allowed Google keys.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ALLOWED_KEYS = new Set(['AIzaSyBsTUZr8By7E-C9bwvO5rBcl8l6md5P_-o', 'AIzaSyD8JTAE8Kawe-NjDnHYYOlK-r8mrR7RWAo']);
const PATTERNS = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/g, allow: (m) => ALLOWED_KEYS.has(m) },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'service account', re: /"type"\s*:\s*"service_account"/g },
  { name: 'Cloudinary secret', re: /api_secret|CLOUDINARY_URL=cloudinary:\/\/\d+:[^@\s]+@/g },
];

const dir = process.argv[2] ?? 'dist';
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
})(dir);

let bad = 0;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const { name, re, allow } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      if (allow?.(m[0])) continue;
      bad++;
      console.error(`::error file=${file}::possible ${name} in bundle: ${m[0].slice(0, 12)}…`);
    }
  }
}
if (bad) process.exit(1);
console.log(`scan-bundle: ${files.length} files clean`);
