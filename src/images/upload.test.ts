import { describe, expect, it, vi } from 'vitest';
import { ImageDecodeError, ImageTooLargeError } from './compress';
import {
  UploadCancelled,
  UploadError,
  destroyImage,
  requestSignature,
  retryDelayMs,
  uploadErrorMessage,
  uploadPhoto,
  uploadToCloudinary,
} from './upload';

const WORKER = 'https://worker.example.workers.dev';
const FAMILY = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const UPLOAD_URL = 'https://api.cloudinary.com/v1_1/demo-cloud/image/upload';
const PUBLIC_ID = `families/${FAMILY}/cover_x9Kq2LmZ`;
const CLOUDINARY_OK = JSON.stringify({ public_id: PUBLIC_ID, width: 1600, height: 1200, format: 'webp', bytes: 123456 });

const getToken = () => Promise.resolve('firebase-id-token');
const photo = () => new Blob(['pixels-pixels'], { type: 'image/webp' });

// --- fakes ----------------------------------------------------------------------------------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function workerErr(status: number, code: string, headers: Record<string, string> = {}): Response {
  return json({ error: { code, message: `msg ${code}` } }, status, headers);
}

function signOk(n: number): Response {
  return json({
    uploadUrl: UPLOAD_URL,
    fields: { api_key: '123456789012345', timestamp: String(1700000000 + n), signature: `sig-${n}`, folder: `families/${FAMILY}` },
  });
}

/** Sleep that returns immediately (optionally running a side effect), recording requested delays. */
function fakeSleep(sideEffect?: () => void) {
  return vi.fn<(ms: number, signal?: AbortSignal) => Promise<void>>(async () => {
    sideEffect?.();
  });
}

