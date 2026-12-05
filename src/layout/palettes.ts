import type { PaletteId } from '../model/layout';

// Accent palettes for recipe pages (PLAN.md §13א: a fixed set, checked for contrast in both
// themes). page.css applies them as custom properties on the page; palettes.test.ts checks that
// page.css matches these values and that every pair used as text or UI meets WCAG AA.

export interface PaletteColors {
  /** Large text (step numbers), borders, the band behind headings. ≥3:1 on the page backgrounds. */
  accent: string;
  /** Normal-size text (quantities, links, subheadings). ≥4.5:1 on the page backgrounds. */
  accentStrong: string;
  /** Text on `accent` (band headings). ≥4.5:1. */
  onAccent: string;
}

export interface Palette {
  id: PaletteId;
  label: string;
  light: PaletteColors;
  dark: PaletteColors;
}

export const PALETTES: Record<PaletteId, Palette> = {
  terracotta: {
    id: 'terracotta',
    label: 'טרקוטה',
    light: { accent: '#a8482a', accentStrong: '#8c3a20', onAccent: '#fffdf8' },
    dark: { accent: '#e8916b', accentStrong: '#f2a582', onAccent: '#1e1a17' },
  },
  olive: {
    id: 'olive',
    label: 'זית',
    light: { accent: '#5f6b2d', accentStrong: '#4a5422', onAccent: '#fffdf8' },
    dark: { accent: '#b7c483', accentStrong: '#cbd69c', onAccent: '#1e1a17' },
  },
  plum: {
    id: 'plum',
    label: 'שזיף',
    light: { accent: '#8a3b62', accentStrong: '#6e2c4d', onAccent: '#fffdf8' },
    dark: { accent: '#e39cc0', accentStrong: '#efb7d3', onAccent: '#1e1a17' },
  },
  teal: {
    id: 'teal',
    label: 'ים',
    light: { accent: '#23706f', accentStrong: '#1a5756', onAccent: '#fffdf8' },
    dark: { accent: '#7cc8c4', accentStrong: '#9ed8d4', onAccent: '#1e1a17' },
  },
  honey: {
    id: 'honey',
    label: 'דבש',
    light: { accent: '#8a5a12', accentStrong: '#6f470c', onAccent: '#fffdf8' },
    dark: { accent: '#e2b25c', accentStrong: '#ecc57f', onAccent: '#1e1a17' },
  },
};

/** Page backgrounds and fixed text tokens from src/index.css (the test checks they match). */
export const BASE = {
  light: { paper: '#fbf6ec', surface: '#fffdf8', sunken: '#f3eadb', ink: '#2a211b', inkMuted: '#5b4f45', olive: '#56622a', onScrim: '#fffdf8', scrim: 'rgb(28 22 18 / 62%)' },
  dark: { paper: '#1e1a17', surface: '#282220', sunken: '#171412', ink: '#f2e9dc', inkMuted: '#c7b9a8', olive: '#b7c483', onScrim: '#fffdf8', scrim: 'rgb(10 8 6 / 66%)' },
} as const;

// ---------- WCAG 2.x contrast ----------
type Rgba = [number, number, number, number];

export function parseColor(c: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(c);
  if (hex?.[1]) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ (\d+)%)?\)$/.exec(c);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4]) / 100];
  throw new Error(`unsupported colour ${c}`);
}

/** `top` (possibly translucent) composited over an opaque `bottom`. */
export function over(top: string, bottom: string): string {
  const [r, g, b, a] = parseColor(top);
  const [R, G, B] = parseColor(bottom);
  const mix = (x: number, y: number) => Math.round(x * a + y * (1 - a));
  return `#${[mix(r, R), mix(g, G), mix(b, B)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function luminance(c: string): number {
  const [r, g, b] = parseColor(c).map((v, i) => (i < 3 ? v / 255 : v)) as Rgba;
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
