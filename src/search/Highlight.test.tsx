import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Highlight } from './Highlight';

describe('<Highlight>', () => {
  it('wraps hits in <mark> inside a <bdi>', () => {
    const html = renderToStaticMarkup(<Highlight text="עוּגַת שְׁמָרִים" terms={['שמרים']} />);
    expect(html).toBe('<bdi>עוּגַת <mark class="rounded bg-olive-soft px-0.5 text-ink">שְׁמָרִים</mark></bdi>');
  });

  it('renders plain text without terms', () => {
    expect(renderToStaticMarkup(<Highlight text="מרק עוף" terms={[]} />)).toBe('<bdi>מרק עוף</bdi>');
  });

  it('escapes markup instead of rendering it', () => {
    const html = renderToStaticMarkup(<Highlight text={'<script>alert(1)</script> מרק'} terms={['מרק']} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
