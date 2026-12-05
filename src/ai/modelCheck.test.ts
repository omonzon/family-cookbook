import { describe, expect, it } from 'vitest';
import { looksLikeGeminiKey } from './aiKeyFormat';
import { runGeminiModelCheck } from './modelCheck';
import { scaleMinutes } from '../calc';
import { extractIframeUrls } from '../../worker/src/jsonld';

describe('looksLikeGeminiKey', () => {
  it('accepts AIzaSy and AQ. keys and rejects malformed strings', () => {
    expect(looksLikeGeminiKey('AIzaSyA12345678901234567890123456789012')).toBe(true);
    expect(looksLikeGeminiKey('AQ.Ab8RN6L123456789012345678901234567890')).toBe(true);
    expect(looksLikeGeminiKey('short')).toBe(false);
    expect(looksLikeGeminiKey('')).toBe(false);
  });
});

describe('runGeminiModelCheck', () => {
  it('probes candidate models and picks the strongest available model', async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('gemini-2.5-flash:')) {
        return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
      }
      if (url.includes('gemini-flash-lite-latest:')) {
        return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const record = await runGeminiModelCheck('AIzaSyA12345678901234567890123456789012', 'free', { fetchImpl: fakeFetch });
    expect(record.detectedTier).toBe('free');
    expect(record.chosenModels.extract).toBe('gemini-2.5-flash');
    expect(record.chosenModels.chat).toBe('gemini-2.5-flash');
  });
});

describe('scaleMinutes', () => {
  it('scales prep and cook times smoothly when servings change', () => {
    expect(scaleMinutes(20, 1, 'prep')).toBe(20);
    expect(scaleMinutes(20, 2, 'prep')).toBe(40);
    expect(scaleMinutes(20, 2, 'cook')).toBe(30);
    expect(scaleMinutes(30, 0.5, 'cook')).toBeLessThan(30);
    expect(scaleMinutes(null, 2, 'prep')).toBeNull();
  });
});

describe('extractIframeUrls', () => {
  it('extracts embedded recipe iframe URLs and ignores tracker/video iframes', () => {
    const html = `
      <html>
        <body>
          <iframe src="https://www.youtube.com/embed/abc123"></iframe>
          <iframe src="/recipes/card-frame.html"></iframe>
          <iframe data-src="https://cdn.recipes-blog.example/steps/42"></iframe>
        </body>
      </html>
    `;
    expect(extractIframeUrls(html, 'https://recipes-blog.example/post/1')).toEqual([
      'https://recipes-blog.example/recipes/card-frame.html',
      'https://cdn.recipes-blog.example/steps/42',
    ]);
  });
});
