// Downloads every photo of one family from Cloudinary, plus a manifest.json.
// Zero dependencies (Node 22+).
//
//   CLOUDINARY_CLOUD_NAME=... CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=... \
//     node scripts/backup-cloudinary.mjs <familyId> [outDir]
//
// The API secret is only ever sent as a Basic-auth header to api.cloudinary.com; it is never printed
// and never sent to the download host.
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_RETRIES = 5;
const FAMILY_ID = /^[A-Za-z0-9_-]{1,128}$/;
const CLOUD_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const FORMAT = /^[A-Za-z0-9]{1,10}$/;

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function isValidFamilyId(id) {
  return typeof id === 'string' && FAMILY_ID.test(id);
}

export function basicAuthHeader(apiKey, apiSecret) {
  return `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;
}

async function fetchWithRetry(fetchFn, url, init, sleep) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(url, init);
    if (res.ok) return res;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_RETRIES) {
      throw new Error(`Request failed: HTTP ${res.status} for ${new URL(url).host}${new URL(url).pathname}`);
    }
    await sleep(Math.min(500 * 2 ** attempt, 15000));
  }
}

/** All image resources under families/{familyId}/, every page. */
export async function listResources({ cloudName, apiKey, apiSecret, familyId, fetchFn, sleep = defaultSleep }) {
  if (!isValidFamilyId(familyId)) throw new Error('Invalid familyId');
  if (!CLOUD_NAME.test(cloudName ?? '')) throw new Error('Invalid CLOUDINARY_CLOUD_NAME');
  const base = `https://api.cloudinary.com/v1_1/${cloudName}/resources/image/upload`;
  const headers = { authorization: basicAuthHeader(apiKey, apiSecret) };
  const resources = [];
  let cursor = '';
  do {
    const url = `${base}?prefix=${encodeURIComponent(`families/${familyId}/`)}&max_results=500&next_cursor=${encodeURIComponent(cursor)}`;
    const res = await fetchWithRetry(fetchFn, url, { method: 'GET', headers }, sleep);
    const json = await res.json();
    resources.push(...(json.resources ?? []));
    cursor = json.next_cursor || '';
  } while (cursor !== '');
  return resources;
}

/**
 * Where a resource is stored under outDir. Refuses anything that is not a plain
 * families/{familyId}/... id (no "..", no backslashes, no absolute paths, no odd format).
 */
export function safeLocalPath(outDir, publicId, format, familyId) {
  if (!isValidFamilyId(familyId)) throw new Error('Invalid familyId');
  const prefix = `families/${familyId}/`;
  if (typeof publicId !== 'string' || !publicId.startsWith(prefix) || publicId.length === prefix.length) {
    throw new Error('Refusing public_id outside the family folder');
  }
  if (publicId.includes('..') || publicId.includes('\\') || publicId.includes('\0') || isAbsolute(publicId)) {
    throw new Error('Refusing unsafe public_id');
  }
  if (typeof format !== 'string' || !FORMAT.test(format)) throw new Error('Refusing unsafe format');
  const root = resolve(outDir);
  const target = resolve(join(root, ...publicId.split('/')) + `.${format}`);
  if (!target.startsWith(root + sep)) throw new Error('Refusing path outside the output folder');
  return target;
}

async function sizeIfExists(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return undefined;
  }
}

/** Downloads everything listed; returns counts. Resources with unsafe ids are refused loudly (the run fails). */
export async function downloadAll({ resources, familyId, outDir, fetchFn, sleep = defaultSleep }) {
  let downloaded = 0;
  let skipped = 0;
  const manifest = [];
  for (const r of resources) {
    const target = safeLocalPath(outDir, r.public_id, r.format, familyId);
    manifest.push({
      public_id: r.public_id,
      format: r.format,
      bytes: r.bytes,
      created_at: r.created_at,
      width: r.width,
      height: r.height,
    });
    if ((await sizeIfExists(target)) === r.bytes) {
      skipped++;
      continue;
    }
    if (typeof r.secure_url !== 'string' || !r.secure_url.startsWith('https://')) {
      throw new Error('Resource without an https secure_url');
    }
    // No credentials here: the delivery URL is public.
    const res = await fetchWithRetry(fetchFn, r.secure_url, { method: 'GET' }, sleep);
    const data = Buffer.from(await res.arrayBuffer());
    await mkdir(dirname(target), { recursive: true });
    const tmp = `${target}.part`;
    await writeFile(tmp, data);
    await rename(tmp, target);
    downloaded++;
  }
  await mkdir(resolve(outDir), { recursive: true });
  await writeFile(join(resolve(outDir), 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { downloaded, skipped, total: resources.length };
}

export async function main(argv = process.argv, env = process.env) {
  const familyId = argv[2];
  if (!isValidFamilyId(familyId)) {
    throw new Error('Usage: node scripts/backup-cloudinary.mjs <familyId> [outDir]  (familyId: letters, digits, _ and -)');
  }
  const outDir = argv[3] ?? `backup/cloudinary-${familyId}`;
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = env;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET');
  }
  const resources = await listResources({ cloudName, apiKey, apiSecret, familyId, fetchFn: fetch });
  const { downloaded, skipped, total } = await downloadAll({ resources, familyId, outDir, fetchFn: fetch });
  console.log(`Cloudinary backup in ${outDir}: ${total} photos (${downloaded} downloaded, ${skipped} already there).`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`Backup failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    process.exit(1);
  });
}
