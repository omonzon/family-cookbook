import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createBackup,
  decodeValue,
  fetchWithRetry,
  getAccessToken,
  parseServiceAccount,
  signJwt,
  walkDatabase,
  type FetchFn,
  type RestValue,
} from './backup-firestore.mjs';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const sa = { client_email: 'github-backup@my-family-cooks.iam.gserviceaccount.com', private_key: privateKey, project_id: 'my-family-cooks' };

const noSleep = (): Promise<void> => Promise.resolve();
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function decodePart(part: string | undefined): Record<string, unknown> {
  return JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('decodeValue', () => {
  it('converts scalar types', () => {
    expect(decodeValue({ stringValue: 'עוגת גבינה של סבתא' })).toBe('עוגת גבינה של סבתא');
    expect(decodeValue({ integerValue: '42' })).toBe(42);
    expect(decodeValue({ doubleValue: 1.5 })).toBe(1.5);
    expect(decodeValue({ booleanValue: false })).toBe(false);
    expect(decodeValue({ nullValue: null })).toBeNull();
    expect(decodeValue({ timestampValue: '2026-01-02T03:04:05.678Z' })).toEqual({ __ts: '2026-01-02T03:04:05.678Z' });
    expect(decodeValue({ referenceValue: 'projects/my-family-cooks/databases/(default)/documents/users/u1' })).toEqual({ __ref: 'users/u1' });
    expect(decodeValue({ geoPointValue: { latitude: 32.08, longitude: 34.78 } })).toEqual({ __geo: { latitude: 32.08, longitude: 34.78 } });
    expect(decodeValue({ bytesValue: 'AQID' })).toEqual({ __bytes: 'AQID' });
  });

  it('keeps integers beyond 2^53 and non-finite doubles exact instead of losing them', () => {
    expect(decodeValue({ integerValue: '9007199254740993' })).toEqual({ __int: '9007199254740993' });
    expect(decodeValue({ doubleValue: 'NaN' })).toEqual({ __double: 'NaN' });
  });

  it('converts nested maps and arrays, including empty ones', () => {
    const recipe: RestValue = {
      mapValue: {
        fields: {
          title: { stringValue: 'עוגת גבינה של סבתא' },
          ingredients: {
            arrayValue: {
              values: [
                { mapValue: { fields: { id: { stringValue: 'ing_k3Jd9' }, name: { stringValue: 'גבינה לבנה' }, qty: { doubleValue: 2.5 } } } },
                { mapValue: { fields: { id: { stringValue: 'ing_x81Qa' }, name: { stringValue: 'סוכר' }, qty: { integerValue: '3' } } } },
              ],
            },
          },
          tags: { arrayValue: {} },
          extra: { mapValue: {} },
          madeAt: { timestampValue: '2026-03-04T05:06:07Z' },
        },
      },
    };
    expect(decodeValue(recipe)).toEqual({
      title: 'עוגת גבינה של סבתא',
      ingredients: [
        { id: 'ing_k3Jd9', name: 'גבינה לבנה', qty: 2.5 },
        { id: 'ing_x81Qa', name: 'סוכר', qty: 3 },
      ],
      tags: [],
      extra: {},
      madeAt: { __ts: '2026-03-04T05:06:07Z' },
    });
  });

  it('rejects an unknown value type instead of dropping data silently', () => {
    expect(() => decodeValue({ mysteryValue: 1 })).toThrow(/Unknown Firestore value type/);
  });
});

describe('signJwt', () => {
  it('builds an RS256 JWT with the right claims and a valid signature', () => {
    const now = 1_800_000_000;
    const jwt = signJwt(sa, now);
    const [h, c, s, extra] = jwt.split('.');
    expect(extra).toBeUndefined();
    expect(decodePart(h)).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(decodePart(c)).toEqual({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/datastore',
      iat: now,
      exp: now + 3600,
    });
    const ok = createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(s ?? '', 'base64url'));
    expect(ok).toBe(true);
  });
});

