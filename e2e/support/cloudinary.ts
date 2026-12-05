import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../../scripts/e2e-ports.mjs';

// Browser-side Cloudinary for e2e: uploads to api.cloudinary.com and deliveries from
// res.cloudinary.com are answered by Playwright (the CSP still applies: only those hosts).

export interface CapturedUpload {
  fields: Record<string, string>;
  file: Buffer;
  fileType: string;
  publicId: string;
}

const FIXTURES = path.resolve('e2e/fixtures');
const fixture = (name: string) => readFileSync(path.join(FIXTURES, name));

/** Splits a multipart/form-data body into text fields and the file part. */
function parseMultipart(body: Buffer, contentType: string): { fields: Record<string, string>; file: Buffer; fileType: string } {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const b = `--${boundary?.[1] ?? boundary?.[2] ?? ''}`;
  const fields: Record<string, string> = {};
  let file = Buffer.alloc(0);
  let fileType = '';
  let start = body.indexOf(b);
  while (start !== -1) {
    const next = body.indexOf(b, start + b.length);
    if (next === -1) break;
    const part = body.subarray(start + b.length + 2, next - 2); // skip CRLF after boundary and before next
    const split = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, split).toString('utf8');
    const content = part.subarray(split + 4);
    const name = /name="([^"]+)"/.exec(head)?.[1] ?? '';
    if (/filename="/.test(head)) {
      file = Buffer.from(content);
      fileType = /Content-Type: ([^\r\n]+)/i.exec(head)?.[1] ?? '';
    } else if (name) {
      fields[name] = content.toString('utf8');
    }
    start = next;
  }
  return { fields, file, fileType };
}

export interface FakeCloudinaryOptions {
  /**
   * IMPORT_PLAN G4: uploads of a kind (the signed `tags` field: `cover`, `scan`, …) that fail with a
   * non-retryable 400 before they are stored, as many times as given. e.g. `{ cover: 1 }`: the first
   * cover upload fails and the next one works.
   */
  failFirst?: Record<string, number>;
}

/** Intercepts Cloudinary for this browser context; returns the uploads it received. */
export async function fakeCloudinary(ctx: BrowserContext, opts: FakeCloudinaryOptions = {}): Promise<CapturedUpload[]> {
  const uploads: CapturedUpload[] = [];
  const failures = { ...opts.failFirst };
  let n = 0;
  await ctx.route('https://api.cloudinary.com/v1_1/*/image/upload', async (route) => {
    const req = route.request();
    const { fields, file, fileType } = parseMultipart(req.postDataBuffer() ?? Buffer.alloc(0), req.headers()['content-type'] ?? '');
    const kind = fields.tags ?? '';
    if ((failures[kind] ?? 0) > 0) {
      failures[kind] = (failures[kind] ?? 0) - 1;
      await route.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":{"message":"Invalid image file"}}' });
      return;
    }
    n += 1;
    const signedOk = Boolean(fields.signature && fields.api_key && fields.timestamp && fields.folder?.startsWith('families/'));
    if (!signedOk) {
      await route.fulfill({ status: 401, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":{"message":"Invalid Signature"}}' });
      return;
    }
    const publicId = `${fields.folder}/e2e_${fields.tags}_${n}_${Date.now().toString(36)}`;
    uploads.push({ fields, file, fileType, publicId });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ public_id: publicId, width: 1600, height: 1200, format: 'webp', bytes: file.length }),
    });
  });
  // Delivery: a real image whose shape follows the public_id (tall/wide), so extreme originals
  // can be checked against the page's fixed aspect boxes.
  await ctx.route('https://res.cloudinary.com/**', async (route) => {
    const url = route.request().url();
    const body = url.includes('tall') ? fixture('tall-photo.jpg') : url.includes('wide') ? fixture('wide-photo.jpg') : fixture('gps-photo.jpg');
    await route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body });
  });
  return uploads;
}

/** Public ids the Worker asked (the fake admin API) to destroy. */
export async function destroyedIds(): Promise<string[]> {
  const res = await fetch(`${e2eOrigin(E2E_PORTS.fakeCloudinary)}/__destroyed`);
  return (await res.json()) as string[];
}
