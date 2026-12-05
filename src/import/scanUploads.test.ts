import { describe, expect, it, vi } from 'vitest';
import { ScanUploads, mergeScanIds, type ScanSlot, type UploadFn } from './scanUploads';

const blobs = (n: number) => Array.from({ length: n }, (_, i) => new Blob([`עמוד ${i + 1}`]));
const idOf = (i: number) => `families/fam${'x'.repeat(9)}/scan${i + 1}${'q'.repeat(8)}`;
const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

/** An upload whose finishing is controlled by the test. */
function controlled() {
  const calls: { index: number; resolve: (id?: string) => void; reject: (e?: Error) => void; progress: (f: number) => void; signal: AbortSignal }[] = [];
  const upload: UploadFn = (_blob, onProgress, signal) =>
    new Promise((resolve, reject) => {
      const index = calls.length;
      calls.push({ index: calls.length, resolve: (id) => resolve({ publicId: id ?? idOf(index) }), reject: (e) => reject(e ?? new Error('network')), progress: onProgress, signal });
    });
  return { calls, upload };
}

describe('ScanUploads', () => {
  it('uploads at most 3 at a time, in page order', async () => {
    const { calls, upload } = controlled();
    const u = new ScanUploads(blobs(5), upload, 3);
    void u.start();
    await tick();
    expect(calls).toHaveLength(3);
    expect(u.getSnapshot().map((s) => s.status)).toEqual(['uploading', 'uploading', 'uploading', 'uploading', 'uploading']);
    calls[0]?.resolve();
    await tick();
    expect(calls).toHaveLength(4);
    calls[1]?.resolve();
    await tick();
    expect(calls).toHaveLength(5);
  });

  it('keeps the page slots in order when uploads finish out of order', async () => {
    const { calls, upload } = controlled();
    const u = new ScanUploads(blobs(3), upload, 3);
    void u.start();
    await tick();
    calls[2]?.resolve(idOf(2));
    await tick();
    calls[0]?.resolve(idOf(0));
    await tick();
    const slots = u.getSnapshot();
    expect(slots.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(slots.map((s) => s.publicId)).toEqual([idOf(0), null, idOf(2)]);
    expect(slots.map((s) => s.status)).toEqual(['done', 'uploading', 'done']);
  });

  it('reports progress per page and a failed page as failed, with the others unharmed', async () => {
    const { calls, upload } = controlled();
    const u = new ScanUploads(blobs(2), upload, 3);
    void u.start();
    await tick();
    calls[0]?.progress(0.4);
    expect(u.getSnapshot()[0]?.progress).toBe(0.4);
    calls[1]?.reject(new Error('network'));
    calls[0]?.resolve(idOf(0));
    await tick();
    const slots = u.getSnapshot();
    expect(slots[0]).toMatchObject({ status: 'done', publicId: idOf(0) });
    expect(slots[1]).toMatchObject({ status: 'failed', publicId: null });
    expect(u.doneIds()).toEqual([idOf(0)]);
  });

  it('retry uploads only that page again', async () => {
    const { calls, upload } = controlled();
    const u = new ScanUploads(blobs(2), upload, 3);
    void u.start();
    await tick();
    calls[0]?.resolve(idOf(0));
    calls[1]?.reject(new Error('network'));
    await tick();
    expect(u.getSnapshot()[1]?.status).toBe('failed');
    u.retry(1);
    await tick();
    expect(calls).toHaveLength(3);
    expect(u.getSnapshot()[1]?.status).toBe('uploading');
    calls[2]?.resolve(idOf(1));
    await tick();
    expect(u.getSnapshot().map((s) => s.status)).toEqual(['done', 'done']);
  });

  it('notifies subscribers, hands out a stable snapshot between changes, and stops after abort', async () => {
    const { calls, upload } = controlled();
    const u = new ScanUploads(blobs(1), upload, 3);
    const seen = vi.fn();
    const off = u.subscribe(seen);
    void u.start();
    await tick();
    const a = u.getSnapshot();
    expect(u.getSnapshot()).toBe(a);
    calls[0]?.progress(0.5);
    expect(u.getSnapshot()).not.toBe(a);
    expect(seen).toHaveBeenCalled();
    u.abort();
    expect(calls[0]?.signal.aborted).toBe(true);
    off();
  });

  it('caps the pages at the limit it was given', () => {
    const u = new ScanUploads(blobs(25), controlled().upload, 3, 20);
    expect(u.getSnapshot()).toHaveLength(20);
  });
});

describe('mergeScanIds (the editor puts finished uploads in at their page position)', () => {
  const slot = (index: number, done: boolean): ScanSlot => ({ index, status: done ? 'done' : 'uploading', progress: done ? 1 : 0, publicId: done ? idOf(index) : null, error: null });

  it('appends pages in order as they finish', () => {
    const first = mergeScanIds([], [slot(0, true), slot(1, false), slot(2, false)], new Set());
    expect(first.ids).toEqual([idOf(0)]);
    const second = mergeScanIds(first.ids, [slot(0, true), slot(1, true), slot(2, false)], first.applied);
    expect(second.ids).toEqual([idOf(0), idOf(1)]);
  });

  it('puts an earlier page before a later one that finished first', () => {
    const first = mergeScanIds([], [slot(0, false), slot(1, false), slot(2, true)], new Set());
    expect(first.ids).toEqual([idOf(2)]);
    const second = mergeScanIds(first.ids, [slot(0, false), slot(1, true), slot(2, true)], first.applied);
    expect(second.ids).toEqual([idOf(1), idOf(2)]);
    const third = mergeScanIds(second.ids, [slot(0, true), slot(1, true), slot(2, true)], second.applied);
    expect(third.ids).toEqual([idOf(0), idOf(1), idOf(2)]);
  });

  it('never re-adds a page the person removed, and keeps a scan they added themselves', () => {
    const slots = [slot(0, true), slot(1, true)];
    const own = 'families/famxxxxxxxxx/own_scan_by_hand';
    const out = mergeScanIds([own], slots, new Set([0]));
    expect(out.ids).toEqual([own, idOf(1)]);
  });

  it('is idempotent', () => {
    const slots = [slot(0, true), slot(1, true)];
    const a = mergeScanIds([], slots, new Set());
    const b = mergeScanIds(a.ids, slots, a.applied);
    expect(b.ids).toEqual(a.ids);
  });
});
