import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp, type Deps } from '../src/app';
import { signParams } from '../src/cloudinary';
import type { Env, RateLimiter } from '../src/env';

// Item 6: POST /transfers/images copies the photos of a received transfer into the receiving book's
// Cloudinary folder. The Worker reads the transfer doc through Firestore REST with the CALLER's token
// (the Rules decide who may read it), takes the allowed source ids from that doc only, and builds the
// Cloudinary `file` URL itself: nothing in the request is ever fetched.
const PROJECT = 'my-family-cooks-staging';
const ORIGIN = 'https://my-family-cooks-staging.web.app';
const FAM = 'fB4hN8cY2eUb6Ls0Qj5D'; // the receiving book
const FROM = 'fA7kQ2mZ9xLp3Rt8Wv1N'; // the sending book
const OTHER = 'fC9rTy3Ui7Op1As5Df2G';
const TR = 'tR1aNsF3eR7kQ2mZ9xLp';
const UID = { owner: 'uDana60qJr8LsPz6Ab12', editor: 'uErin1sT5mK9eBv1Cd34', viewer: 'uFrank3wQ7zXc0NpEf56', stranger: 'uMal7cRf4Yz1Ot7Kk78' };
const ROLES: Record<string, string> = { [UID.owner]: 'owner', [UID.editor]: 'editor', [UID.viewer]: 'viewer' };
const SECRET = 'test-secret-not-real';
const NOW = 1_794_000_000_000;
const DAY = 86_400_000;

// The sending book's photos as the recipes in the transfer name them.
const COVER_1 = `families/${FROM}/cover_Zx9Cv8Bn0`;
const STEP_1 = `families/${FROM}/step_Qw8Er7Ty0`;
const COVER_2 = `families/${FROM}/cover_Zx9Cv8Bn1`;
const STEP_2 = `families/${FROM}/sub/step_Lp4Kj2Hg1`;
const FOREIGN = `families/${OTHER}/cover_secret77`; // another family's photo, smuggled in by the sender
const MADEIT = `families/${FROM}/madeit/uBob9kX93pWv1RdS/q7Lm2Zx9`; // a member's "I made this" photo
/** Sorted allowed list: COVER_1, COVER_2, STEP_1, STEP_2 ("step_" < "sub/") → the target index is that order. */
const target = (n: number) => `families/${FAM}/t${TR}-${n}`;

let privateKey: CryptoKey;
let jwk: JWK;
beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-kid-1', alg: 'RS256', use: 'sig' };
});
async function token(uid = UID.editor): Promise<string> {
  const nowSec = Math.floor(NOW / 1000);
  return new SignJWT({ email: 'erin@example.com', email_verified: true, auth_time: nowSec - 600 })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-kid-1' })
    .setSubject(uid)
    .setAudience(PROJECT)
    .setIssuer(`https://securetoken.google.com/${PROJECT}`)
    .setIssuedAt(nowSec - 60)
    .setExpirationTime(nowSec + 3000)
    .sign(privateKey);
}

// ---- Firestore REST encoding of a document (what GET .../documents/recipeTransfers/{id} returns) ----
type FsValue = Record<string, unknown>;
function fs(v: unknown): FsValue {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString().replace('Z', '123Z') }; // microseconds, like Firestore
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(fs) } : {} };
  const entries = Object.entries(v as Record<string, unknown>);
  return { mapValue: entries.length ? { fields: Object.fromEntries(entries.map(([k, x]) => [k, fs(x)])) } : {} };
}
const recipe = (cover: string | null, stepImages: (string | null)[]) => ({
  content: {
    title: 'עוּגַת שְׁמָרִים שֶׁל סָבְתָא רוּחָמָה',
    story: 'בכל יום שישי בבוקר הבית התמלא בריח של שמרים.',
    coverImageId: cover,
    originalScanIds: [],
    steps: stepImages.map((imageId, i) => ({ id: `sLk8Jh6Gf${i}`, text: 'מערבבים ולשים 10 דקות', timerSec: 600, imageId })),
  },
  options: { course: [{ id: 'oCake3Ty4Ui5', label: 'עוגות', systemKey: 'cake' }] },
});
function transfer(over: Record<string, unknown> = {}) {
  return {
    fromUid: 'uBob9kX93pWv1RdS',
    fromFamilyId: FROM,
    fromFamilyName: 'משפחת כהן',
    fromName: 'בוב כהן',
    fromEmail: 'bob@example.com',
    toEmail: 'dana.levi@example.co.il',
    batchId: 'bA7cHk2Lm9Qz4Xw1Ev5R',
    part: 1,
    parts: 1,
    recipeCount: 2,
    recipes: [recipe(COVER_1, [STEP_1, null, FOREIGN]), recipe(COVER_2, [STEP_2, MADEIT, COVER_1])],
    createdAt: new Date(NOW - DAY),
    expiresAt: new Date(NOW + 10 * DAY),
    status: 'pending',
    toFamilyId: FAM,
    decidedBy: null,
    decidedAt: null,
    acceptedCount: null,
    ...over,
  };
}

