import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp, type Deps } from '../src/app';
import { signParams, stringToSign } from '../src/cloudinary';
import type { Env, RateLimiter } from '../src/env';

// Realistic fixtures: generated Firebase-style ids, a staging project, a fake Cloudinary account.
const PROJECT = 'my-family-cooks-staging';
const ORIGIN = 'https://my-family-cooks-staging.web.app';
const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const OTHER_FAM = 'fB4hN8cY2eUb6Ls0Qj5D';
const UID = { owner: 'uAlice8f2LmZ0aTqXy12', editor: 'uBob9kX93pWv1RdSzz34', viewer: 'uCarol7hNc4Ye2UbQ56', stranger: 'uMal7cRf4Yz1Ot7Kk78' };
const ROLES: Record<string, string> = { [UID.owner]: 'owner', [UID.editor]: 'editor', [UID.viewer]: 'viewer' };
const SECRET = 'test-secret-not-real';
const NOW = 1_794_000_000_000; // fixed clock (ms)

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwk: JWK;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-kid-1', alg: 'RS256', use: 'sig' };
  otherKey = (await generateKeyPair('RS256', { extractable: true })).privateKey;
});

interface TokenOpts {
  uid?: string;
  aud?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  emailVerified?: boolean;
  key?: CryptoKey;
  kid?: string;
}
async function token(o: TokenOpts = {}): Promise<string> {
  const nowSec = Math.floor(NOW / 1000);
  return new SignJWT({ email: 'bob@example.com', email_verified: o.emailVerified ?? true, auth_time: nowSec - 600 })
    .setProtectedHeader({ alg: 'RS256', kid: o.kid ?? 'test-kid-1' })
    .setSubject(o.uid ?? UID.editor)
    .setAudience(o.aud ?? PROJECT)
    .setIssuer(o.iss ?? `https://securetoken.google.com/${PROJECT}`)
    .setIssuedAt(o.iat ?? nowSec - 60)
    .setExpirationTime(o.exp ?? nowSec + 3000)
    .sign(o.key ?? privateKey);
}

/** An unsigned token in the shape the Firebase Auth emulator issues. */
function emulatorToken(project: string, uid = UID.editor): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const nowSec = Math.floor(NOW / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${project}`,
    aud: project,
    sub: uid,
    user_id: uid,
    email_verified: true,
    iat: nowSec - 60,
    auth_time: nowSec - 60,
    exp: nowSec + 3000,
  })}.`;
}

interface Call {
  url: string;
  init: RequestInit | undefined;
}
/** A sharedImageRefs doc as the Firestore REST API returns it (an empty list has no `values`). */
function refDoc(families: string[]): Response {
  const arrayValue = families.length ? { values: families.map((f) => ({ stringValue: f })) } : {};
  return Response.json({ name: 'x/sharedImageRefs/r', fields: { publicId: { stringValue: 'p' }, families: { arrayValue } } });
}
const refMissing = () => new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });

function fakeFetch(
  opts: { firestoreStatus?: number; cloudinary?: () => Response; roles?: Record<string, string>; sharedRef?: () => Response | Promise<Response> } = {},
) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (url.includes('/documents/sharedImageRefs/')) return (opts.sharedRef ?? refMissing)();
    const m = /\/documents\/families\/([^/]+)\/members\/([^/?]+)$/.exec(url);
    if (m) {
      if (opts.firestoreStatus) return new Response('{}', { status: opts.firestoreStatus });
      const role = m[1] === FAM ? (opts.roles ?? ROLES)[m[2] ?? ''] : undefined;
      if (!role) return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      return Response.json({ name: `x/${m[2]}`, fields: { uid: { stringValue: m[2] }, role: { stringValue: role } } });
    }
    if (url.includes('/image/destroy')) return opts.cloudinary ? opts.cloudinary() : Response.json({ result: 'ok' });
    return new Response('unexpected request in test', { status: 599 });
  }) as typeof fetch;
  return { fn, calls };
}

function limiter(max = 1000): RateLimiter & { keys: string[] } {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    async limit({ key }) {
      keys.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= max };
    },
  };
}

function env(over: Partial<Env> = {}): Env {
  return {
    FIREBASE_PROJECT_ID: PROJECT,
    ALLOWED_ORIGINS: `${ORIGIN},https://my-family-cooks-staging.firebaseapp.com`,
    CLOUDINARY_CLOUD_NAME: 'fam-cloud',
    CLOUDINARY_API_KEY: '123456789012345',
    CLOUDINARY_API_SECRET: SECRET,
    CLOUDINARY_SIGNATURE_ALGORITHM: 'sha256',
    UPLOAD_LIMITER: limiter(),
    ...over,
  };
}