/** Sequence of canned responses; one per fetch call. */
function fakeFetch(...responses: (Response | Error)[]) {
  const queue = [...responses];
  return vi.fn<typeof fetch>(() => {
    const next = queue.shift();
    if (!next) return Promise.reject(new Error('fetch called more often than scripted'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
}

interface ProgressLike {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}

class FakeXhr {
  upload: { onprogress: ((e: ProgressLike) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  status = 0;
  responseText = '';
  headers: Record<string, string> = {};
  method = '';
  url = '';
  body: FormData | null = null;
  aborted = false;
  private readonly onSend: (xhr: FakeXhr) => void;
  constructor(onSend: (xhr: FakeXhr) => void) {
    this.onSend = onSend;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  send(body: FormData) {
    this.body = body;
    this.onSend(this);
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  getResponseHeader(name: string) {
    return this.headers[name.toLowerCase()] ?? null;
  }
  respond(status: number, text: string, headers: Record<string, string> = {}) {
    this.status = status;
    this.responseText = text;
    this.headers = headers;
    this.onload?.();
  }
}

/** One behaviour per XHR created; the last one repeats if more are needed. */
function fakeXhrFactory(...behaviours: ((xhr: FakeXhr) => void)[]) {
  const created: FakeXhr[] = [];
  const createXhr = () => {
    const behaviour = behaviours[Math.min(created.length, behaviours.length - 1)] ?? (() => {});
    const xhr = new FakeXhr(behaviour);
    created.push(xhr);
    return xhr as unknown as XMLHttpRequest;
  };
  return { createXhr, created };
}

const succeed = (xhr: FakeXhr) => xhr.respond(200, CLOUDINARY_OK);
const failWith = (status: number, body = '{}', headers: Record<string, string> = {}) => (xhr: FakeXhr) => xhr.respond(status, body, headers);
const hang = () => {};

// --- requestSignature / destroyImage --------------------------------------------------------

describe('requestSignature', () => {
  it('posts the contract request and returns the signed fields', async () => {
    const fetchFn = fakeFetch(signOk(1));
    const result = await requestSignature(`${WORKER}/`, getToken, FAMILY, 'cover', undefined, { fetch: fetchFn });
    expect(result.uploadUrl).toBe(UPLOAD_URL);
    expect(result.fields.signature).toBe('sig-1');

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${WORKER}/upload/sign`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer firebase-id-token', 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual({ familyId: FAMILY, kind: 'cover' });
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [400, 'bad_request'],
    [502, 'upstream'],
  ])('maps %i to %s', async (status, code) => {
    const fetchFn = fakeFetch(workerErr(status, code));
    const error = await requestSignature(WORKER, getToken, FAMILY, 'step', undefined, { fetch: fetchFn }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UploadError);
    expect(error).toMatchObject({ code, status });
  });

  it('reads Retry-After on 429', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited', { 'Retry-After': '17' }));
    const error = await requestSignature(WORKER, getToken, FAMILY, 'scan', undefined, { fetch: fetchFn }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'rate_limited', status: 429, retryAfter: 17 });
  });

  it('falls back to the status when the error body is not JSON', async () => {
    const fetchFn = fakeFetch(new Response('<html>bad gateway</html>', { status: 502 }));
    const error = await requestSignature(WORKER, getToken, FAMILY, 'cover', undefined, { fetch: fetchFn }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'upstream', status: 502 });
  });

  it('treats a fetch rejection as a network error and an abort as cancellation', async () => {
    const net = fakeFetch(new TypeError('Failed to fetch'));
    await expect(requestSignature(WORKER, getToken, FAMILY, 'cover', undefined, { fetch: net })).rejects.toMatchObject({ code: 'network' });

    const abort = fakeFetch(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await expect(requestSignature(WORKER, getToken, FAMILY, 'cover', undefined, { fetch: abort })).rejects.toBeInstanceOf(UploadCancelled);
  });

  it('rejects non-https upload urls and malformed bodies', async () => {
    const http = fakeFetch(json({ uploadUrl: 'http://api.cloudinary.com/x', fields: {} }));
    await expect(requestSignature(WORKER, getToken, FAMILY, 'cover', undefined, { fetch: http })).rejects.toMatchObject({ code: 'upstream' });
    const junk = fakeFetch(json({ nope: true }));
    await expect(requestSignature(WORKER, getToken, FAMILY, 'cover', undefined, { fetch: junk })).rejects.toMatchObject({ code: 'upstream' });
  });

  it('does not call the network when already aborted', async () => {
    const fetchFn = fakeFetch(signOk(1));
    const controller = new AbortController();
    controller.abort();
    await expect(requestSignature(WORKER, getToken, FAMILY, 'cover', controller.signal, { fetch: fetchFn })).rejects.toBeInstanceOf(UploadCancelled);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('destroyImage', () => {
  it('posts familyId and publicId and returns the result', async () => {
    const fetchFn = fakeFetch(json({ result: 'ok' }), json({ result: 'not found' }));
    await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn })).resolves.toBe('ok');
    await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn })).resolves.toBe('not found');
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${WORKER}/upload/destroy`);
    expect(JSON.parse(init.body as string)).toEqual({ familyId: FAMILY, publicId: PUBLIC_ID });
  });

  it('surfaces a 403', async () => {
    const fetchFn = fakeFetch(workerErr(403, 'forbidden'));
    await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn })).rejects.toMatchObject({ code: 'forbidden' });
  });

  // Final review L3: destroying shares the uploader's 30 per minute, so a burst of destroys (a book that was left, a
  // cancelled import) is rate limited; the clean-up asks again later instead of leaving the upload at Cloudinary.
  it('asks again after a 429, with the backoff and the Retry-After of uploadPhoto, and resolves when the Worker says ok', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited', { 'Retry-After': '7' }), workerErr(429, 'rate_limited'), json({ result: 'ok' }));
    const sleep = fakeSleep();
    await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn, sleep, random: () => 0 })).resolves.toBe('ok');
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([7000, 2000]);
    // The same request each time: the same family and image.
    for (const [, init] of fetchFn.mock.calls as [string, RequestInit][]) expect(JSON.parse(init.body as string)).toEqual({ familyId: FAMILY, publicId: PUBLIC_ID });
  });

  // Final review N3: the limiter's window is a minute, so the full Retry-After is waited (uploadPhoto's 30 s cap would ask
  // again inside the same window), with a little jitter so a burst of clean-ups does not come back in one lump.
  it('waits the full Retry-After (up to about 65 s) plus a little jitter, never less than asked', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited', { 'Retry-After': '45' }), workerErr(429, 'rate_limited', { 'Retry-After': '600' }), json({ result: 'ok' }));
    const sleep = fakeSleep();
    await destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn, sleep, random: () => 0.5 });
    const waits = sleep.mock.calls.map((c) => c[0]);
    expect(waits[0]).toBeGreaterThanOrEqual(45_000);
    expect(waits[0]).toBeLessThanOrEqual(45_000 + 1000);
    expect(waits[1]).toBeGreaterThanOrEqual(65_000); // a silly Retry-After is capped at 65 s (the jitter is on top)
    expect(waits[1]).toBeLessThanOrEqual(65_000 + 1000);
    // And with real randomness it stays in the same window.
    const again = fakeSleep();
    await destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fakeFetch(workerErr(429, 'rate_limited', { 'Retry-After': '10' }), json({ result: 'ok' })), sleep: again });
    expect(again.mock.calls[0]?.[0]).toBeGreaterThanOrEqual(10_000);
    expect(again.mock.calls[0]?.[0]).toBeLessThanOrEqual(11_000);
  });

  it('gives up after the attempts are used (best effort: the error is the last one, the caller swallows it)', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited'), workerErr(429, 'rate_limited'), workerErr(429, 'rate_limited'));
    const sleep = fakeSleep();
    await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn, sleep })).rejects.toMatchObject({ code: 'rate_limited' });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not repeat for anything but rate limiting: a 403, a 400 and a not-found answer are final', async () => {
    for (const res of [workerErr(403, 'forbidden'), workerErr(400, 'bad_request')]) {
      const fetchFn = fakeFetch(res);
      const sleep = fakeSleep();
      await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, undefined, { fetch: fetchFn, sleep })).rejects.toBeInstanceOf(UploadError);
      expect(fetchFn).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it('a cancelled wait stops the retrying (leaving the page)', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited'), json({ result: 'ok' }));
    const controller = new AbortController();
    const sleep = fakeSleep(() => controller.abort());
    await expect(destroyImage(WORKER, getToken, FAMILY, PUBLIC_ID, controller.signal, { fetch: fetchFn, sleep })).rejects.toBeInstanceOf(UploadCancelled);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

// --- uploadToCloudinary ---------------------------------------------------------------------

describe('uploadToCloudinary', () => {
  it('sends the fields as-is plus the file, and reports progress', async () => {
    const { createXhr, created } = fakeXhrFactory((xhr) => {
      xhr.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 });
      xhr.upload.onprogress?.({ lengthComputable: false, loaded: 50, total: 0 }); // ignored
      xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
      xhr.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
      succeed(xhr);
    });
    const seen: number[] = [];
    const fields = { api_key: 'k', timestamp: '1700000001', signature: 'sig-1', folder: `families/${FAMILY}` };
    const result = await uploadToCloudinary(UPLOAD_URL, fields, photo(), { onProgress: (f) => seen.push(f), createXhr });

    expect(result).toEqual({ publicId: PUBLIC_ID, width: 1600, height: 1200, format: 'webp' });
    expect(seen).toEqual([0.25, 0.5, 1]);
    const xhr = created[0] as FakeXhr;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe(UPLOAD_URL);
    const body = xhr.body as FormData;
    for (const [key, value] of Object.entries(fields)) expect(body.get(key)).toBe(value);
    const file = body.get('file') as File;
    expect(file.size).toBe(photo().size);
    expect(file.name).toBe('photo.webp');
  });

  it('rejects with UploadCancelled and aborts the request when the signal fires', async () => {
    const { createXhr, created } = fakeXhrFactory(hang);
    const controller = new AbortController();
    const pending = uploadToCloudinary(UPLOAD_URL, {}, photo(), { signal: controller.signal, createXhr });
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(UploadCancelled);
    expect((created[0] as FakeXhr).aborted).toBe(true);
  });

  it('does not start when the signal is already aborted', async () => {
    const { createXhr, created } = fakeXhrFactory(succeed);
    const controller = new AbortController();
    controller.abort();
    await expect(uploadToCloudinary(UPLOAD_URL, {}, photo(), { signal: controller.signal, createXhr })).rejects.toBeInstanceOf(UploadCancelled);
    expect(created).toHaveLength(0);
  });

  it('classifies failures', async () => {
    const run = (behaviour: (xhr: FakeXhr) => void) => {
      const { createXhr } = fakeXhrFactory(behaviour);
      return uploadToCloudinary(UPLOAD_URL, {}, photo(), { createXhr }).catch((e: unknown) => e);
    };
    expect(await run((x) => x.onerror?.())).toMatchObject({ code: 'network' });
    expect(await run(failWith(503))).toMatchObject({ code: 'upstream', status: 503 });
    expect(await run(failWith(429, '{}', { 'retry-after': '9' }))).toMatchObject({ code: 'rate_limited', retryAfter: 9 });
    expect(await run(failWith(403, JSON.stringify({ error: { message: 'Invalid Signature' } })))).toMatchObject({ code: 'forbidden' });
    expect(await run(failWith(400, JSON.stringify({ error: { message: 'Image format not allowed' } })))).toMatchObject({ code: 'unsupported_format' });
    expect(await run((x) => x.respond(200, 'not json'))).toMatchObject({ code: 'upstream' });
  });
});

