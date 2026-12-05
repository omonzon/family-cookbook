import { describe, expect, it } from 'vitest';
import { CLOUDINARY_DELIVERY, DEFAULT_WIDTHS, LIST_WIDTHS, imageUrl, isValidPublicId, srcSet } from './cloudinary';

const CLOUD = 'demo-cloud';
const COVER = 'families/fA7kQ2mZ9xLp3Rt8Wv1N/cover_x9Kq2LmZ';
const NESTED = 'families/fA7kQ2mZ9xLp3Rt8Wv1N/steps/step_Lm3Zq8Kx';

describe('imageUrl', () => {
  it('builds a plain limited-width url', () => {
    expect(imageUrl(CLOUD, COVER, { width: 640 })).toBe(
      `${CLOUDINARY_DELIVERY}/demo-cloud/image/upload/f_auto,q_auto,c_limit,w_640/${COVER}`,
    );
  });

  it('adds aspect ratio with smart gravity and defaults to fill', () => {
    expect(imageUrl(CLOUD, COVER, { width: 960, aspect: [4, 3] })).toBe(
      `${CLOUDINARY_DELIVERY}/demo-cloud/image/upload/f_auto,q_auto,c_fill,w_960,ar_4:3,g_auto/${COVER}`,
    );
  });

  it('honours an explicit crop and keeps slashes between nested segments', () => {
    const url = imageUrl(CLOUD, NESTED, { width: 320, aspect: [1, 1], crop: 'limit' });
    expect(url).toBe(
      `${CLOUDINARY_DELIVERY}/demo-cloud/image/upload/f_auto,q_auto,c_limit,w_320,ar_1:1,g_auto/${NESTED}`,
    );
  });

  it('rejects junk and traversal public ids', () => {
    const bad = [
      '',
      'cover_x9Kq2LmZ',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N',
      'families//cover',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/../other/cover',
      'families/../secrets/cover',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/a//b',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/cover.jpg',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/cover?x=1',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/עוגה',
      'families/fA7kQ2mZ9xLp3Rt8Wv1N/a b',
      'http://evil.example/families/x/y',
      `families/${'a'.repeat(129)}/cover`,
      `families/fam/${'a'.repeat(201)}`,
    ];
    for (const id of bad) {
      expect(isValidPublicId(id), id).toBe(false);
      expect(() => imageUrl(CLOUD, id, { width: 320 }), id).toThrow();
    }
  });

  it('rejects invalid cloud names and sizes', () => {
    expect(() => imageUrl('evil.com/x', COVER, { width: 320 })).toThrow();
    expect(() => imageUrl('', COVER, { width: 320 })).toThrow();
    expect(() => imageUrl(CLOUD, COVER, { width: 0 })).toThrow();
    expect(() => imageUrl(CLOUD, COVER, { width: 12.5 })).toThrow();
    expect(() => imageUrl(CLOUD, COVER, { width: 320, aspect: [0, 3] })).toThrow();
  });
});

describe('srcSet', () => {
  it('lists every default width with a w descriptor', () => {
    const set = srcSet(CLOUD, COVER);
    const entries = set.split(', ');
    expect(entries).toHaveLength(DEFAULT_WIDTHS.length);
    expect(DEFAULT_WIDTHS).toEqual([320, 480, 640, 960, 1280, 1600]);
    expect(entries[0]).toBe(`${imageUrl(CLOUD, COVER, { width: 320 })} 320w`);
    expect(entries[5]).toBe(`${imageUrl(CLOUD, COVER, { width: 1600 })} 1600w`);
  });

  it('passes aspect through and accepts custom widths', () => {
    const set = srcSet(CLOUD, COVER, [400, 800], { aspect: [16, 9] });
    expect(set).toBe(
      [
        `${imageUrl(CLOUD, COVER, { width: 400, aspect: [16, 9] })} 400w`,
        `${imageUrl(CLOUD, COVER, { width: 800, aspect: [16, 9] })} 800w`,
      ].join(', '),
    );
  });

  it('throws on empty widths and bad ids', () => {
    expect(() => srcSet(CLOUD, COVER, [])).toThrow();
    expect(() => srcSet(CLOUD, 'families/x/../y', [320])).toThrow();
  });
});

describe('list-sized images (UX A6)', () => {
  it('LIST_WIDTHS stays at or below 640 CSS px and is a subset of the default ladder', () => {
    expect([...LIST_WIDTHS]).toEqual([320, 480, 640]);
    expect(Math.max(...LIST_WIDTHS)).toBeLessThanOrEqual(640);
    for (const w of LIST_WIDTHS) expect(DEFAULT_WIDTHS).toContain(w);
    // Full-page images keep the whole ladder.
    expect(Math.max(...DEFAULT_WIDTHS)).toBe(1600);
  });
  it('a srcSet built with the list widths has no entry above 640', () => {
    const set = srcSet(CLOUD, COVER, LIST_WIDTHS, { aspect: [4, 3], crop: 'fill' });
    const widths = [...set.matchAll(/ (\d+)w(?:,|$)/g)].map((m) => Number(m[1]));
    expect(widths).toEqual([320, 480, 640]);
    expect(set).not.toMatch(/w_(960|1280|1600)/);
  });
});