describe('getAccessToken', () => {
  it('posts the jwt-bearer grant and returns the access token', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetchFn: FetchFn = (url, init) => {
      seen.push({ url, init });
      return Promise.resolve(json({ access_token: 'tok-123', expires_in: 3600 }));
    };
    const token = await getAccessToken(sa, fetchFn, 1_800_000_000, noSleep);
    expect(token).toBe('tok-123');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('https://oauth2.googleapis.com/token');
    expect(seen[0]?.init?.method).toBe('POST');
    const form = new URLSearchParams(String(seen[0]?.init?.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, c, s] = (form.get('assertion') ?? '').split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(s ?? '', 'base64url'))).toBe(true);
  });

  it('fails loudly when no token comes back', async () => {
    await expect(getAccessToken(sa, () => Promise.resolve(json({})), 1, noSleep)).rejects.toThrow(/access_token/);
  });
});

describe('parseServiceAccount', () => {
  it('does not echo the secret text when the JSON is broken', () => {
    const secretish = '{"private_key":"-----BEGIN PRIVATE KEY-----SECRETSECRET';
    let message = '';
    try {
      parseServiceAccount(secretish);
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toMatch(/not valid JSON/);
    expect(message).not.toContain('SECRETSECRET');
  });
  it('requires client_email and private_key', () => {
    expect(() => parseServiceAccount('{"project_id":"p"}')).toThrow(/client_email/);
  });
});

describe('fetchWithRetry', () => {
  it('does not retry a 403', async () => {
    let calls = 0;
    const fetchFn: FetchFn = () => {
      calls++;
      return Promise.resolve(json({ error: 'denied' }, 403));
    };
    await expect(fetchWithRetry(fetchFn, 'https://example.test/x', undefined, noSleep)).rejects.toThrow(/HTTP 403/);
    expect(calls).toBe(1);
  });
  it('gives up after 5 retries on a persistent 503 and backs off', async () => {
    let calls = 0;
    const delays: number[] = [];
    const fetchFn: FetchFn = () => {
      calls++;
      return Promise.resolve(json({}, 503));
    };
    await expect(
      fetchWithRetry(fetchFn, 'https://example.test/x', undefined, (ms) => {
        delays.push(ms);
        return Promise.resolve();
      }),
    ).rejects.toThrow(/HTTP 503/);
    expect(calls).toBe(6);
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000]);
  });
});

// A small database: root collections families + users; families/fA/recipes/r1/madeIt/m1.
const DOCS = 'projects/my-family-cooks/databases/(default)/documents';
function doc(path: string, fields: Record<string, RestValue>): unknown {
  return { name: `${DOCS}/${path}`, fields, createTime: '2026-01-01T00:00:00Z', updateTime: '2026-01-01T00:00:00Z' };
}

const SUBCOLLECTIONS: Record<string, string[][]> = {
  '': [['families'], ['users']], // two pages of collection ids
  'families/fA': [['recipes']],
  'families/fA/recipes/r1': [['madeIt']],
};
const DOCUMENTS: Record<string, unknown[][]> = {
  families: [[doc('families/fA', { name: { stringValue: 'משפחת כהן' } })]],
  users: [[doc('users/u1', { displayName: { stringValue: 'סבתא רחל' } })]],
  'families/fA/recipes': [
    [doc('families/fA/recipes/r1', { title: { stringValue: 'עוגת גבינה של סבתא' }, steps: { arrayValue: { values: [{ stringValue: 'לערבב' }] } } })],
    [doc('families/fA/recipes/r2', { title: { stringValue: 'שקשוקה' }, servings: { integerValue: '4' } })],
  ],
  'families/fA/recipes/r1/madeIt': [[doc('families/fA/recipes/r1/madeIt/m1', { note: { stringValue: 'יצא מעולה' }, at: { timestampValue: '2026-05-06T07:08:09Z' } })]],
};

