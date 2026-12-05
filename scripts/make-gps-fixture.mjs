// Generates the JPEG fixtures used by the photo-upload e2e tests:
//   e2e/fixtures/gps-photo.jpg   2000x1500, EXIF with GPSInfo (31.7767 N, 35.2345 E) + Orientation=1
//   e2e/fixtures/tall-photo.jpg   600x2400, no EXIF
//   e2e/fixtures/wide-photo.jpg  2400x500,  no EXIF
//
// The pixels are drawn on a canvas in Playwright's Chromium and encoded with toDataURL; the EXIF
// APP1 segment is then spliced in with plain byte operations. No new dependencies.
//
//   node scripts/make-gps-fixture.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'e2e', 'fixtures');

const LAT = { ref: 'N', value: 31.7767 };
const LON = { ref: 'E', value: 35.2345 };

/** Decimal degrees -> [[num, den] x3] degrees, minutes, seconds (seconds to 1/10000). */
function toDms(value) {
  const degrees = Math.floor(value);
  const minutesFloat = (value - degrees) * 60;
  const minutes = Math.floor(minutesFloat);
  const seconds = Math.round((minutesFloat - minutes) * 60 * 10000);
  return [
    [degrees, 1],
    [minutes, 1],
    [seconds, 10000],
  ];
}

/** Minimal big-endian EXIF APP1 segment (marker included) with Orientation=1 and a GPS IFD. */
function buildExifSegment() {
  const TYPE_ASCII = 2;
  const TYPE_SHORT = 3;
  const TYPE_LONG = 4;
  const TYPE_RATIONAL = 5;

  const IFD0_OFFSET = 8;
  const IFD0_ENTRIES = 2;
  const GPS_IFD_OFFSET = IFD0_OFFSET + 2 + IFD0_ENTRIES * 12 + 4;
  const GPS_ENTRIES = 4;
  const LAT_OFFSET = GPS_IFD_OFFSET + 2 + GPS_ENTRIES * 12 + 4;
  const LON_OFFSET = LAT_OFFSET + 24;
  const TIFF_LENGTH = LON_OFFSET + 24;

  const tiff = Buffer.alloc(TIFF_LENGTH);
  let p = 0;
  const w16 = (v) => {
    tiff.writeUInt16BE(v, p);
    p += 2;
  };
  const w32 = (v) => {
    tiff.writeUInt32BE(v, p);
    p += 4;
  };
  const entry = (tag, type, count, writeValue) => {
    w16(tag);
    w16(type);
    w32(count);
    writeValue();
  };

  // TIFF header: big-endian, magic 42, IFD0 offset
  tiff.write('MM', p, 'ascii');
  p += 2;
  w16(42);
  w32(IFD0_OFFSET);

  // IFD0 (entries sorted by tag)
  w16(IFD0_ENTRIES);
  entry(0x0112, TYPE_SHORT, 1, () => {
    w16(1); // Orientation: top-left (no rotation)
    p += 2;
  });
  entry(0x8825, TYPE_LONG, 1, () => w32(GPS_IFD_OFFSET)); // GPSInfo pointer
  w32(0); // no IFD1

  // GPS IFD
  w16(GPS_ENTRIES);
  entry(1, TYPE_ASCII, 2, () => {
    tiff.write(`${LAT.ref}\0`, p, 'ascii'); // GPSLatitudeRef
    p += 4;
  });
  entry(2, TYPE_RATIONAL, 3, () => w32(LAT_OFFSET)); // GPSLatitude
  entry(3, TYPE_ASCII, 2, () => {
    tiff.write(`${LON.ref}\0`, p, 'ascii'); // GPSLongitudeRef
    p += 4;
  });
  entry(4, TYPE_RATIONAL, 3, () => w32(LON_OFFSET)); // GPSLongitude
  w32(0);

  for (const dms of [toDms(LAT.value), toDms(LON.value)]) {
    for (const [num, den] of dms) {
      w32(num);
      w32(den);
    }
  }
  if (p !== TIFF_LENGTH) throw new Error(`EXIF layout mismatch: wrote ${p}, expected ${TIFF_LENGTH}`);

  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

/** Insert an APP1 segment after SOI (and after a leading JFIF APP0 if there is one). */
function spliceAfterHeader(jpeg, segment) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('Not a JPEG');
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 2 + 2 + jpeg.readUInt16BE(4);
  return Buffer.concat([jpeg.subarray(0, at), segment, jpeg.subarray(at)]);
}

/** Runs in the browser. Draws deterministic, colourful, non-blank content and returns a JPEG data URL. */
function drawInBrowser({ width, height, seed }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  let state = seed >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#ff7a18');
  gradient.addColorStop(0.35, '#e8318a');
  gradient.addColorStop(0.7, '#3a7bd5');
  gradient.addColorStop(1, '#00c9a7');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const unit = Math.min(width, height);
  for (let i = 0; i < 140; i++) {
    ctx.globalAlpha = 0.25 + rand() * 0.5;
    ctx.fillStyle = `hsl(${Math.floor(rand() * 360)} 85% ${35 + Math.floor(rand() * 40)}%)`;
    ctx.beginPath();
    ctx.arc(rand() * width, rand() * height, unit * (0.02 + rand() * 0.12), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = Math.max(2, unit / 120);
  ctx.strokeStyle = '#ffffff';
  ctx.strokeRect(unit * 0.05, unit * 0.05, width - unit * 0.1, height - unit * 0.1);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(unit / 10)}px sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText(`${width}x${height}`, unit * 0.1, unit * 0.1);

  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Runs in the browser. Decodes the final file to prove it is a real, readable JPEG. */
async function decodeInBrowser(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { imageOrientation: 'from-image' });
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

const FIXTURES = [
  { file: 'gps-photo.jpg', width: 2000, height: 1500, seed: 1, exif: true },
  { file: 'tall-photo.jpg', width: 600, height: 2400, seed: 2, exif: false },
  { file: 'wide-photo.jpg', width: 2400, height: 500, seed: 3, exif: false },
];

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const { file, width, height, seed, exif } of FIXTURES) {
    const dataUrl = await page.evaluate(drawInBrowser, { width, height, seed });
    let jpeg = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (exif) jpeg = spliceAfterHeader(jpeg, buildExifSegment());

    const decoded = await page.evaluate(decodeInBrowser, jpeg.toString('base64'));
    if (decoded.width !== width || decoded.height !== height) {
      throw new Error(`${file}: decoded as ${decoded.width}x${decoded.height}, expected ${width}x${height}`);
    }
    writeFileSync(join(OUT_DIR, file), jpeg);
    console.log(`${file}: ${width}x${height}, ${jpeg.length} bytes${exif ? ', EXIF GPS' : ''}`);
  }
} finally {
  await browser.close();
}