async function setup(o: { fetch?: ReturnType<typeof fakeFetch>; env?: Partial<Env> } = {}) {
  const f = o.fetch ?? fakeFetch();
  const deps: Deps = { fetch: f.fn, now: () => NOW, jwks: createLocalJWKSet({ keys: [jwk] }) };
  const app = createApp(deps);
  const e = env(o.env);
  const call = (path: string, init: RequestInit & { origin?: string | null } = {}) => {
    const headers = new Headers(init.headers);
    if (init.origin !== null) headers.set('Origin', init.origin ?? ORIGIN);
    return app.request(path, { ...init, headers }, e);
  };
  const post = async (path: string, body: unknown, tok?: string | null, origin?: string | null) =>
    call(path, {
      method: 'POST',
      origin,
      headers: { 'Content-Type': 'application/json', ...(tok === null ? {} : { Authorization: `Bearer ${tok ?? (await token())}` }) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  return { app, env: e, fetch: f, call, post };
}

const errCode = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

// ---------------------------------------------------------------------------------------------
describe('health', () => {
  it('answers without auth', async () => {
    const { call } = await setup();
    const r = await call('/health', { origin: null });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });
  it('unknown routes are a JSON 404', async () => {
    const { call } = await setup();
    const r = await call('/admin', { origin: null });
    expect(r.status).toBe(404);
    expect(await errCode(r)).toBe('not_found');
  });
});

describe('ATTACK: authentication (401)', () => {
  const body = { familyId: FAM, kind: 'cover' };
  it('rejects a missing or malformed Authorization header', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', body, null)).status).toBe(401);
    const r = await post('/upload/sign', body, 'not-a-jwt');
    expect(r.status).toBe(401);
    expect(await errCode(r)).toBe('unauthenticated');
  });
  it('rejects an expired token', async () => {
    const { post } = await setup();
    const nowSec = Math.floor(NOW / 1000);
    expect((await post('/upload/sign', body, await token({ exp: nowSec - 120, iat: nowSec - 4000 }))).status).toBe(401);
  });
  it('rejects a token for another project (aud) or issuer', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', body, await token({ aud: 'my-family-cooks' }))).status).toBe(401);
    expect((await post('/upload/sign', body, await token({ iss: 'https://securetoken.google.com/evil' }))).status).toBe(401);
  });
  it('rejects a token signed by another key or with an unknown kid', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', body, await token({ key: otherKey }))).status).toBe(401);
    expect((await post('/upload/sign', body, await token({ kid: 'rotated-away' }))).status).toBe(401);
  });
  it('rejects a token issued in the future', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', body, await token({ iat: Math.floor(NOW / 1000) + 3600 }))).status).toBe(401);
  });
  it('rejects an unverified email with 403', async () => {
    const { post } = await setup();
    const r = await post('/upload/sign', body, await token({ emailVerified: false }));
    expect(r.status).toBe(403);
    expect(await errCode(r)).toBe('email_unverified');
  });
  it('never accepts unsigned emulator tokens for a real project, even with AUTH_EMULATOR set', async () => {
    const { post } = await setup({ env: { AUTH_EMULATOR: 'true', FIRESTORE_BASE: 'http://127.0.0.1:8080' } });
    expect((await post('/upload/sign', body, emulatorToken(PROJECT))).status).toBe(401);
  });
  it('accepts emulator tokens only for a demo- project with AUTH_EMULATOR=true', async () => {
    const demo = 'demo-my-family-cooks';
    const on = await setup({ env: { FIREBASE_PROJECT_ID: demo, AUTH_EMULATOR: 'true', FIRESTORE_BASE: 'http://127.0.0.1:8181' } });
    const ok = await on.post('/upload/sign', body, emulatorToken(demo));
    expect(ok.status).toBe(200);
    expect(on.fetch.calls[0]?.url.startsWith('http://127.0.0.1:8181/v1/projects/demo-my-family-cooks/')).toBe(true);
    const off = await setup({ env: { FIREBASE_PROJECT_ID: demo } });
    expect((await off.post('/upload/sign', body, emulatorToken(demo))).status).toBe(401);
  });
});

