import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  basicAuthHeader,
  downloadAll,
  isValidFamilyId,
  listResources,
  safeLocalPath,
  type CloudinaryResource,
  type FetchFn,
} from './backup-cloudinary.mjs';

const noSleep = (): Promise<void> => Promise.resolve();
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const FAMILY = 'fam_Ab3-9';

function resource(name: string, bytes: number): CloudinaryResource {
  return {
    public_id: `families/${FAMILY}/${name}`,
    format: 'jpg',
    bytes,
    created_at: '2026-02-03T04:05:06Z',
    width: 800,
    height: 600,
    secure_url: `https://res.cloudinary.com/democloud/image/upload/v1/families/${FAMILY}/${name}.jpg`,
  };
}

describe('isValidFamilyId', () => {
  it('accepts generated ids and rejects traversal-ish or empty input', () => {
    expect(isValidFamilyId('fam_Ab3-9')).toBe(true);
    expect(isValidFamilyId('')).toBe(false);
    expect(isValidFamilyId('a/b')).toBe(false);
    expect(isValidFamilyId('..')).toBe(false);
    expect(isValidFamilyId('משפחה')).toBe(false);
    expect(isValidFamilyId('x'.repeat(129))).toBe(false);
    expect(isValidFamilyId(undefined)).toBe(false);
  });
});

describe('basicAuthHeader', () => {
  it('is Basic base64(key:secret)', () => {
    expect(basicAuthHeader('key1', 'sec:ret')).toBe(`Basic ${Buffer.from('key1:sec:ret').toString('base64')}`);
  });
});

describe('listResources', () => {
  it('pages through next_cursor with basic auth and the family prefix', async () => {
    const calls: { url: string; auth: string | undefined }[] = [];
    const fetchFn: FetchFn = (url, init) => {
      calls.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.authorization });
      const cursor = new URL(url).searchParams.get('next_cursor');
      if (cursor === '') return Promise.resolve(json({ resources: [resource('a', 1), resource('b', 2)], next_cursor: 'c2' }));
      if (cursor === 'c2') return Promise.resolve(json({ resources: [resource('c', 3)], next_cursor: 'c3' }));
      return Promise.resolve(json({ resources: [resource('d', 4)] }));
    };
    const out = await listResources({ cloudName: 'democloud', apiKey: 'K', apiSecret: 'S3cret', familyId: FAMILY, fetchFn, sleep: noSleep });
    expect(out.map((r) => r.bytes)).toEqual([1, 2, 3, 4]);
    expect(calls).toHaveLength(3);
    const first = new URL(calls[0]?.url ?? '');
    expect(first.origin + first.pathname).toBe('https://api.cloudinary.com/v1_1/democloud/resources/image/upload');
    expect(first.searchParams.get('prefix')).toBe(`families/${FAMILY}/`);
    expect(first.searchParams.get('max_results')).toBe('500');
    for (const call of calls) expect(call.auth).toBe(`Basic ${Buffer.from('K:S3cret').toString('base64')}`);
    // The secret itself never appears in a URL.
    for (const call of calls) expect(call.url).not.toContain('S3cret');
  });

  it('retries a 429 and refuses a bad familyId before any request', async () => {
    let n = 0;
    const fetchFn: FetchFn = () => {
      n++;
      return Promise.resolve(n === 1 ? json({}, 429) : json({ resources: [resource('a', 1)] }));
    };
    const out = await listResources({ cloudName: 'democloud', apiKey: 'K', apiSecret: 'S', familyId: FAMILY, fetchFn, sleep: noSleep });
    expect(out).toHaveLength(1);
    expect(n).toBe(2);
    await expect(
      listResources({ cloudName: 'democloud', apiKey: 'K', apiSecret: 'S', familyId: '../x', fetchFn, sleep: noSleep }),
    ).rejects.toThrow(/Invalid familyId/);
    expect(n).toBe(2);
  });

  it('does not leak the secret in the error for a 401', async () => {
    const fetchFn: FetchFn = () => Promise.resolve(json({ error: { message: 'bad' } }, 401));
    const err = await listResources({ cloudName: 'democloud', apiKey: 'K', apiSecret: 'S3cret', familyId: FAMILY, fetchFn, sleep: noSleep }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/HTTP 401/);
    expect((err as Error).message).not.toContain('S3cret');
  });
});