interface Call {
  url: string;
  init: RequestInit | undefined;
}
interface FakeOpts {
  roles?: Record<string, string>;
  /** The stored transfer, or an HTTP status for the read. */
  doc?: Record<string, unknown> | number;
  /** Cloudinary's answer for one upload (by the requested public_id). */
  upload?: (form: FormData) => Response | Promise<Response>;
}
function fakeFetch(opts: FakeOpts = {}) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    const m = /\/documents\/families\/([^/]+)\/members\/([^/?]+)$/.exec(url);
    if (m) {
      const role = m[1] === FAM ? (opts.roles ?? ROLES)[m[2] ?? ''] : undefined;
      if (!role) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      return Response.json({ fields: { uid: { stringValue: m[2] }, role: { stringValue: role } } });
    }
    const t = /\/documents\/recipeTransfers\/([^/?]+)$/.exec(url);
    if (t) {
      const d = opts.doc ?? transfer();
      if (typeof d === 'number') return new Response(JSON.stringify({ error: { code: d } }), { status: d });
      return Response.json({ name: `projects/${PROJECT}/databases/(default)/documents/recipeTransfers/${t[1]}`, fields: (fs(d).mapValue as { fields: unknown }).fields });
    }
    if (/\/v1_1\/[^/]+\/image\/upload$/.test(url) && init?.method === 'POST') {
      const form = init.body as FormData;
      if (opts.upload) return opts.upload(form);
      return Response.json({ public_id: form.get('public_id'), version: 1794000000, format: 'webp', existing: false });
    }
    return new Response('unexpected request in test', { status: 599 });
  }) as typeof fetch;
  return { fn, calls, uploads: () => calls.filter((c) => c.url.includes('/image/upload')) };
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

function setup(o: { fetch?: ReturnType<typeof fakeFetch>; env?: Partial<Env> } = {}) {
  const f = o.fetch ?? fakeFetch();
  const deps: Deps = { fetch: f.fn, now: () => NOW, jwks: createLocalJWKSet({ keys: [jwk] }) };
  const app = createApp(deps);
  const e: Env = {
    FIREBASE_PROJECT_ID: PROJECT,
    ALLOWED_ORIGINS: ORIGIN,
    CLOUDINARY_CLOUD_NAME: 'fam-cloud',
    CLOUDINARY_API_KEY: '123456789012345',
    CLOUDINARY_API_SECRET: SECRET,
    CLOUDINARY_SIGNATURE_ALGORITHM: 'sha256',
    UPLOAD_LIMITER: limiter(),
    ...o.env,
  };
  const post = async (body: unknown, tok?: string | null, origin: string | null = ORIGIN) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (origin) headers.set('Origin', origin);
    if (tok !== null) headers.set('Authorization', `Bearer ${tok ?? (await token())}`);
    return app.request('/transfers/images', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }, e);
  };
  return { post, fetch: f, env: e };
}
const body = (publicIds: unknown, over: Record<string, unknown> = {}) => ({ transferId: TR, familyId: FAM, publicIds, ...over });
const errCode = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;
const copiedOf = async (r: Response) => ((await r.json()) as { copied: Record<string, string | null> }).copied;

