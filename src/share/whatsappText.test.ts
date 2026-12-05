import { describe, expect, it } from 'vitest';
import { CONTINUE_LABEL, SHARE_MAX_CHARS, capShareText, plainForWhatsApp } from './whatsappText';

const URL = 'https://my-family-cooks.web.app/#/recipe/rShakshuka000000001';

describe('plainForWhatsApp: user text must not turn into WhatsApp formatting', () => {
  it('leaves ordinary Hebrew text alone', () => {
    expect(plainForWhatsApp('שקשוקה של סבתא רחל (חריפה)')).toBe('שקשוקה של סבתא רחל (חריפה)');
    expect(plainForWhatsApp('')).toBe('');
  });

  it('removes * _ ~ and backtick as formatting, keeping them readable', () => {
    for (const bad of ['*', '_', '~', '`']) {
      const out = plainForWhatsApp(`עוגה ${bad}חמה${bad} מאוד`);
      expect(out).not.toContain(bad);
      expect(out).toHaveLength(`עוגה ${bad}חמה${bad} מאוד`.length); // one-for-one look-alikes
    }
  });

  it('a title that tries to bold the whole message cannot break out of the app markers', () => {
    const title = '*מבצע* _חם_ ~ישן~ `קוד`';
    const line = `🍲 *${plainForWhatsApp(title)}*`;
    expect(line.match(/\*/g)).toHaveLength(2);
    expect(line).not.toMatch(/[_~`]/);
  });

  it('keeps links intact (an underscore inside a URL is not formatting)', () => {
    const text = 'ראו https://example.com/my_recipe_page?a=1 ו-*בונוס*';
    const out = plainForWhatsApp(text);
    expect(out).toContain('https://example.com/my_recipe_page?a=1');
    expect(out).not.toContain('*');
  });
});

describe('capShareText', () => {
  it('returns short text untouched', () => {
    const text = '🍲 *מרק עוף*\n• כרוב';
    expect(capShareText(text, { url: URL })).toBe(text);
    expect(capShareText('', { url: URL })).toBe('');
  });

  it('cuts at a line boundary and ends with the continue line plus the link', () => {
    const lines = ['🍲 *מרק עוף של סבתא*', '', '*מצרכים:*'];
    for (let i = 0; i < 200; i++) lines.push(`• ${i + 1} כוסות ירקות קצוצים דק למרק`);
    const out = capShareText(lines.join('\n'), { url: URL });
    expect(out.length).toBeLessThanOrEqual(SHARE_MAX_CHARS);
    expect(out.length).toBeGreaterThan(SHARE_MAX_CHARS - 120);
    expect(out.endsWith(`${CONTINUE_LABEL}\n${URL}`)).toBe(true);
    expect(CONTINUE_LABEL).toBe('…ההמשך באתר:');
    const kept = out.slice(0, out.indexOf(`\n\n${CONTINUE_LABEL}`)).split('\n');
    // Every kept line is one of the original lines, whole.
    for (const l of kept) expect(lines).toContain(l);
  });

  it('never ends the kept text on a blank line or a dangling heading', () => {
    const filler = 'א'.repeat(60);
    const lines = ['🍲 *מנה*', ''];
    while (lines.join('\n').length < SHARE_MAX_CHARS - 150) lines.push(`• ${filler}`);
    lines.push('', '*אופן ההכנה:*', '1. ' + 'ב'.repeat(400));
    const out = capShareText(lines.join('\n'), { url: URL });
    expect(out).not.toContain('אופן ההכנה');
    expect(out).not.toMatch(/\n\n\n/);
    expect(out.endsWith(`${CONTINUE_LABEL}\n${URL}`)).toBe(true);
  });

  it('a single huge first line is cut inside the line, with an ellipsis', () => {
    const out = capShareText('🍲 *' + 'ש'.repeat(5000) + '*', { url: URL });
    expect(out.length).toBeLessThanOrEqual(SHARE_MAX_CHARS);
    expect(out).toContain('…\n\n' + CONTINUE_LABEL);
    expect(out.endsWith(URL)).toBe(true);
  });

  it('never cuts inside a surrogate pair, an emoji sequence or a Hebrew letter with niqqud', () => {
    const family = '👨‍👩‍👧‍👦'; // ZWJ sequence, 11 UTF-16 units
    for (let pad = 0; pad < 14; pad++) {
      const text = 'ת'.repeat(1300 + pad) + family.repeat(40) + 'בְּ'.repeat(200);
      const out = capShareText(text, { url: URL });
      const body = out.slice(0, out.indexOf('…\n\n'));
      // No lone surrogate anywhere.
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out)).toBe(false);
      // The family emoji is whole or absent: its pieces are never left over.
      const stripped = body.replaceAll(family, '');
      expect(stripped).not.toMatch(/[\u{1F468}\u{1F469}\u{1F467}\u{1F466}‍]/u);
      expect(out.length).toBeLessThanOrEqual(SHARE_MAX_CHARS);
    }
  });

  it('without a link the cut text just ends with an ellipsis', () => {
    const lines = Array.from({ length: 300 }, (_, i) => `• פריט מספר ${i}`);
    const out = capShareText(lines.join('\n'), {});
    expect(out.length).toBeLessThanOrEqual(SHARE_MAX_CHARS);
    expect(out.endsWith('\n\n…')).toBe(true);
    expect(out).not.toContain(CONTINUE_LABEL);
  });

  it('keeps a trailing line (the nutrition disclaimer) when the kept text needs it, within the limit', () => {
    const lines = ['📅 *תפריט*', '  ⚡ סה״כ ליום: 600 קק"ל'];
    for (let i = 0; i < 200; i++) lines.push(`• ארוחה ${i}`);
    const disclaimer = 'הערכה בלבד, אינה ייעוץ תזונתי';
    const out = capShareText(lines.join('\n'), { url: URL, tail: disclaimer, tailWhen: (b) => b.includes('⚡') });
    expect(out.length).toBeLessThanOrEqual(SHARE_MAX_CHARS);
    expect(out).toContain(`\n\n${disclaimer}\n\n${CONTINUE_LABEL}\n${URL}`);
    const noNut = capShareText(lines.slice(2).join('\n'), { url: URL, tail: disclaimer, tailWhen: (b) => b.includes('⚡') });
    expect(noNut).not.toContain(disclaimer);
  });

  it('honours a custom limit', () => {
    const out = capShareText('א\n'.repeat(500), { url: URL, max: 200 });
    expect(out.length).toBeLessThanOrEqual(200);
  });
});
