// Initial-JS budget (PLAN.md §8: ≤ 200 KB gzip). Measures exactly what the first page load
// fetches: the entry <script type="module"> and every <link rel="modulepreload"> in index.html.
// Lazy chunks (signed-in app, editor, categories) are not counted.
//   node scripts/check-bundle.mjs [distDir] [budgetKB]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const BUDGET_KB = 200;

/** The JS files index.html loads up front (entry + modulepreloads), as paths relative to dist. */
export function initialScripts(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)) out.push(m[1]);
  for (const m of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)) out.push(m[1]);
  return [...new Set(out)].filter((p) => p.endsWith('.js')).map((p) => p.replace(/^\//, ''));
}

export function measure(distDir) {
  const html = readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const files = initialScripts(html).map((rel) => {
    const buf = readFileSync(path.join(distDir, rel));
    return { file: rel, gzipKB: gzipSync(buf).length / 1024 };
  });
  return { files, totalKB: files.reduce((n, f) => n + f.gzipKB, 0) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dist = 'dist', budgetArg] = process.argv.slice(2);
  const budget = Number(budgetArg ?? BUDGET_KB);
  const { files, totalKB } = measure(dist);
  for (const f of files) console.log(`${f.gzipKB.toFixed(1).padStart(7)} KB  ${f.file}`);
  console.log(`${totalKB.toFixed(1).padStart(7)} KB  initial JS (gzip), budget ${budget} KB`);
  if (!files.length) {
    console.error('no entry script found in index.html');
    process.exit(1);
  }
  if (totalKB > budget) {
    console.error(`over budget by ${(totalKB - budget).toFixed(1)} KB`);
    process.exit(1);
  }
}
