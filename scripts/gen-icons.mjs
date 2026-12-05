// Generates the app icons in public/icons/ from the brand artwork.
//   node scripts/gen-icons.mjs [source.png]
// Source: assets/brand/family_cooks_icone.png (2048×2048), a rounded-square tile with a thin
// light border on a dark background with a ~18% margin. Small sizes use the tile alone, so the
// art stays legible; the maskable icon keeps the dark margin, which holds the art inside the
// 80% safe zone that Android crops to.
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const SRC = process.argv[2] ?? 'assets/brand/family_cooks_icone.png';
const OUT = 'public/icons';
/** The dark background behind the tile, used to make the opaque icons fully opaque. */
const BG = '#1c1a17';

/** The tile: the bounding box of the bright border, found from the pixels, plus its corner radius. */
async function findTile(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const bright = (x, y) => {
    const i = (y * width + x) * channels;
    return Math.max(data[i], data[i + 1], data[i + 2]) > 110;
  };
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!bright(x, y)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) throw new Error('no tile found in the artwork');
  // Make it square (the art is), centred on the box.
  const side = Math.max(right - left + 1, bottom - top + 1);
  const cx = (left + right + 1) / 2;
  const cy = (top + bottom + 1) / 2;
  const box = { left: Math.round(cx - side / 2), top: Math.round(cy - side / 2), width: side, height: side };
  // Corner radius: where the border's top edge starts, measured from the tile's side.
  let firstTop = right;
  for (let x = left; x <= right; x++) {
    if (bright(x, top + 1) || bright(x, top)) {
      firstTop = x;
      break;
    }
  }
  const radius = Math.max(0, firstTop - left);
  return { box, radius: radius / side };
}

const roundedMask = (size, r) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r * size}" ry="${r * size}"/></svg>`);

/** The tile at `size`, corners outside the rounded square made transparent. */
async function tileIcon(tile, radius, size) {
  const resized = await sharp(tile).resize(size, size, { kernel: 'lanczos3' }).png().toBuffer();
  return sharp(resized)
    .composite([{ input: roundedMask(size, radius), blend: 'dest-in' }])
    .png({ compressionLevel: 9, palette: true, quality: 90, effort: 10 })
    .toBuffer();
}

/** ICO with PNG entries (valid since Windows Vista; every current browser reads it). */
function ico(pngs) {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, buf }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(buf.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += buf.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.buf)]);
}

const { box, radius } = await findTile(SRC);
console.log(`tile ${box.width}px at ${box.left},${box.top}, corner radius ${(radius * 100).toFixed(1)}%`);
const tile = await sharp(SRC).extract(box).png().toBuffer();
mkdirSync(OUT, { recursive: true });
const write = (name, buf) => {
  writeFileSync(`${OUT}/${name}`, buf);
  console.log(`wrote ${OUT}/${name} (${(buf.length / 1024).toFixed(1)} KB)`);
};

const favicons = [];
for (const size of [16, 32, 48]) {
  const buf = await tileIcon(tile, radius, size);
  favicons.push({ size, buf });
  write(`favicon-${size}.png`, buf);
}
write('favicon.ico', ico(favicons));

// iOS rounds the corners itself and shows transparency as black: opaque, the tile edge to edge.
write(
  'apple-touch-icon.png',
  await sharp(tile).resize(180, 180, { kernel: 'lanczos3' }).flatten({ background: BG }).removeAlpha().png({ compressionLevel: 9, palette: true, quality: 90, effort: 10 }).toBuffer(),
);

for (const size of [192, 512]) write(`icon-${size}.png`, await tileIcon(tile, radius, size));

// Maskable: the whole artwork, dark margin included, opaque.
write(
  'icon-maskable-512.png',
  await sharp(SRC).resize(512, 512, { kernel: 'lanczos3' }).flatten({ background: BG }).removeAlpha().png({ compressionLevel: 9, palette: true, quality: 90, effort: 10 }).toBuffer(),
);
