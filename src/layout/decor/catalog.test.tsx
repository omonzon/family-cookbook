import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DECOR_IDS, ILLUSTRATION_IDS } from '../../model/layout';
import { DECOR_CATALOG } from './catalog';
import { ILLUSTRATIONS } from './illustrations';

describe('decoration catalogue', () => {
  it('covers exactly the ids the layout schema allows', () => {
    expect(DECOR_CATALOG.map((d) => d.id).sort()).toEqual([...DECOR_IDS].sort());
    expect(ILLUSTRATIONS.map((i) => i.id)).toEqual([...ILLUSTRATION_IDS]);
  });
  it('about 20 original illustrations plus Lucide and Phosphor icons, each with a Hebrew name', () => {
    expect(DECOR_CATALOG.filter((d) => d.source === 'original')).toHaveLength(20);
    expect(DECOR_CATALOG.some((d) => d.source === 'lucide')).toBe(true);
    expect(DECOR_CATALOG.some((d) => d.source === 'phosphor')).toBe(true);
    for (const d of DECOR_CATALOG) expect(d.label).toMatch(/[֐-׿]/);
  });
  it('every decoration is a hidden SVG in currentColor (follows the dark theme)', () => {
    for (const d of DECOR_CATALOG) {
      const html = renderToStaticMarkup(<>{d.render('size-8')}</>);
      expect(html, d.id).toMatch(/^<svg/);
      expect(html, d.id).toContain('aria-hidden="true"');
      expect(html, d.id).toContain('currentColor');
      expect(html, d.id).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(|style=/i);
    }
  });
});