// ---------------------------------------------------------------------------------------------
describe('POST /transfers/images: the copy', () => {
  it('an editor of the receiving book copies the photos into its folder, one signed upload each', async () => {
    const { post, fetch } = setup();
    const tok = await token(UID.editor);
    const r = await post(body([COVER_1, STEP_1]), tok);
    expect(r.status).toBe(200);
    expect(await copiedOf(r)).toEqual({ [COVER_1]: target(0), [STEP_1]: target(2) });
    // The transfer is read with the caller's own token.
    const read = fetch.calls.find((c) => c.url.includes('/recipeTransfers/'));
    expect(read?.url).toBe(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/recipeTransfers/${TR}`);
    expect(new Headers(read?.init?.headers).get('Authorization')).toBe(`Bearer ${tok}`);
    // The upload: our own delivery URL of the source, a fixed target, no overwrite, the usual limits, signed.
    const ups = fetch.uploads();
    expect(ups).toHaveLength(2);
    const form = ups.map((u) => u.init?.body as FormData).find((x) => x.get('public_id') === target(0));
    expect(ups[0]?.url).toBe('https://api.cloudinary.com/v1_1/fam-cloud/image/upload');
    expect(form?.get('file')).toBe(`https://res.cloudinary.com/fam-cloud/image/upload/${COVER_1}`);
    expect(form?.get('overwrite')).toBe('false');
    expect(form?.get('allowed_formats')).toBe('jpg,png,webp,heic');
    expect(form?.get('transformation')).toBe('c_limit,h_1600,w_1600');
    expect(form?.get('api_key')).toBe('123456789012345');
    expect(form?.get('folder')).toBeNull();
    const signed: Record<string, string> = {};
    for (const k of ['allowed_formats', 'overwrite', 'public_id', 'tags', 'timestamp', 'transformation']) signed[k] = String(form?.get(k));
    expect(signed.timestamp).toBe('1794000000');
    expect(form?.get('signature')).toBe(await signParams(signed, SECRET, 'sha256'));
    // Nothing else was fetched: Firestore (role + transfer) and the Cloudinary API only.
    expect(fetch.calls.every((c) => c.url.startsWith('https://firestore.googleapis.com/') || c.url.startsWith('https://api.cloudinary.com/'))).toBe(true);
  });
  it('the owner may copy too, and the target of an id is stable across calls (a retry hits the same id)', async () => {
    const { post } = setup();
    const tok = await token(UID.owner);
    const all = await copiedOf(await post(body([COVER_1, COVER_2, STEP_2, STEP_1]), tok));
    expect(all).toEqual({ [COVER_1]: target(0), [COVER_2]: target(1), [STEP_1]: target(2), [STEP_2]: target(3) });
    expect(await copiedOf(await post(body([STEP_2]), tok))).toEqual({ [STEP_2]: target(3) });
  });
  it('a demo project uses the Firestore emulator and the Cloudinary stub', async () => {
    const { post, fetch } = setup({ env: { FIREBASE_PROJECT_ID: 'demo-x', FIRESTORE_BASE: 'http://127.0.0.1:8181', CLOUDINARY_API_BASE: 'http://127.0.0.1:8792' } });
    const nowSec = Math.floor(NOW / 1000);
    const tok = await new SignJWT({ email_verified: true, auth_time: nowSec - 60 })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-kid-1' })
      .setSubject(UID.editor)
      .setAudience('demo-x')
      .setIssuer('https://securetoken.google.com/demo-x')
      .setIssuedAt(nowSec - 60)
      .setExpirationTime(nowSec + 3000)
      .sign(privateKey);
    expect((await post(body([COVER_1]), tok)).status).toBe(200);
    expect(fetch.calls.find((c) => c.url.includes('/recipeTransfers/'))?.url.startsWith('http://127.0.0.1:8181/v1/projects/demo-x/')).toBe(true);
    expect(fetch.uploads()[0]?.url).toBe('http://127.0.0.1:8792/v1_1/fam-cloud/image/upload');
  });
});

describe('ATTACK: who may copy', () => {
  it('no token is 401; a viewer and a non-member get 403 before the transfer is read', async () => {
    const { post, fetch } = setup();
    const none = await post(body([COVER_1]), null);
    expect(none.status).toBe(401);
    expect(none.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    const viewer = await post(body([COVER_1]), await token(UID.viewer));
    expect(viewer.status).toBe(403);
    expect(await errCode(viewer)).toBe('forbidden');
    expect((await post(body([COVER_1]), await token(UID.stranger))).status).toBe(403);
    expect(fetch.calls.some((c) => c.url.includes('/recipeTransfers/'))).toBe(false);
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('the role is read fresh: an editor removed a moment ago is refused', async () => {
    const roles = { ...ROLES };
    const { post, fetch } = setup({ fetch: fakeFetch({ roles }) });
    const tok = await token(UID.editor);
    expect((await post(body([COVER_1]), tok)).status).toBe(200);
    roles[UID.editor] = '';
    expect((await post(body([COVER_2]), tok)).status).toBe(403);
    expect(fetch.uploads()).toHaveLength(1);
  });
  it('a transfer for another book, or not yet claimed, is 403 (an editor of FAM asks for it)', async () => {
    for (const toFamilyId of [OTHER, null]) {
      const { post, fetch } = setup({ fetch: fakeFetch({ doc: transfer({ toFamilyId }) }) });
      const r = await post(body([COVER_1]));
      expect(r.status).toBe(403);
      expect(await errCode(r)).toBe('forbidden');
      expect(fetch.uploads()).toHaveLength(0);
    }
  });
  it('a transfer the caller may not read, or that does not exist, is 404; a Firestore outage is 502', async () => {
    for (const status of [403, 404]) {
      const { post } = setup({ fetch: fakeFetch({ doc: status }) });
      const r = await post(body([COVER_1]));
      expect(r.status).toBe(404);
      expect(await errCode(r)).toBe('not_found');
    }
    const { post } = setup({ fetch: fakeFetch({ doc: 503 }) });
    expect((await post(body([COVER_1]))).status).toBe(502);
  });
  it('a decided transfer is 409, an expired one 410; nothing is copied', async () => {
    for (const status of ['accepted', 'declined']) {
      const { post, fetch } = setup({ fetch: fakeFetch({ doc: transfer({ status }) }) });
      const r = await post(body([COVER_1]));
      expect(r.status).toBe(409);
      expect(await errCode(r)).toBe('transfer_closed');
      expect(fetch.uploads()).toHaveLength(0);
    }
    const { post, fetch } = setup({ fetch: fakeFetch({ doc: transfer({ expiresAt: new Date(NOW - 1000) }) }) });
    const r = await post(body([COVER_1]));
    expect(r.status).toBe(410);
    expect(await errCode(r)).toBe('transfer_expired');
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('a transfer doc with a broken shape is refused, never trusted', async () => {
    for (const over of [{ expiresAt: 'tomorrow' }, { fromFamilyId: null }, { status: null }]) {
      const { post, fetch } = setup({ fetch: fakeFetch({ doc: transfer(over) }) });
      expect((await post(body([COVER_1]))).status).toBeGreaterThanOrEqual(400);
      expect(fetch.uploads()).toHaveLength(0);
    }
  });
});

describe('ATTACK: which images', () => {
  it('an id that is not in the transfer is refused, and nothing is copied', async () => {
    const { post, fetch } = setup();
    const r = await post(body([COVER_1, `families/${FROM}/cover_notInTheDoc`]));
    expect(r.status).toBe(400);
    expect(await errCode(r)).toBe('bad_request');
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('another family’s photo named in the doc is never copied (the sender cannot launder it)', async () => {
    const { post, fetch } = setup();
    expect((await post(body([FOREIGN]))).status).toBe(400);
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('a member’s "I made this" photo named in the doc is never copied', async () => {
    const { post, fetch } = setup();
    expect((await post(body([MADEIT]))).status).toBe(400);
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('the receiving book’s own folder is not a source either (fromFamilyId decides)', async () => {
    const own = `families/${FAM}/cover_mine1234`;
    const { post, fetch } = setup({ fetch: fakeFetch({ doc: transfer({ recipes: [recipe(own, [])] }) }) });
    expect((await post(body([own]))).status).toBe(400);
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('at most 10 ids, at least one, no duplicates, well-formed ids and ids only', async () => {
    const { post, fetch } = setup();
    const eleven = Array.from({ length: 11 }, (_, i) => `families/${FROM}/c${i}`);
    for (const ids of [eleven, [], [COVER_1, COVER_1], [`families/${FROM}/../${OTHER}/x`], [`families/${FROM}//x`], [7], 'families/x/y', null]) {
      const r = await post(body(ids));
      expect(r.status).toBe(400);
    }
    expect((await post(body([COVER_1], { transferId: 'short' }))).status).toBe(400);
    expect((await post(body([COVER_1], { transferId: `${TR}/../x` }))).status).toBe(400);
    expect((await post(body([COVER_1], { familyId: '../x' }))).status).toBe(400);
    expect((await post('{not json')).status).toBe(400);
    expect(fetch.uploads()).toHaveLength(0);
  });
  it('a URL in the request is never fetched: not as an id, not as an extra field', async () => {
    const { post, fetch } = setup();
    expect((await post(body(['https://evil.example/steal.jpg']))).status).toBe(400);
    expect((await post(body([`https://res.cloudinary.com/fam-cloud/image/upload/${COVER_1}`]))).status).toBe(400);
    const r = await post(body([COVER_1], { file: 'https://evil.example/a.jpg', url: 'http://169.254.169.254/latest', sourceUrl: 'https://evil.example/b.jpg' }));
    expect(r.status).toBe(200);
    expect(fetch.calls.some((c) => c.url.includes('evil.example') || c.url.includes('169.254'))).toBe(false);
    const files = fetch.uploads().map((u) => (u.init?.body as FormData).get('file'));
    expect(files).toEqual([`https://res.cloudinary.com/fam-cloud/image/upload/${COVER_1}`]);
  });
  it('a body over the limit is 413', async () => {
    const { post } = setup();
    const r = await post(body([COVER_1], { pad: 'א'.repeat(5000) }));
    expect(r.status).toBe(413);
    expect(await errCode(r)).toBe('payload_too_large');
  });
});

describe('failures are per image', () => {
  it('one failed upload gives null for that id only', async () => {
    const upload = (form: FormData) =>
      form.get('public_id') === target(1) ? new Response('{"error":{"message":"Resource not found"}}', { status: 400 }) : Response.json({ public_id: form.get('public_id') });
    const { post } = setup({ fetch: fakeFetch({ upload }) });
    const r = await post(body([COVER_1, COVER_2, STEP_1]));
    expect(r.status).toBe(200);
    expect(await copiedOf(r)).toEqual({ [COVER_1]: target(0), [COVER_2]: null, [STEP_1]: target(2) });
  });
  it('a network failure, a broken answer and a public_id outside the target folder are each null', async () => {
    const upload = (form: FormData) => {
      const id = form.get('public_id');
      if (id === target(0)) throw new TypeError('network down');
      if (id === target(1)) return new Response('not json', { status: 200 });
      if (id === target(2)) return Response.json({ public_id: `families/${OTHER}/t${TR}-2` });
      if (id === target(3)) return Response.json({ public_id: 42 });
      return Response.json({ public_id: id });
    };
    const { post } = setup({ fetch: fakeFetch({ upload }) });
    const r = await post(body([COVER_1, COVER_2, STEP_1, STEP_2]));
    expect(r.status).toBe(200);
    expect(await copiedOf(r)).toEqual({ [COVER_1]: null, [COVER_2]: null, [STEP_1]: null, [STEP_2]: null });
  });
  it('an image already copied by an earlier try comes back as the same id (overwrite=false)', async () => {
    const upload = (form: FormData) => Response.json({ public_id: form.get('public_id'), existing: true });
    const { post } = setup({ fetch: fakeFetch({ upload }) });
    expect(await copiedOf(await post(body([COVER_1])))).toEqual({ [COVER_1]: target(0) });
  });
});

describe('limits and CORS like the other routes', () => {
  it('counts against the per-user upload limiter and fails closed without it', async () => {
    const lim = limiter(1);
    const { post } = setup({ env: { UPLOAD_LIMITER: lim } });
    const tok = await token();
    expect((await post(body([COVER_1]), tok)).status).toBe(200);
    const second = await post(body([COVER_1]), tok);
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBe('60');
    expect(lim.keys).toEqual([`upload:${UID.editor}`, `upload:${UID.editor}`]);
    const none = setup({ env: { UPLOAD_LIMITER: undefined as unknown as RateLimiter } });
    expect((await none.post(body([COVER_1]))).status).toBe(503);
  });
  it('an unknown origin is refused with no CORS headers; an allowed one gets them', async () => {
    const { post } = setup();
    const evil = await post(body([COVER_1]), undefined, 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(await errCode(evil)).toBe('forbidden_origin');
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const ok = await post(body([COVER_1]));
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
  });
});