type Call = { method: string; url: string; auth: string | undefined };

function makeFake(options: { failFirstListWith?: number } = {}): { fetchFn: FetchFn; calls: Call[] } {
  const calls: Call[] = [];
  const failed = new Set<string>();
  const fetchFn: FetchFn = (url, init) => {
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, url, auth: headers.authorization });
    const u = new URL(url);
    const prefix = '/v1/projects/my-family-cooks/databases/(default)/documents';
    const decodedPath = decodeURIComponent(u.pathname);
    if (!decodedPath.startsWith(prefix)) return Promise.resolve(json({ error: 'unexpected' }, 404));

    if (options.failFirstListWith !== undefined && method === 'GET' && !failed.has(url)) {
      failed.add(url);
      return Promise.resolve(json({ error: 'slow down' }, options.failFirstListWith));
    }

    if (decodedPath.endsWith(':listCollectionIds')) {
      const parent = decodedPath.slice(prefix.length, -':listCollectionIds'.length).replace(/^\//, '');
      const pages = SUBCOLLECTIONS[parent] ?? [];
      const body = JSON.parse(String(init?.body)) as { pageToken?: string };
      const index = body.pageToken === undefined ? 0 : Number(body.pageToken);
      const next = index + 1 < pages.length ? { nextPageToken: String(index + 1) } : {};
      return Promise.resolve(json({ collectionIds: pages[index] ?? [], ...next }));
    }

    const collection = decodedPath.slice(prefix.length + 1);
    const pages = DOCUMENTS[collection] ?? [];
    const token = u.searchParams.get('pageToken');
    const index = token === null || token === '' ? 0 : Number(token);
    const next = index + 1 < pages.length ? { nextPageToken: String(index + 1) } : {};
    return Promise.resolve(json({ documents: pages[index] ?? [], ...next }));
  };
  return { fetchFn, calls };
}

