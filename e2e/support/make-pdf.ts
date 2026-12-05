// A minimal valid N-page PDF built in memory (no PDF library): a header, a catalog, a pages tree,
// one content stream per page drawing "Page k" in Helvetica, and a correct xref table. For the cookbook
// import tests (IMPORT_PLAN F, "Test PDF"): the fake AI answers by the window it is shown, so the pages
// only need to exist and be readable by pdf.js.

/** Where a dish photo "is" on every page (a red box), as fractions of the page: the same box the fake AI names as a cover. */
export const DISH_BOX = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 } as const;

const W = 612;
const H = 792;

function pageContent(k: number, label: string): string {
  const { x, y, w, h } = DISH_BOX;
  // PDF's origin is the bottom-left corner; the box's y is measured from the top.
  const left = (x * W).toFixed(1);
  const bottom = ((1 - y - h) * H).toFixed(1);
  const width = (w * W).toFixed(1);
  const height = (h * H).toFixed(1);
  const text = `${label} ${k}`.replace(/[()\\]/g, '');
  return `0.86 0.1 0.1 rg ${left} ${bottom} ${width} ${height} re f 0 g BT /F1 28 Tf 72 730 Td (${text}) Tj ET`;
}

/**
 * `pages` pages, page k showing "Page k" (or `${label} k`). Returns the bytes. The text is plain Latin
 * (Helvetica without an embedded font): the AI in the e2e is a fake and never reads it.
 */
export function makeBookPdf(pages: number, label = 'Page'): Buffer {
  if (!Number.isInteger(pages) || pages < 1 || pages > 2000) throw new Error('pages must be a whole number from 1 to 2000');
  // Objects: 1 catalog, 2 pages tree, 3 font, then (page, content) pairs from 4.
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let k = 1; k <= pages; k++) {
    const content = pageContent(k, label);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${5 + (k - 1) * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Latin-1 only: one character is one byte, so the offsets above are byte offsets.
  return Buffer.from(out, 'latin1');
}
