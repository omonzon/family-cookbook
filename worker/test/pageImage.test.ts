import { describe, expect, it } from 'vitest';
import { acceptImageUrl, pickImageUrl } from '../src/pageImage';
import { findRecipes } from '../src/jsonld';
import { instagramImageUrl } from '../src/reels';

// G1 (IMPORT_PLAN): the main photo of a page. A candidate is only ever returned when it is an
// https link on a public host; everything else is dropped. Pure functions, no network.

const PAGE = 'https://www.savta-recipes.co.il/shakshuka';
const ld = (recipe: Record<string, unknown>) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'שקשוקה של סבתא', ...recipe })}</script>`;
const page = (head: string, body = '<h1>שקשוקה</h1>') => `<!doctype html><html lang="he"><head><title>שקשוקה</title>${head}</head><body>${body}</body></html>`;
const pick = (html: string, base = PAGE) => pickImageUrl(html, base, findRecipes(html));

describe('pickImageUrl: JSON-LD Recipe image', () => {
  it('a string', () => {
    expect(pick(page(ld({ image: 'https://cdn.savta-recipes.co.il/shakshuka.jpg' })))).toBe('https://cdn.savta-recipes.co.il/shakshuka.jpg');
  });
  it('an array of strings: the first', () => {
    expect(pick(page(ld({ image: ['https://cdn.savta-recipes.co.il/a.jpg', 'https://cdn.savta-recipes.co.il/b.jpg'] })))).toBe('https://cdn.savta-recipes.co.il/a.jpg');
  });
  it('an ImageObject with url', () => {
    expect(pick(page(ld({ image: { '@type': 'ImageObject', url: 'https://cdn.savta-recipes.co.il/obj.jpg', width: 800, height: 600 } })))).toBe('https://cdn.savta-recipes.co.il/obj.jpg');
  });
  it('several ImageObjects: the one with the largest width', () => {
    const image = [
      { '@type': 'ImageObject', url: 'https://cdn.savta-recipes.co.il/small.jpg', width: 300 },
      { '@type': 'ImageObject', url: 'https://cdn.savta-recipes.co.il/large.jpg', width: 1600 },
      { '@type': 'ImageObject', url: 'https://cdn.savta-recipes.co.il/mid.jpg', width: 800 },
    ];
    expect(pick(page(ld({ image })))).toBe('https://cdn.savta-recipes.co.il/large.jpg');
  });
  it('a relative path is resolved against the page', () => {
    expect(pick(page(ld({ image: '/media/shakshuka.jpg' })))).toBe('https://www.savta-recipes.co.il/media/shakshuka.jpg');
  });
  it('a recipe inside @graph', () => {
    const html = page(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite', name: 'x' }, { '@type': 'Recipe', name: 'שקשוקה', image: ['https://cdn.savta-recipes.co.il/graph.jpg'] }] })}</script>`);
    expect(pick(html)).toBe('https://cdn.savta-recipes.co.il/graph.jpg');
  });
});

describe('pickImageUrl: meta tags', () => {
  it('og:image with a relative path', () => {
    expect(pick(page('<meta property="og:image" content="/img/og-shakshuka.jpg">'))).toBe('https://www.savta-recipes.co.il/img/og-shakshuka.jpg');
  });
  it('og:image:secure_url and a content attribute before the property', () => {
    expect(pick(page('<meta content="https://cdn.savta-recipes.co.il/secure.jpg" property="og:image:secure_url" />'))).toBe('https://cdn.savta-recipes.co.il/secure.jpg');
  });
  it('twitter:image when there is no og:image', () => {
    expect(pick(page('<meta name="twitter:image" content="https://cdn.savta-recipes.co.il/tw.jpg">'))).toBe('https://cdn.savta-recipes.co.il/tw.jpg');
  });
  it('og:image wins over twitter:image', () => {
    expect(pick(page('<meta name="twitter:image" content="https://cdn.savta-recipes.co.il/tw.jpg"><meta property="og:image" content="https://cdn.savta-recipes.co.il/og.jpg">'))).toBe('https://cdn.savta-recipes.co.il/og.jpg');
  });
  it('JSON-LD wins over the meta tags', () => {
    const html = page(`${ld({ image: 'https://cdn.savta-recipes.co.il/ld.jpg' })}<meta property="og:image" content="https://cdn.savta-recipes.co.il/og.jpg">`);
    expect(pick(html)).toBe('https://cdn.savta-recipes.co.il/ld.jpg');
  });
  it('entities in the attribute are decoded', () => {
    expect(pick(page('<meta property="og:image" content="https://cdn.savta-recipes.co.il/a.jpg?w=1200&amp;q=80">'))).toBe('https://cdn.savta-recipes.co.il/a.jpg?w=1200&q=80');
  });
  it('a meta tag in the body is not read', () => {
    expect(pick(page('', '<p>תגובה</p><meta property="og:image" content="https://cdn.savta-recipes.co.il/body.jpg">'))).toBeNull();
  });
});