describe('walkDatabase', () => {
  it('collects every document in nested subcollections, following page tokens', async () => {
    const { fetchFn } = makeFake();
    const { documents, collections } = await walkDatabase({ projectId: 'my-family-cooks', token: 'tok', fetchFn, sleep: noSleep });
    expect(Object.keys(documents)).toEqual([
      'families/fA',
      'families/fA/recipes/r1',
      'families/fA/recipes/r1/madeIt/m1',
      'families/fA/recipes/r2',
      'users/u1',
    ]);
    expect(documents['families/fA/recipes/r1']).toEqual({ title: 'עוגת גבינה של סבתא', steps: ['לערבב'] });
    expect(documents['families/fA/recipes/r2']).toEqual({ title: 'שקשוקה', servings: 4 });
    expect(documents['families/fA/recipes/r1/madeIt/m1']).toEqual({ note: 'יצא מעולה', at: { __ts: '2026-05-06T07:08:09Z' } });
    expect(documents['users/u1']).toEqual({ displayName: 'סבתא רחל' });
    expect(collections).toBe(4); // families, users, recipes, madeIt
  });

  it('only reads: GET for documents, POST only to :listCollectionIds, and always sends the bearer token', async () => {
    const { fetchFn, calls } = makeFake();
    await walkDatabase({ projectId: 'my-family-cooks', token: 'tok', fetchFn, sleep: noSleep });
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.auth).toBe('Bearer tok');
      if (call.method === 'POST') expect(new URL(call.url).pathname).toMatch(/:listCollectionIds$/);
      else expect(call.method).toBe('GET');
    }
    // Page 2 of recipes was requested with its token.
    expect(calls.some((c) => c.url.includes('/recipes?') && c.url.includes('pageToken=1'))).toBe(true);
    expect(calls.some((c) => c.url.includes('pageSize=300'))).toBe(true);
  });

  it('survives a 429 then a 200 on every document listing', async () => {
    const { fetchFn } = makeFake({ failFirstListWith: 429 });
    const delays: number[] = [];
    const { documents } = await walkDatabase({
      projectId: 'my-family-cooks',
      token: 'tok',
      fetchFn,
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
    });
    expect(Object.keys(documents)).toHaveLength(5);
    expect(delays.length).toBeGreaterThan(0);
  });

  it('skips a missing parent document (subcollections only) but still walks below it', async () => {
    const missing = { name: `${DOCS}/ghosts/g1` };
    const fetchFn: FetchFn = (url, init) => {
      const path = decodeURIComponent(new URL(url).pathname);
      if (init?.method === 'POST') {
        const ids = path.endsWith('/documents:listCollectionIds') ? ['ghosts'] : path.endsWith('/ghosts/g1:listCollectionIds') ? ['kids'] : [];
        return Promise.resolve(json({ collectionIds: ids }));
      }
      if (path.endsWith('/ghosts')) return Promise.resolve(json({ documents: [missing] }));
      if (path.endsWith('/ghosts/g1/kids')) return Promise.resolve(json({ documents: [doc('ghosts/g1/kids/k1', { n: { stringValue: 'ילד' } })] }));
      return Promise.resolve(json({}));
    };
    const { documents } = await walkDatabase({ projectId: 'my-family-cooks', token: 'tok', fetchFn, sleep: noSleep });
    expect(documents).toEqual({ 'ghosts/g1/kids/k1': { n: 'ילד' } });
  });

  it('excludes ephemeral invite, transfer, and quota collections from backups', async () => {
    const fetchFn: FetchFn = (url, init) => {
      const path = decodeURIComponent(new URL(url).pathname);
      if (init?.method === 'POST') {
        if (path.endsWith('/documents:listCollectionIds')) {
          return Promise.resolve(
            json({ collectionIds: ['families', 'recipeTransfers', 'recipeTransferQuota', 'familyInvites', 'familyInviteQuota'] }),
          );
        }
        if (path.endsWith('/families/fA:listCollectionIds')) {
          return Promise.resolve(json({ collectionIds: ['recipes', 'invites'] }));
        }
        return Promise.resolve(json({ collectionIds: [] }));
      }
      if (path.endsWith('/families')) return Promise.resolve(json({ documents: [doc('families/fA', { name: { stringValue: 'כהן' } })] }));
      if (path.endsWith('/families/fA/recipes')) return Promise.resolve(json({ documents: [doc('families/fA/recipes/r1', { title: { stringValue: 'מרק' } })] }));
      throw new Error(`Should not have listed excluded collection: ${path}`);
    };
    const { documents, collections } = await walkDatabase({ projectId: 'my-family-cooks', token: 'tok', fetchFn, sleep: noSleep });
    expect(Object.keys(documents)).toEqual(['families/fA', 'families/fA/recipes/r1']);
    expect(collections).toBe(2);
  });
});

describe('createBackup', () => {
  it('wraps the walk in the documented file format and never contains the key', async () => {
    const { fetchFn: walkFetch } = makeFake();
    const fetchFn: FetchFn = (url, init) =>
      url === 'https://oauth2.googleapis.com/token' ? Promise.resolve(json({ access_token: 'tok' })) : walkFetch(url, init);
    const now = new Date('2026-11-07T12:00:00Z');
    const { backup, collections } = await createBackup({ sa, projectId: 'my-family-cooks', fetchFn, now, sleep: noSleep });
    expect(backup.format).toBe('family-cookbook-firestore-backup');
    expect(backup.schemaVersion).toBe(1);
    expect(backup.projectId).toBe('my-family-cooks');
    expect(backup.exportedAt).toBe('2026-11-07T12:00:00.000Z');
    expect(Object.keys(backup.documents)).toHaveLength(5);
    expect(collections).toBe(4);
    const text = JSON.stringify(backup);
    expect(text).not.toContain('PRIVATE KEY');
    expect(text).not.toContain(sa.client_email);
  });
});
