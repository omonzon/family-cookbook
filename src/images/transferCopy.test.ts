import { describe, expect, it, vi } from 'vitest';
import { UploadError, copyTransferImages } from './upload';

// Item 6: the client of the Worker's POST /transfers/images. The answer is checked: only the ids that
// were asked for, and only new ids inside the receiving book's folder.

const TO = 'fCohen000000000000001';
const FROM = 'fLevi0000000000000001';
const TID = 'Tq7Wz3Lm9Pk2Xc5Vb8Nn';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('copyTransferImages', () => {
  it('posts the transfer, the book and the ids with the token, and keeps the good answers', async () => {
    const fetch = vi.fn(async () =>
      json({ copied: { [`families/${FROM}/a`]: `families/${TO}/t${TID}-0`, [`families/${FROM}/b`]: null, [`families/${FROM}/c`]: 'families/fElse000000000000001/x', extra: `families/${TO}/y` } }),
    );
    const out = await copyTransferImages('https://w.example', async () => 'tok', { transferId: TID, familyId: TO, publicIds: [`families/${FROM}/a`, `families/${FROM}/b`, `families/${FROM}/c`, `families/${FROM}/d`] }, undefined, { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(out).toEqual({ [`families/${FROM}/a`]: `families/${TO}/t${TID}-0`, [`families/${FROM}/b`]: null, [`families/${FROM}/c`]: null, [`families/${FROM}/d`]: null });
    const [url, init] = (fetch.mock.calls[0] ?? []) as unknown as [string, RequestInit];
    expect(url).toBe('https://w.example/transfers/images');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(init?.body))).toEqual({ transferId: TID, familyId: TO, publicIds: [`families/${FROM}/a`, `families/${FROM}/b`, `families/${FROM}/c`, `families/${FROM}/d`] });
  });

  it('more than 10 or none is refused before any request; a malformed or failed answer throws', async () => {
    const fetch = vi.fn(async () => json({ copied: {} }));
    const deps = { fetch: fetch as unknown as typeof globalThis.fetch };
    await expect(copyTransferImages('https://w.example', async () => 't', { transferId: TID, familyId: TO, publicIds: Array.from({ length: 11 }, (_, i) => `families/${FROM}/${i}`) }, undefined, deps)).rejects.toThrow(UploadError);
    await expect(copyTransferImages('https://w.example', async () => 't', { transferId: TID, familyId: TO, publicIds: [] }, undefined, deps)).rejects.toThrow(UploadError);
    expect(fetch).not.toHaveBeenCalled();
    const bad = { fetch: (async () => json({ nope: 1 })) as unknown as typeof globalThis.fetch };
    await expect(copyTransferImages('https://w.example', async () => 't', { transferId: TID, familyId: TO, publicIds: [`families/${FROM}/a`] }, undefined, bad)).rejects.toThrow(/Malformed/);
    const denied = { fetch: (async () => json({ error: { code: 'forbidden', message: 'no' } }, 403)) as unknown as typeof globalThis.fetch };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(copyTransferImages('https://w.example', async () => 't', { transferId: TID, familyId: TO, publicIds: [`families/${FROM}/a`] }, undefined, denied)).rejects.toMatchObject({ code: 'forbidden' });
  });
});