describe('ATTACK: roles (403) via Firestore REST with the caller’s token', () => {
  it('an editor gets an upload signature; Firestore is asked with the same token', async () => {
    const { post, fetch } = await setup();
    const tok = await token({ uid: UID.editor });
    const r = await post('/upload/sign', { familyId: FAM, kind: 'cover' }, tok);
    expect(r.status).toBe(200);
    const read = fetch.calls.find((c) => c.url.includes('/members/'));
    expect(read?.url).toBe(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/families/${FAM}/members/${UID.editor}`);
    expect(new Headers(read?.init?.headers).get('Authorization')).toBe(`Bearer ${tok}`);
  });
  it('an owner may sign too', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', { familyId: FAM, kind: 'step' }, await token({ uid: UID.owner }))).status).toBe(200);
  });
  it('several managers: a viewer promoted to manager may sign and destroy at once (the role is read fresh), and a manager who left may not', async () => {
    const roles: Record<string, string> = { ...ROLES };
    const { post } = await setup({ fetch: fakeFetch({ roles }) });
    const tok = await token({ uid: UID.viewer });
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, tok)).status).toBe(403);
    roles[UID.viewer] = 'owner'; // a manager promotes Carol
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, tok)).status).toBe(200);
    expect((await post('/upload/destroy', { familyId: FAM, publicId: `families/${FAM}/x9Kq2LmZabcd` }, tok)).status).toBe(200);
    roles[UID.viewer] = ''; // she leaves (her member doc is deleted)
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, tok)).status).toBe(403);
  });
  it('a viewer gets 403', async () => {
    const { post } = await setup();
    const r = await post('/upload/sign', { familyId: FAM, kind: 'cover' }, await token({ uid: UID.viewer }));
    expect(r.status).toBe(403);
    expect(await errCode(r)).toBe('forbidden');
  });
  it('a non-member (404 from Firestore) and another family get 403', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, await token({ uid: UID.stranger }))).status).toBe(403);
    expect((await post('/upload/sign', { familyId: OTHER_FAM, kind: 'cover' }, await token({ uid: UID.editor }))).status).toBe(403);
  });
  it('a rules denial (403 from Firestore) is a 403; a Firestore outage is a 502', async () => {
    const denied = await setup({ fetch: fakeFetch({ firestoreStatus: 403 }) });
    expect((await denied.post('/upload/sign', { familyId: FAM, kind: 'cover' })).status).toBe(403);
    const down = await setup({ fetch: fakeFetch({ firestoreStatus: 503 }) });
    const r = await down.post('/upload/sign', { familyId: FAM, kind: 'cover' });
    expect(r.status).toBe(502);
    expect(await errCode(r)).toBe('upstream');
  });
});

describe('request validation', () => {
  it('rejects bad family ids, kinds and JSON', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', { familyId: '../x', kind: 'cover' })).status).toBe(400);
    expect((await post('/upload/sign', { familyId: FAM, kind: 'avatar' })).status).toBe(400);
    expect((await post('/upload/sign', '{not json')).status).toBe(400);
    expect((await post('/upload/sign', { familyId: FAM })).status).toBe(400);
  });
  it('rejects oversized bodies with 413', async () => {
    const { post } = await setup();
    const r = await post('/upload/sign', { familyId: FAM, kind: 'cover', pad: 'א'.repeat(5000) });
    expect(r.status).toBe(413);
    expect(await errCode(r)).toBe('payload_too_large');
  });
});

describe('Cloudinary signature', () => {
  it('builds the string to sign like Cloudinary (documented SHA-1 example)', async () => {
    const params = { timestamp: '1315060510', public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' };
    expect(stringToSign(params)).toBe('eager=w_400,h_300,c_pad|w_260,h_200,c_crop&public_id=sample_image&timestamp=1315060510');
    expect(await signParams(params, 'abcd', 'sha1')).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
    expect(await signParams(params, 'abcd', 'sha256')).toBe('cc927e1290f9e3ae4c1a741eda21a4630b4ce80f9ce0bc0296337d25cf40f91e');
  });
  it('leaves file, api_key, cloud_name and resource_type out of the signature', () => {
    expect(stringToSign({ timestamp: '1', file: 'x', api_key: 'k', cloud_name: 'c', resource_type: 'image', folder: 'f' })).toBe('folder=f&timestamp=1');
  });
  it('signs the family folder, formats, incoming resize and a fresh timestamp (known vector)', async () => {
    const { post } = await setup();
    const r = await post('/upload/sign', { familyId: FAM, kind: 'cover' });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { uploadUrl: string; fields: Record<string, string> };
    expect(body.uploadUrl).toBe('https://api.cloudinary.com/v1_1/fam-cloud/image/upload');
    expect(body.fields).toEqual({
      api_key: '123456789012345',
      allowed_formats: 'jpg,png,webp,heic',
      folder: `families/${FAM}`,
      tags: 'cover',
      timestamp: '1794000000',
      transformation: 'c_limit,h_1600,w_1600',
      signature: '15839e7de8f4f241bce82445f740bb5493a6aeea5ab336a82d45a2b00967781b',
    });
    expect(r.headers.get('Cache-Control')).toBe('no-store');
  });
  it('the secret never appears in a response', async () => {
    const { post } = await setup();
    const text = await (await post('/upload/sign', { familyId: FAM, kind: 'scan' })).text();
    expect(text).not.toContain(SECRET);
  });
});

describe('destroy', () => {
  const pid = `families/${FAM}/x9Kq2LmZabcd`;
  it('an editor destroys an image in their family folder; the Worker calls Cloudinary signed', async () => {
    const { post, fetch } = await setup();
    const r = await post('/upload/destroy', { familyId: FAM, publicId: pid });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ result: 'ok' });
    const call = fetch.calls.find((c) => c.url.includes('/image/destroy'));
    expect(call?.url).toBe('https://api.cloudinary.com/v1_1/fam-cloud/image/destroy');
    const form = call?.init?.body as FormData;
    expect(form.get('public_id')).toBe(pid);
    expect(form.get('api_key')).toBe('123456789012345');
    const signed = { public_id: pid, invalidate: 'true', timestamp: '1794000000' };
    expect(form.get('signature')).toBe(await signParams(signed, SECRET, 'sha256'));
  });
  it('a public_id outside the family folder is 403, and traversal is 400', async () => {
    const { post, fetch } = await setup();
    const other = await post('/upload/destroy', { familyId: FAM, publicId: `families/${OTHER_FAM}/x9Kq2LmZabcd` });
    expect(other.status).toBe(403);
    expect(await errCode(other)).toBe('outside_family_folder');
    expect((await post('/upload/destroy', { familyId: FAM, publicId: 'samples/dog' })).status).toBe(403);
    expect((await post('/upload/destroy', { familyId: FAM, publicId: `families/${FAM}/../${OTHER_FAM}/a` })).status).toBe(400);
    expect(fetch.calls.some((c) => c.url.includes('/image/destroy'))).toBe(false);
  });
  it('a viewer cannot destroy', async () => {
    const { post } = await setup();
    expect((await post('/upload/destroy', { familyId: FAM, publicId: pid }, await token({ uid: UID.viewer }))).status).toBe(403);
  });
  // Audit A01-2: the 5-minute role cache must not keep a removed or demoted editor's power to
  // delete the family's photos (or to sign uploads into its folder).
  it('ATTACK: an editor removed from the family cannot destroy or sign with a cached role', async () => {
    const roles: Record<string, string> = { ...ROLES };
    const { post, fetch } = await setup({ fetch: fakeFetch({ roles }) });
    const tok = await token({ uid: UID.editor });
    expect((await post('/upload/destroy', { familyId: FAM, publicId: pid }, tok)).status).toBe(200);
    roles[UID.editor] = ''; // the owner removes Bob (no member doc: the fake answers 404)
    const before = fetch.calls.filter((c) => c.url.includes('/image/destroy')).length;
    expect((await post('/upload/destroy', { familyId: FAM, publicId: `${pid}2` }, tok)).status).toBe(403);
    expect(fetch.calls.filter((c) => c.url.includes('/image/destroy')).length).toBe(before);
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, tok)).status).toBe(403);
  });
  it('ATTACK: an editor demoted to viewer cannot destroy with a cached role', async () => {
    const roles: Record<string, string> = { ...ROLES };
    const { post } = await setup({ fetch: fakeFetch({ roles }) });
    const tok = await token({ uid: UID.editor });
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, tok)).status).toBe(200);
    roles[UID.editor] = 'viewer';
    expect((await post('/upload/destroy', { familyId: FAM, publicId: pid }, tok)).status).toBe(403);
  });
  it('a Cloudinary failure is a 502 and "not found" passes through', async () => {
    const bad = await setup({ fetch: fakeFetch({ cloudinary: () => new Response('{"error":{"message":"Invalid Signature"}}', { status: 401 }) }) });
    expect((await bad.post('/upload/destroy', { familyId: FAM, publicId: pid })).status).toBe(502);
    const gone = await setup({ fetch: fakeFetch({ cloudinary: () => Response.json({ result: 'not found' }) }) });
    expect(await (await gone.post('/upload/destroy', { familyId: FAM, publicId: pid })).json()).toEqual({ result: 'not found' });
  });

  // Copy-on-Write photos: the Worker destroys only when sharedImageRefs confirms no other book uses
  // the photo (the doc is missing, or lists the caller's book alone). Anything else keeps the photo.
  describe('the shared-photo check', () => {
    const destroyed = (f: ReturnType<typeof fakeFetch>) => f.calls.filter((c) => c.url.includes('/image/destroy')).length;
    it('no ref doc (404): destroys, reading the ref with the caller’s token', async () => {
      const { post, fetch } = await setup();
      expect((await post('/upload/destroy', { familyId: FAM, publicId: pid })).status).toBe(200);
      expect(destroyed(fetch)).toBe(1);
      const refCall = fetch.calls.find((c) => c.url.includes('/documents/sharedImageRefs/'));
      expect(refCall?.url).toContain(`/sharedImageRefs/${encodeURIComponent(pid.replace(/\//g, '__'))}`);
      expect(new Headers(refCall?.init?.headers).get('Authorization')).toMatch(/^Bearer /);
    });
    it('another book still listed: keeps the photo', async () => {
      const { post, fetch } = await setup({ fetch: fakeFetch({ sharedRef: () => refDoc([FAM, OTHER_FAM]) }) });
      const r = await post('/upload/destroy', { familyId: FAM, publicId: pid });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ result: 'ok' });
      expect(destroyed(fetch)).toBe(0);
    });
    it('only the caller’s book listed, or an empty list: destroys', async () => {
      const own = await setup({ fetch: fakeFetch({ sharedRef: () => refDoc([FAM]) }) });
      expect((await own.post('/upload/destroy', { familyId: FAM, publicId: pid })).status).toBe(200);
      expect(destroyed(own.fetch)).toBe(1);
      const empty = await setup({ fetch: fakeFetch({ sharedRef: () => refDoc([]) }) });
      expect((await empty.post('/upload/destroy', { familyId: FAM, publicId: pid })).status).toBe(200);
      expect(destroyed(empty.fetch)).toBe(1);
    });
    it('ATTACK/outage: a 500, a 403, an unreadable doc or a network error is 503 ref_check_failed and destroys nothing', async () => {
      const cases: (() => Response | Promise<Response>)[] = [
        () => new Response('{}', { status: 500 }),
        () => new Response('{}', { status: 403 }),
        () => new Response('not json', { status: 200 }),
        () => Response.json({ name: 'x', fields: { publicId: { stringValue: 'p' } } }),
        () => Promise.reject(new TypeError('fetch failed')),
      ];
      for (const sharedRef of cases) {
        const { post, fetch } = await setup({ fetch: fakeFetch({ sharedRef }) });
        const r = await post('/upload/destroy', { familyId: FAM, publicId: pid });
        expect(r.status).toBe(503);
        expect(await errCode(r)).toBe('ref_check_failed');
        expect(destroyed(fetch)).toBe(0);
      }
    });
  });
});

