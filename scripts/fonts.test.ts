import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// UX D3: the two typefaces are served by the app itself (@fontsource, SIL OFL), Hebrew and Latin
// subsets of the six weights in use, woff2 only. Nothing is loaded from Google Fonts.

const css = readFileSync('src/fonts.css', 'utf8');
const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => {
  const body = m[1] ?? '';
  const get = (prop: string) => new RegExp(String.raw`${prop}\s*:\s*([^;]+);`).exec(body)?.[1]?.trim() ?? '';
  return { family: get('font-family').replace(/['"]/g, ''), weight: get('font-weight'), display: get('font-display'), src: get('src'), range: get('unicode-range'), style: get('font-style') };
});

const WANTED: [string, string[]][] = [
  ['Assistant', ['400', '600', '700']],
  ['Frank Ruhl Libre', ['500', '700', '900']],
];

describe('self-hosted fonts (src/fonts.css)', () => {
  it('has a Hebrew and a Latin face for each of the six weights, and nothing else', () => {
    const got = faces.map((f) => `${f.family} ${f.weight} ${/-hebrew-/.test(f.src) ? 'hebrew' : /-latin-/.test(f.src) ? 'latin' : '?'}`).sort();
    const want = WANTED.flatMap(([family, weights]) => weights.flatMap((w) => [`${family} ${w} hebrew`, `${family} ${w} latin`])).sort();
    expect(got).toEqual(want);
  });

  it('every face swaps in (font-display: swap), is upright, and points at an existing woff2 file only', () => {
    for (const f of faces) {
      const label = `${f.family} ${f.weight}`;
      expect(f.display, label).toBe('swap');
      expect(f.style, label).toBe('normal');
      expect(f.src, label).toMatch(/^url\(['"]?[^)'"]+\.woff2['"]?\)\s*format\(['"]woff2['"]\)$/);
      const rel = /url\(['"]?([^)'"]+)['"]?\)/.exec(f.src)?.[1] ?? '';
      expect(rel, label).toMatch(/@fontsource\/(assistant|frank-ruhl-libre)\/files\//);
      expect(existsSync(resolve('src', rel)), `${label}: ${rel}`).toBe(true);
    }
  });

  it('gives each subset its own unicode-range, Hebrew first (a face without one would shadow the other)', () => {
    for (const f of faces) {
      const label = `${f.family} ${f.weight} ${f.src}`;
      expect(f.range, label).toMatch(/^U\+/);
      if (/-hebrew-/.test(f.src)) expect(f.range, label).toContain('U+0590-05FF');
      else expect(f.range, label).toContain('U+0000-00FF');
    }
  });

  it('is the main stylesheet that imports it, and index.html loads nothing from Google Fonts', () => {
    expect(readFileSync('src/index.css', 'utf8')).toMatch(/@import\s+['"]\.\/fonts\.css['"]/);
    const html = readFileSync('index.html', 'utf8');
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(html).not.toMatch(/rel="stylesheet"/);
  });
});
