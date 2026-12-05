import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SourceCredit } from './SourcePanel';
import { safeLink } from './sourceView';

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

describe('SourceCredit (a stored source can be written straight to Firestore by any editor)', () => {
  it('a platform post link must be on that platform: a phishing URL labelled as the Instagram post is not rendered', () => {
    const html = renderToStaticMarkup(
      <SourceCredit source={{ platform: 'instagram', url: 'https://evil.example/login', author: 'savta_cooks', authorUrl: 'https://evil.example/@savta' }} />,
    );
    expect(hrefs(html)).toEqual([]);
    expect(html).not.toContain('evil.example');
    expect(html).toContain('savta_cooks'); // the credit itself stays, as text
  });
  it('real platform links are rendered', () => {
    const html = renderToStaticMarkup(
      <SourceCredit source={{ platform: 'instagram', url: 'https://www.instagram.com/reel/C9xYz12AbCd/', author: 'savta_cooks', authorUrl: 'https://www.instagram.com/savta_cooks' }} />,
    );
    expect(hrefs(html)).toEqual(['https://www.instagram.com/savta_cooks', 'https://www.instagram.com/reel/C9xYz12AbCd/']);
    expect(html).toContain('הפוסט ב-Instagram');
  });
  it('a website source links to its own https page', () => {
    const html = renderToStaticMarkup(<SourceCredit source={{ platform: null, url: 'https://www.savta-recipes.co.il/shakshuka', author: 'Savta Rivka', authorUrl: null }} />);
    expect(hrefs(html)).toEqual(['https://www.savta-recipes.co.il/shakshuka']);
  });
  it('never renders javascript:, http: or userinfo links', () => {
    for (const url of ['javascript:alert(1)', 'http://www.savta-recipes.co.il/x', 'https://user@www.savta-recipes.co.il/x']) {
      expect(hrefs(renderToStaticMarkup(<SourceCredit source={{ platform: null, url, author: 'x', authorUrl: null }} />))).toEqual([]);
    }
  });
});

describe('safeLink', () => {
  it('checks the platform when one is given', () => {
    expect(safeLink('https://www.tiktok.com/@a/video/7301234567890123456', 'tiktok')).toBe('https://www.tiktok.com/@a/video/7301234567890123456');
    expect(safeLink('https://www.tiktok.com.evil.example/x', 'tiktok')).toBeNull();
    expect(safeLink('https://evil.example/x', 'youtube')).toBeNull();
  });
});
