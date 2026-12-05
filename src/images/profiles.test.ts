import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPRESSION_PROFILES, paintForEncoding } from './compress';

// Phase 8a item 5 (PLAN.md §13ג): images that only go to the AI use a smaller profile; the scan
// kept in the archive stays 1600 px WebP; a transparent background turns white before JPEG.

describe('compression profiles', () => {
  it('AI-only images: 1280 px at quality 0.6; the archived scan: 1600 px WebP', () => {
    expect(COMPRESSION_PROFILES.ai).toEqual({ maxSide: 1280, quality: 0.6, type: 'image/webp' });
    expect(COMPRESSION_PROFILES.archive).toMatchObject({ maxSide: 1600, type: 'image/webp' });
    expect(COMPRESSION_PROFILES.archive.quality).toBeGreaterThan(COMPRESSION_PROFILES.ai.quality);
  });
});

describe('painting before encoding', () => {
  function fakeCtx() {
    const calls: string[] = [];
    const ctx = {
      canvas: { width: 40, height: 30 },
      fillStyle: '',
      globalCompositeOperation: 'source-over',
      imageSmoothingQuality: 'low',
      fillRect: (...a: number[]) => calls.push(`fillRect ${a.join(',')} ${ctx.fillStyle}`),
      drawImage: () => calls.push('drawImage'),
    };
    return { ctx, calls };
  }
  const bitmap = {} as ImageBitmap;

  it('JPEG: white first, then the picture (transparent pixels would turn black)', () => {
    const { ctx, calls } = fakeCtx();
    paintForEncoding(ctx as unknown as CanvasRenderingContext2D, bitmap, 40, 30, 'image/jpeg');
    expect(calls).toEqual(['fillRect 0,0,40,30 #ffffff', 'drawImage']);
  });
  it('WebP keeps transparency', () => {
    const { ctx, calls } = fakeCtx();
    paintForEncoding(ctx as unknown as CanvasRenderingContext2D, bitmap, 40, 30, 'image/webp');
    expect(calls).toEqual(['drawImage']);
  });
});

describe('import photos use both profiles', () => {
  afterEach(() => {
    vi.doUnmock('../images/compress');
    vi.resetModules();
  });

  it('the AI gets the small copy, the archive (scan upload) the 1600 px one; the advisor sends only the small one', async () => {
    const seen: { maxSide?: number; quality?: number }[] = [];
    vi.doMock('../images/compress', async (orig) => ({
      ...(await orig<typeof import('./compress')>()),
      compressImage: async (_f: Blob, o: { maxSide?: number; quality?: number } = {}) => {
        seen.push(o);
        return { blob: new Blob([`img-${o.maxSide}`], { type: 'image/webp' }), width: 1, height: 1 };
      },
      // UX D1: an import photo is decoded once and both profiles come out of that one decode.
      compressImageVariants: async (_f: Blob, variants: { maxSide?: number; quality?: number }[]) =>
        variants.map((o) => {
          seen.push(o);
          return { blob: new Blob([`img-${o.maxSide}`], { type: 'image/webp' }), width: 1, height: 1 };
        }),
    }));
    const { prepareImage, prepareAiImage } = await import('../import/files');
    const p = await prepareImage(new Blob(['x'], { type: 'image/jpeg' }));
    expect(seen.map((o) => o.maxSide).sort()).toEqual([1280, 1600]);
    expect(await p.blob.text()).toBe('img-1600');
    expect(atob(p.data)).toBe('img-1280');
    seen.length = 0;
    const a = await prepareAiImage(new Blob(['x'], { type: 'image/jpeg' }));
    expect(seen).toEqual([COMPRESSION_PROFILES.ai]);
    expect(atob(a.data)).toBe('img-1280');
  });
});