describe('pickImageUrl: nothing unsafe comes out', () => {
  it('an http: URL is dropped (no upgrade to https)', () => {
    expect(pick(page('<meta property="og:image" content="http://cdn.savta-recipes.co.il/a.jpg">'))).toBeNull();
  });
  it('a URL with user:pass@ is dropped', () => {
    expect(pick(page('<meta property="og:image" content="https://user:pass@cdn.savta-recipes.co.il/a.jpg">'))).toBeNull();
  });
  it('a private-IP or local host is dropped', () => {
    for (const bad of ['https://10.0.0.5/a.jpg', 'https://169.254.169.254/latest/meta-data/', 'https://localhost/a.jpg', 'https://[::1]/a.jpg', 'https://printer.local/a.jpg', 'https://2130706433/a.jpg']) {
      expect(pick(page(`<meta property="og:image" content="${bad}">`)), bad).toBeNull();
    }
  });
  it('a 5000-character URL is dropped', () => {
    expect(pick(page(`<meta property="og:image" content="https://cdn.savta-recipes.co.il/${'a'.repeat(5000)}.jpg">`))).toBeNull();
  });
  it('a javascript:, data: or file: URL is dropped', () => {
    for (const bad of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'file:///etc/passwd']) {
      expect(pick(page(`<meta property="og:image" content="${bad}">`)), bad).toBeNull();
    }
  });
  it('an unusable first candidate does not hide a good second one', () => {
    const html = page(`${ld({ image: 'http://cdn.savta-recipes.co.il/insecure.jpg' })}<meta property="og:image" content="https://cdn.savta-recipes.co.il/og.jpg">`);
    expect(pick(html)).toBe('https://cdn.savta-recipes.co.il/og.jpg');
  });
  it('no image at all → null', () => {
    expect(pick(page(''))).toBeNull();
    expect(pick(page(ld({ image: 17 })))).toBeNull();
    expect(pick(page(ld({ image: { '@type': 'ImageObject' } })))).toBeNull();
  });
  it('never throws on broken markup or a broken base URL', () => {
    expect(pick('<meta property="og:image" content="', PAGE)).toBeNull();
    expect(pickImageUrl(page('<meta property="og:image" content="/a.jpg">'), 'not a url', [])).toBeNull();
  });
});

describe('acceptImageUrl: the one gate every source goes through', () => {
  it('accepts a public https URL and returns it normalised', () => {
    expect(acceptImageUrl('https://p16-sign.tiktokcdn.com/obj/tos-maliva/abc~tplv-photomode.jpeg?x=1')).toBe('https://p16-sign.tiktokcdn.com/obj/tos-maliva/abc~tplv-photomode.jpeg?x=1');
  });
  it('refuses a non-string, an empty string and a blocked host', () => {
    expect(acceptImageUrl(undefined)).toBeNull();
    expect(acceptImageUrl('')).toBeNull();
    expect(acceptImageUrl('https://127.0.0.1/a.jpg')).toBeNull();
  });
});

describe('instagramImageUrl: the main picture of the embed page', () => {
  const embed = (img: string) => `<html><body><div class="Embed"><div class="EmbeddedMedia"><img class="EmbeddedMediaImage" alt="" src="${img}"></div><div class="Caption"><a class="CaptionUsername" href="https://www.instagram.com/savta_cooks/">savta_cooks</a> עוגה</div></div></body></html>`;
  it('accepts scontent.cdninstagram.com and fbcdn.net (entities decoded)', () => {
    expect(instagramImageUrl(embed('https://scontent.cdninstagram.com/v/t51/abc.jpg?stp=dst-jpg&amp;_nc_ht=scontent.cdninstagram.com'))).toBe('https://scontent.cdninstagram.com/v/t51/abc.jpg?stp=dst-jpg&_nc_ht=scontent.cdninstagram.com');
    expect(instagramImageUrl(embed('https://scontent-lhr8-1.xx.fbcdn.net/v/t51/abc.jpg'))).toBe('https://scontent-lhr8-1.xx.fbcdn.net/v/t51/abc.jpg');
  });
  it('rejects any other host, even one that only contains the name', () => {
    expect(instagramImageUrl(embed('https://evil.example-food.co.il/a.jpg'))).toBeNull();
    expect(instagramImageUrl(embed('https://cdninstagram.com.evil.example-food.co.il/a.jpg'))).toBeNull();
    expect(instagramImageUrl(embed('https://evilcdninstagram.com/a.jpg'))).toBeNull();
  });
  it('rejects http and a missing image', () => {
    expect(instagramImageUrl(embed('http://scontent.cdninstagram.com/a.jpg'))).toBeNull();
    expect(instagramImageUrl('<html><body><div class="Caption">x</div></body></html>')).toBeNull();
  });
  it('only the element whose class holds EmbeddedMediaImage counts (not the avatar)', () => {
    const html = '<img class="Avatar" src="https://scontent.cdninstagram.com/avatar.jpg"><img class="x EmbeddedMediaImage y" src="https://scontent.cdninstagram.com/main.jpg">';
    expect(instagramImageUrl(html)).toBe('https://scontent.cdninstagram.com/main.jpg');
  });
});