describe('"הכנתי את זה" photos (Phase 7): any member, in their own madeit folder', () => {
  it('a viewer gets a signature pinned to families/{f}/madeit/{uid}', async () => {
    const { post } = await setup();
    const r = await post('/upload/sign', { familyId: FAM, kind: 'madeit' }, await token({ uid: UID.viewer }));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { fields: Record<string, string> };
    expect(body.fields.folder).toBe(`families/${FAM}/madeit/${UID.viewer}`);
    expect(body.fields.tags).toBe('madeit');
    expect(body.fields.signature).toBe(await signParams({ ...body.fields, signature: '', api_key: '' }, SECRET, 'sha256'));
  });
  it('other kinds stay editors-only, and strangers get nothing', async () => {
    const { post } = await setup();
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, await token({ uid: UID.viewer }))).status).toBe(403);
    expect((await post('/upload/sign', { familyId: FAM, kind: 'madeit' }, await token({ uid: UID.stranger }))).status).toBe(403);
  });
  it('a member destroys photos in their own madeit folder only', async () => {
    const { post, fetch } = await setup();
    const own = `families/${FAM}/madeit/${UID.viewer}/q7Lm2Zx9abcd`;
    expect((await post('/upload/destroy', { familyId: FAM, publicId: own }, await token({ uid: UID.viewer }))).status).toBe(200);
    const others = `families/${FAM}/madeit/${UID.editor}/q7Lm2Zx9abcd`;
    expect((await post('/upload/destroy', { familyId: FAM, publicId: others }, await token({ uid: UID.viewer }))).status).toBe(403);
    expect((await post('/upload/destroy', { familyId: FAM, publicId: `families/${FAM}/cover123` }, await token({ uid: UID.viewer }))).status).toBe(403);
    expect((await post('/upload/destroy', { familyId: FAM, publicId: own }, await token({ uid: UID.stranger }))).status).toBe(403);
    expect(fetch.calls.filter((c) => c.url.includes('/image/destroy'))).toHaveLength(1);
  });
  it('an editor or owner may still clean up anyone’s madeit photo (moderation, purge)', async () => {
    const { post } = await setup();
    const pid = `families/${FAM}/madeit/${UID.viewer}/q7Lm2Zx9abcd`;
    expect((await post('/upload/destroy', { familyId: FAM, publicId: pid }, await token({ uid: UID.owner }))).status).toBe(200);
  });
});

