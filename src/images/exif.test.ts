/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jpegExif, webpHasExif } from './exif';

type Order = 'II' | 'MM';

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

/** TIFF block with IFD0 holding Orientation and (optionally) a GPSInfo pointer. */
function tiff(order: Order, withGps: boolean): Uint8Array {
  const little = order === 'II';
  const out: number[] = [];
  const w16 = (v: number) => (little ? out.push(v & 0xff, v >> 8) : out.push(v >> 8, v & 0xff));
  const w32 = (v: number) => (little ? out.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24) : out.push(v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff));
  out.push(order.charCodeAt(0), order.charCodeAt(1));
  w16(42);
  w32(8);
  const entries = withGps ? 2 : 1;
  w16(entries);
  w16(0x0112); w16(3); w32(1); w16(6); w16(0); // Orientation = 6
  if (withGps) {
    w16(0x8825); w16(4); w32(1); w32(8 + 2 + entries * 12 + 4); // GPSInfo -> GPS IFD
  }
  w32(0);
  if (withGps) {
    w16(0); // empty GPS IFD
    w32(0);
  }
  return Uint8Array.from(out);
}

function app1(payload: Uint8Array): Uint8Array {
  const length = payload.length + 2;
  return concat(Uint8Array.of(0xff, 0xe1, length >> 8, length & 0xff), payload);
}

function jpeg(...segments: Uint8Array[]): Uint8Array {
  return concat(Uint8Array.of(0xff, 0xd8), ...segments, Uint8Array.of(0xff, 0xd9));
}

function exifJpeg(order: Order, withGps: boolean): Uint8Array {
  return jpeg(app1(concat(ascii('Exif\0\0'), tiff(order, withGps))));
}

describe('jpegExif', () => {
  it('finds GPS in big-endian EXIF', () => {
    expect(jpegExif(exifJpeg('MM', true))).toEqual({ hasExif: true, hasGps: true });
  });

  it('finds GPS in little-endian EXIF', () => {
    expect(jpegExif(exifJpeg('II', true))).toEqual({ hasExif: true, hasGps: true });
  });

  it('reports EXIF without GPS', () => {
    expect(jpegExif(exifJpeg('MM', false))).toEqual({ hasExif: true, hasGps: false });
    expect(jpegExif(exifJpeg('II', false))).toEqual({ hasExif: true, hasGps: false });
  });

  it('reports no EXIF for a plain JPEG', () => {
    expect(jpegExif(jpeg())).toEqual({ hasExif: false, hasGps: false });
    const jfif = Uint8Array.of(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
    expect(jpegExif(jpeg(jfif))).toEqual({ hasExif: false, hasGps: false });
  });

  it('skips a non-EXIF APP1 (XMP) and a JFIF APP0 before the EXIF segment', () => {
    const jfif = Uint8Array.of(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
    const xmp = app1(ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
    const exif = app1(concat(ascii('Exif\0\0'), tiff('MM', true)));
    expect(jpegExif(jpeg(jfif, xmp, exif))).toEqual({ hasExif: true, hasGps: true });
  });

  it('does not look past the start of scan', () => {
    const sos = Uint8Array.of(0xff, 0xda, 0, 4, 0, 0);
    const late = app1(concat(ascii('Exif\0\0'), tiff('MM', true)));
    expect(jpegExif(concat(Uint8Array.of(0xff, 0xd8), sos, late))).toEqual({ hasExif: false, hasGps: false });
  });

  it('never throws on truncated or garbage input', () => {
    const full = exifJpeg('MM', true);
    for (let n = 0; n <= full.length; n++) {
      expect(() => jpegExif(full.subarray(0, n))).not.toThrow();
    }
    const fullLittle = exifJpeg('II', true);
    for (let n = 0; n <= fullLittle.length; n++) {
      expect(() => jpegExif(fullLittle.subarray(0, n))).not.toThrow();
    }
    expect(jpegExif(new Uint8Array(0))).toEqual({ hasExif: false, hasGps: false });
    expect(jpegExif(Uint8Array.of(0xff))).toEqual({ hasExif: false, hasGps: false });
    expect(jpegExif(ascii('definitely not a jpeg'))).toEqual({ hasExif: false, hasGps: false });
    expect(jpegExif(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x45))).toEqual({ hasExif: false, hasGps: false });
    expect(jpegExif(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 0, 0, 0))).toEqual({ hasExif: false, hasGps: false });
    const noise = new Uint8Array(512);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 73 + 41) & 0xff;
    expect(() => jpegExif(noise)).not.toThrow();
  });

  it('a truncated TIFF block is EXIF without GPS, not a crash', () => {
    const header = concat(ascii('Exif\0\0'), tiff('MM', true).subarray(0, 12));
    expect(jpegExif(jpeg(app1(header)))).toEqual({ hasExif: true, hasGps: false });
  });

  it('survives an absurd IFD0 offset', () => {
    const t = tiff('MM', true);
    t.set([0xff, 0xff, 0xff, 0xf0], 4);
    expect(jpegExif(jpeg(app1(concat(ascii('Exif\0\0'), t))))).toEqual({ hasExif: true, hasGps: false });
  });
});

function riff(...chunks: [string, number[]][]): Uint8Array {
  const body = chunks.flatMap(([id, data]) => {
    const size = data.length;
    return [...ascii(id), size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff, ...data, ...(size % 2 ? [0] : [])];
  });
  const total = body.length + 4;
  return Uint8Array.from([...ascii('RIFF'), total & 0xff, (total >> 8) & 0xff, (total >> 16) & 0xff, (total >>> 24) & 0xff, ...ascii('WEBP'), ...body]);
}

describe('webpHasExif', () => {
  it('finds an EXIF chunk, including after an odd-sized chunk', () => {
    expect(webpHasExif(riff(['VP8X', new Array(10).fill(0)], ['EXIF', [1, 2, 3, 4]]))).toBe(true);
    expect(webpHasExif(riff(['VP8 ', [1, 2, 3]], ['EXIF', [1, 2]]))).toBe(true);
  });

  it('is false without an EXIF chunk', () => {
    expect(webpHasExif(riff(['VP8X', new Array(10).fill(0)], ['VP8 ', [1, 2, 3, 4]]))).toBe(false);
  });

  it('never throws on truncated or garbage input', () => {
    const full = riff(['VP8X', new Array(10).fill(0)], ['EXIF', [1, 2, 3, 4]]);
    for (let n = 0; n <= full.length; n++) {
      expect(() => webpHasExif(full.subarray(0, n))).not.toThrow();
    }
    expect(webpHasExif(new Uint8Array(0))).toBe(false);
    expect(webpHasExif(ascii('RIFF....WEBP'))).toBe(false);
    expect(webpHasExif(Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8 '), 0xff, 0xff, 0xff, 0xff]))).toBe(false);
    expect(webpHasExif(ascii('not a webp at all, just text'))).toBe(false);
  });
});

describe('e2e fixtures (generated by scripts/make-gps-fixture.mjs)', () => {
  // vitest runs from the repo root
  const read = (name: string) => new Uint8Array(readFileSync(resolve(process.cwd(), 'e2e', 'fixtures', name)));

  it('gps-photo.jpg carries EXIF with GPS', () => {
    expect(jpegExif(read('gps-photo.jpg'))).toEqual({ hasExif: true, hasGps: true });
  });

  it('tall-photo.jpg and wide-photo.jpg have no EXIF', () => {
    expect(jpegExif(read('tall-photo.jpg'))).toEqual({ hasExif: false, hasGps: false });
    expect(jpegExif(read('wide-photo.jpg'))).toEqual({ hasExif: false, hasGps: false });
  });
});