// --- uploadPhoto ----------------------------------------------------------------------------

describe('uploadPhoto', () => {
  const base = { workerUrl: WORKER, getToken, familyId: FAMILY, kind: 'cover' as const };

  it('signs, uploads and reports progress from 0 to 1', async () => {
    const fetchFn = fakeFetch(signOk(1));
    const { createXhr } = fakeXhrFactory((xhr) => {
      xhr.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 });
      succeed(xhr);
    });
    const sleep = fakeSleep();
    const seen: number[] = [];
    const result = await uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep, onProgress: (f) => seen.push(f) });
    expect(result).toEqual({ publicId: PUBLIC_ID, width: 1600, height: 1200 });
    expect(seen).toEqual([0, 0.5, 1]);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries a 503 from the Worker after 1 s, then succeeds', async () => {
    const fetchFn = fakeFetch(workerErr(503, 'upstream'), signOk(2));
    const { createXhr, created } = fakeXhrFactory(succeed);
    const sleep = fakeSleep();
    const result = await uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep });
    expect(result.publicId).toBe(PUBLIC_ID);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0]?.[0]).toBe(1000);
    expect(((created[0] as FakeXhr).body as FormData).get('signature')).toBe('sig-2');
  });

  it('re-signs before each retry when Cloudinary fails', async () => {
    const fetchFn = fakeFetch(signOk(1), signOk(2), signOk(3));
    const { createXhr, created } = fakeXhrFactory(failWith(503), failWith(502), succeed);
    const sleep = fakeSleep();
    await uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(created.map((x) => (x.body as FormData).get('signature'))).toEqual(['sig-1', 'sig-2', 'sig-3']);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
  });

  it('retries a network error from the upload itself', async () => {
    const fetchFn = fakeFetch(signOk(1), signOk(2));
    const { createXhr } = fakeXhrFactory((x) => x.onerror?.(), succeed);
    const sleep = fakeSleep();
    await expect(uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep })).resolves.toMatchObject({ publicId: PUBLIC_ID });
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('honours Retry-After on 429', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited', { 'Retry-After': '7' }), signOk(2));
    const { createXhr } = fakeXhrFactory(succeed);
    const sleep = fakeSleep();
    await uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep });
    expect(sleep.mock.calls[0]?.[0]).toBe(7000);
  });

  it('caps Retry-After at 30 s', async () => {
    const fetchFn = fakeFetch(workerErr(429, 'rate_limited', { 'Retry-After': '600' }), signOk(2));
    const { createXhr } = fakeXhrFactory(succeed);
    const sleep = fakeSleep();
    await uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep });
    expect(sleep.mock.calls[0]?.[0]).toBe(30_000);
  });

  it('does not retry a 403', async () => {
    const fetchFn = fakeFetch(workerErr(403, 'forbidden'), signOk(2));
    const { createXhr, created } = fakeXhrFactory(succeed);
    const sleep = fakeSleep();
    await expect(uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep })).rejects.toMatchObject({ code: 'forbidden' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(0);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('does not retry other 4xx from Cloudinary', async () => {
    const fetchFn = fakeFetch(signOk(1), signOk(2));
    const { createXhr, created } = fakeXhrFactory(failWith(400, JSON.stringify({ error: { message: 'Invalid image file' } })), succeed);
    const sleep = fakeSleep();
    await expect(uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep })).rejects.toMatchObject({ code: 'unsupported_format' });
    expect(created).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after 3 attempts with the last error', async () => {
    const fetchFn = fakeFetch(workerErr(503, 'upstream'), workerErr(503, 'upstream'), workerErr(502, 'upstream'), signOk(4));
    const sleep = fakeSleep();
    await expect(uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, sleep })).rejects.toMatchObject({ code: 'upstream', status: 502 });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
  });

  it('stops without retrying when cancelled during the upload', async () => {
    const fetchFn = fakeFetch(signOk(1), signOk(2));
    const { createXhr, created } = fakeXhrFactory(hang);
    const sleep = fakeSleep();
    const controller = new AbortController();
    const pending = uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep, signal: controller.signal });
    await vi.waitFor(() => expect(created).toHaveLength(1));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(UploadCancelled);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('stops when cancelled during the backoff sleep', async () => {
    const fetchFn = fakeFetch(workerErr(503, 'upstream'), signOk(2));
    const { createXhr, created } = fakeXhrFactory(succeed);
    const controller = new AbortController();
    const sleep = fakeSleep(() => controller.abort());
    await expect(uploadPhoto({ ...base, blob: photo(), fetch: fetchFn, createXhr, sleep, signal: controller.signal })).rejects.toBeInstanceOf(UploadCancelled);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(0);
  });
});