describe('safeLocalPath', () => {
  const out = resolve(join(tmpdir(), 'backup-out'));

  it('maps a public_id to a file under outDir, with subfolders', () => {
    expect(safeLocalPath(out, `families/${FAMILY}/recipes/r1/photo`, 'jpg', FAMILY)).toBe(
      join(out, 'families', FAMILY, 'recipes', 'r1', 'photo.jpg'),
    );
  });

  it.each([
    ['dot-dot segment', `families/${FAMILY}/../other/x`],
    ['dot-dot in the middle of a name', `families/${FAMILY}/a..b`],
    ['another family', 'families/otherFam/x'],
    ['no prefix', 'x'],
    ['just the prefix', `families/${FAMILY}/`],
    ['backslash', `families/${FAMILY}\\..\\x`],
    ['absolute path', '/etc/passwd'],
    ['family prefix without slash', `families/${FAMILY}x/y`],
  ])('refuses %s', (_label, publicId) => {
    expect(() => safeLocalPath(out, publicId, 'jpg', FAMILY)).toThrow(/Refusing/);
  });

  it('refuses an odd format and an invalid familyId', () => {
    expect(() => safeLocalPath(out, `families/${FAMILY}/x`, '../x', FAMILY)).toThrow(/format/);
    expect(() => safeLocalPath(out, 'families/../x', 'jpg', '..')).toThrow(/Invalid familyId/);
  });

  it('always stays inside outDir', () => {
    const p = safeLocalPath(out, `families/${FAMILY}/deep/er/x`, 'png', FAMILY);
    expect(p.startsWith(out + sep)).toBe(true);
  });
});

describe('downloadAll', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cookbook-cloudinary-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('downloads into subfolders, skips a file that already has the same size, and writes the manifest', async () => {
    const existing = resource('recipes/r1/old', 5);
    const fresh = resource('recipes/r1/new', 3);
    const existingPath = safeLocalPath(dir, existing.public_id, 'jpg', FAMILY);
    await mkdir(join(existingPath, '..'), { recursive: true });
    await writeFile(existingPath, Buffer.from('OLD!!'));
    const before = new Date('2020-01-01T00:00:00Z');
    await utimes(existingPath, before, before);

    const requested: { url: string; headers: unknown }[] = [];
    const fetchFn: FetchFn = (url, init) => {
      requested.push({ url, headers: init?.headers });
      return Promise.resolve(new Response(Buffer.from([1, 2, 3])));
    };
    const result = await downloadAll({ resources: [existing, fresh], familyId: FAMILY, outDir: dir, fetchFn, sleep: noSleep });

    expect(result).toEqual({ downloaded: 1, skipped: 1, total: 2 });
    expect(requested).toHaveLength(1);
    expect(requested[0]?.url).toBe(fresh.secure_url);
    // No credentials go to the download host.
    expect(requested[0]?.headers).toBeUndefined();

    const newPath = safeLocalPath(dir, fresh.public_id, 'jpg', FAMILY);
    expect([...(await readFile(newPath))]).toEqual([1, 2, 3]);
    expect((await readFile(existingPath)).toString()).toBe('OLD!!');
    expect((await stat(existingPath)).mtime.getTime()).toBe(before.getTime());

    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>[];
    expect(manifest).toEqual([
      { public_id: existing.public_id, format: 'jpg', bytes: 5, created_at: '2026-02-03T04:05:06Z', width: 800, height: 600 },
      { public_id: fresh.public_id, format: 'jpg', bytes: 3, created_at: '2026-02-03T04:05:06Z', width: 800, height: 600 },
    ]);
  });

  it('re-downloads when the size differs', async () => {
    const r = resource('x', 3);
    const path = safeLocalPath(dir, r.public_id, 'jpg', FAMILY);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, Buffer.from('toolong'));
    const fetchFn: FetchFn = () => Promise.resolve(new Response(Buffer.from([9, 9, 9])));
    const result = await downloadAll({ resources: [r], familyId: FAMILY, outDir: dir, fetchFn, sleep: noSleep });
    expect(result.downloaded).toBe(1);
    expect([...(await readFile(path))]).toEqual([9, 9, 9]);
  });

  it('refuses a hostile public_id from the API and writes nothing outside outDir', async () => {
    const evil: CloudinaryResource = { ...resource('x', 1), public_id: `families/${FAMILY}/../../escape` };
    let fetched = 0;
    const fetchFn: FetchFn = () => {
      fetched++;
      return Promise.resolve(new Response(Buffer.from([1])));
    };
    await expect(downloadAll({ resources: [evil], familyId: FAMILY, outDir: dir, fetchFn, sleep: noSleep })).rejects.toThrow(/Refusing/);
    expect(fetched).toBe(0);
  });

  it('refuses a non-https secure_url', async () => {
    const r: CloudinaryResource = { ...resource('x', 1), secure_url: 'http://res.cloudinary.com/x.jpg' };
    const fetchFn: FetchFn = () => Promise.resolve(new Response(Buffer.from([1])));
    await expect(downloadAll({ resources: [r], familyId: FAMILY, outDir: dir, fetchFn, sleep: noSleep })).rejects.toThrow(/https/);
  });
});
