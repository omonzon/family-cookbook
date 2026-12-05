import { describe, expect, it } from 'vitest';
import {
  ACCEPTED_TYPES,
  ImageDecodeError,
  MAX_INPUT_BYTES,
  MAX_UPLOAD_BYTES,
  fitWithin,
  isAcceptedFile,
  isWithinUploadLimit,
} from './compress';

describe('fitWithin', () => {
  it('scales the longer side down to maxSide, keeping the ratio', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
  });

  it('never upscales', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1600, 1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it('handles extreme aspect ratios and stays >= 1', () => {
    expect(fitWithin(600, 2400, 1600)).toEqual({ width: 400, height: 1600 });
    expect(fitWithin(2400, 500, 320)).toEqual({ width: 320, height: 67 });
    expect(fitWithin(10000, 1, 1600)).toEqual({ width: 1600, height: 1 });
    expect(fitWithin(1, 10000, 1600)).toEqual({ width: 1, height: 1600 });
  });

  it('survives garbage input', () => {
    expect(fitWithin(0, 0, 1600)).toEqual({ width: 1, height: 1 });
    expect(fitWithin(-5, 10, 1600)).toEqual({ width: 1, height: 1 });
    expect(fitWithin(NaN, 10, 1600)).toEqual({ width: 1, height: 1 });
    expect(fitWithin(800, 600, 0)).toEqual({ width: 800, height: 600 });
  });
});

describe('isAcceptedFile', () => {
  const MB = 1024 * 1024;

  it('accepts every listed type', () => {
    for (const type of ACCEPTED_TYPES) {
      expect(isAcceptedFile({ type, name: 'x', size: MB })).toBe('ok');
    }
  });

  it('rejects other types', () => {
    expect(isAcceptedFile({ type: 'image/gif', name: 'a.gif', size: MB })).toBe('type');
    expect(isAcceptedFile({ type: 'application/pdf', name: 'a.pdf', size: MB })).toBe('type');
    expect(isAcceptedFile({ type: 'image/svg+xml', name: 'a.svg', size: MB })).toBe('type');
    expect(isAcceptedFile({ type: 'text/plain', name: 'a.heic', size: MB })).toBe('type');
  });

  it('detects HEIC/HEIF by extension when the browser gives an empty type', () => {
    expect(isAcceptedFile({ type: '', name: 'IMG_0001.HEIC', size: MB })).toBe('ok');
    expect(isAcceptedFile({ type: '', name: 'תמונה של עוגה.heif', size: MB })).toBe('ok');
    expect(isAcceptedFile({ type: 'application/octet-stream', name: 'a.heic', size: MB })).toBe('ok');
    expect(isAcceptedFile({ type: '', name: 'photo.jpg', size: MB })).toBe('ok');
    expect(isAcceptedFile({ type: '', name: 'noextension', size: MB })).toBe('type');
    expect(isAcceptedFile({ type: '', name: 'doc.pdf', size: MB })).toBe('type');
  });

  it('enforces the 25 MB input limit and rejects empty files', () => {
    expect(MAX_INPUT_BYTES).toBe(25 * MB);
    expect(isAcceptedFile({ type: 'image/jpeg', name: 'a.jpg', size: 25 * MB })).toBe('ok');
    expect(isAcceptedFile({ type: 'image/jpeg', name: 'a.jpg', size: 25 * MB + 1 })).toBe('size');
    expect(isAcceptedFile({ type: 'image/jpeg', name: 'a.jpg', size: 0 })).toBe('size');
  });

  it('reports type before size', () => {
    expect(isAcceptedFile({ type: 'image/gif', name: 'a.gif', size: 30 * MB })).toBe('type');
  });
});

describe('limits and errors', () => {
  it('checks the compressed size against MAX_UPLOAD_BYTES', () => {
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(isWithinUploadLimit({ size: MAX_UPLOAD_BYTES })).toBe(true);
    expect(isWithinUploadLimit({ size: MAX_UPLOAD_BYTES + 1 })).toBe(false);
  });

  it('ImageDecodeError is identifiable and keeps its cause', () => {
    const cause = new Error('boom');
    const e = new ImageDecodeError('x', { cause });
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(ImageDecodeError);
    expect(e.name).toBe('ImageDecodeError');
    expect(e.cause).toBe(cause);
  });
});