describe('retryDelayMs', () => {
  it('backs off 1s, 2s, 4s and respects Retry-After within the cap', () => {
    expect([1, 2, 3].map((n) => retryDelayMs(n))).toEqual([1000, 2000, 4000]);
    expect(retryDelayMs(1, 5)).toBe(5000);
    expect(retryDelayMs(3, 1)).toBe(4000);
    expect(retryDelayMs(1, 999)).toBe(30_000);
  });
});

describe('uploadErrorMessage', () => {
  const msg = (code: ConstructorParameters<typeof UploadError>[0]) => uploadErrorMessage(new UploadError(code, 'x'));

  it('gives distinct short Hebrew messages', () => {
    const messages = [
      uploadErrorMessage(new UploadCancelled()),
      msg('forbidden'),
      msg('unauthenticated'),
      msg('rate_limited'),
      msg('network'),
      msg('unsupported_format'),
      msg('upstream'),
      uploadErrorMessage(new ImageDecodeError()),
      uploadErrorMessage(new ImageTooLargeError()),
      uploadErrorMessage(new Error('???')),
    ];
    for (const m of messages) expect(m).toMatch(/[֐-׿]/);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it('mentions the key idea of each case', () => {
    expect(uploadErrorMessage(new UploadCancelled())).toContain('בוטלה');
    expect(msg('forbidden')).toContain('הרשאה');
    expect(msg('rate_limited')).toContain('דקה');
    expect(msg('network')).toContain('רשת');
    expect(msg('unsupported_format')).toContain('פורמט');
  });
});