describe('CORS', () => {
  it('rejects requests and preflights from an origin not on the list', async () => {
    const { post, call } = await setup();
    const r = await post('/upload/sign', { familyId: FAM, kind: 'cover' }, undefined, 'https://evil.example');
    expect(r.status).toBe(403);
    expect(await errCode(r)).toBe('forbidden_origin');
    expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const pre = await call('/upload/sign', { method: 'OPTIONS', origin: 'https://my-family-cooks.web.app', headers: { 'Access-Control-Request-Method': 'POST' } });
    expect(pre.status).toBe(403);
  });
  it('answers preflights from an allowed origin', async () => {
    const { call } = await setup();
    const pre = await call('/upload/sign', {
      method: 'OPTIONS',
      headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(pre.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('authorization');
  });
  it('G2: /import/image follows the same rules: unknown origins are refused, both listed origins and the preflight work', async () => {
    const { post, call } = await setup();
    const body = { familyId: FAM, url: 'https://cdn.savta-recipes.co.il/shakshuka.jpg' };
    const evil = await post('/import/image', body, undefined, 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(await errCode(evil)).toBe('forbidden_origin');
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const alt = await call('/import/image', { method: 'OPTIONS', origin: 'https://my-family-cooks-staging.firebaseapp.com', headers: { 'Access-Control-Request-Method': 'POST' } });
    expect(alt.status).toBe(204);
    expect(alt.headers.get('Access-Control-Allow-Origin')).toBe('https://my-family-cooks-staging.firebaseapp.com');
    // Without a token the route answers 401 (with the CORS headers, so the browser can read it), never the image.
    const noToken = await post('/import/image', body, null);
    expect(noToken.status).toBe(401);
    expect(noToken.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
  it('adds the allowed origin to real responses, including errors', async () => {
    const { post } = await setup();
    const r = await post('/upload/sign', { familyId: FAM, kind: 'cover' }, null);
    expect(r.status).toBe(401);
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
});

describe('rate limit (429)', () => {
  it('limits each user separately and says when to retry', async () => {
    const lim = limiter(2);
    const { post } = await setup({ env: { UPLOAD_LIMITER: lim } });
    const bob = await token({ uid: UID.editor });
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, bob)).status).toBe(200);
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, bob)).status).toBe(200);
    const third = await post('/upload/sign', { familyId: FAM, kind: 'cover' }, bob);
    expect(third.status).toBe(429);
    expect(await errCode(third)).toBe('rate_limited');
    expect(third.headers.get('Retry-After')).toBe('60');
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' }, await token({ uid: UID.owner }))).status).toBe(200);
    expect(lim.keys.every((k) => k.startsWith('upload:'))).toBe(true);
  });
  it('fails closed when the limiter binding is missing', async () => {
    const { post } = await setup({ env: { UPLOAD_LIMITER: undefined as unknown as RateLimiter } });
    expect((await post('/upload/sign', { familyId: FAM, kind: 'cover' })).status).toBe(503);
  });
});
