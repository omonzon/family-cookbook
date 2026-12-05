import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALETTE_IDS } from '../model/layout';
import { BASE, PALETTES, contrast, over } from './palettes';

// Every palette × theme meets WCAG AA for each pair the page uses (PLAN.md §13א: "only from a
// fixed set whose contrast was checked"), and the CSS that applies them matches these values.

const pageCss = readFileSync('src/layout/page.css', 'utf8');
const indexCss = readFileSync('src/index.css', 'utf8');
const THEMES = ['light', 'dark'] as const;

/** Declarations of the first rule whose selector line matches. */
function block(css: string, selector: string, after = 0): Record<string, string> {
  const at = css.indexOf(`${selector} {`, after);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]?.trim() ?? '']));
}

describe('contrast()', () => {
  it('matches known WCAG values, and compositing works', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrast('#767676', '#ffffff')).toBeGreaterThan(4.5);
    expect(over('rgb(0 0 0 / 50%)', '#ffffff')).toBe('#808080');
  });
});

describe('accent palettes: WCAG contrast in both themes', () => {
  for (const id of PALETTE_IDS) {
    for (const theme of THEMES) {
      const p = PALETTES[id][theme];
      const b = BASE[theme];
      it(`${id} / ${theme}`, () => {
        for (const bg of [b.paper, b.surface, b.sunken]) {
          // Normal text: quantities, links, accent subheadings.
          expect(contrast(p.accentStrong, bg), `accentStrong on ${bg}`).toBeGreaterThanOrEqual(4.5);
          // Large text (step numbers) and non-text UI (borders, decorations): 3:1.
          expect(contrast(p.accent, bg), `accent on ${bg}`).toBeGreaterThanOrEqual(3);
        }
        // Band headings: text on the accent.
        expect(contrast(p.onAccent, p.accent), 'onAccent on accent').toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe('fixed text tokens on every page background', () => {
  for (const theme of THEMES) {
    it(theme, () => {
      const b = BASE[theme];
      for (const bg of [b.paper, b.surface, b.sunken]) {
        expect(contrast(b.ink, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(b.inkMuted, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(b.olive, bg), 'olive subheadings').toBeGreaterThanOrEqual(4.5);
      }
    });
  }
  it('text over a photo is on the scrim: ≥4.5:1 even over a pure white or black photo', () => {
    for (const theme of THEMES) {
      const b = BASE[theme];
      for (const photo of ['#ffffff', '#000000', '#f5d76e']) {
        expect(contrast(b.onScrim, over(b.scrim, photo)), `${theme} over ${photo}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('the CSS matches the palette table', () => {
  for (const id of PALETTE_IDS) {
    it(id, () => {
      const light = block(pageCss, `[data-palette='${id}']`);
      expect(light).toEqual({ '--accent': PALETTES[id].light.accent, '--accent-strong': PALETTES[id].light.accentStrong, '--on-accent': PALETTES[id].light.onAccent });
      const dark = { '--accent': PALETTES[id].dark.accent, '--accent-strong': PALETTES[id].dark.accentStrong, '--on-accent': PALETTES[id].dark.onAccent };
      expect(block(pageCss, `:root:not([data-theme='light']) [data-palette='${id}']`)).toEqual(dark);
      expect(block(pageCss, `:root[data-theme='dark'] [data-palette='${id}']`)).toEqual(dark);
    });
  }
  it('the base tokens match src/index.css (light, OS dark, explicit dark)', () => {
    const light = block(indexCss, ':root');
    const osDark = block(indexCss, ":root:not([data-theme='light'])");
    const dark = block(indexCss, ":root[data-theme='dark']");
    const names = { paper: '--paper', surface: '--surface', sunken: '--surface-sunken', ink: '--ink', inkMuted: '--ink-muted', olive: '--olive', onScrim: '--on-scrim', scrim: '--scrim' } as const;
    for (const [k, v] of Object.entries(names) as [keyof typeof names, string][]) {
      expect(light[v], `light ${v}`).toBe(BASE.light[k]);
      expect(osDark[v], `os dark ${v}`).toBe(BASE.dark[k]);
      expect(dark[v], `dark ${v}`).toBe(BASE.dark[k]);
    }
    // The default palette is the app's own accent.
    expect(light['--accent']).toBe(PALETTES.terracotta.light.accent);
    expect(dark['--accent']).toBe(PALETTES.terracotta.dark.accent);
  });
});
