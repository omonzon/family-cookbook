// UX D1: the original photos of an import (the "scans" kept with the recipe) go up to Cloudinary
// beside the AI call instead of before the review screen. This is the little store that keeps one
// slot per page, in page order, whatever order the uploads finish in, with progress, failures and
// a retry for one page. The review screen reads it (useSyncExternalStore); the editor puts the
// finished ids into the recipe at their page position (mergeScanIds).

export type ScanSlotStatus = 'uploading' | 'done' | 'failed';

export interface ScanSlot {
  /** The page's position in the import (0-based). Never changes. */
  index: number;
  status: ScanSlotStatus;
  /** 0..1 while uploading. */
  progress: number;
  /** The Cloudinary public id once `done`. */
  publicId: string | null;
  error: string | null;
}

export type UploadFn = (blob: Blob, onProgress: (fraction: number) => void, signal: AbortSignal) => Promise<{ publicId: string }>;

export class ScanUploads {
  private slots: ScanSlot[];
  private readonly blobs: Blob[];
  private readonly queue: number[] = [];
  private running = 0;
  private stopped = false;
  private readonly listeners = new Set<() => void>();
  private readonly controller = new AbortController();
  private idle: (() => void)[] = [];
  /** Called with the id of an upload that finished at the server after `abort()`: nobody will use it. */
  onOrphan: ((publicId: string) => void) | null = null;

  private readonly upload: UploadFn;
  private readonly limit: number;

  constructor(blobs: readonly Blob[], upload: UploadFn, limit = 3, max = Number.POSITIVE_INFINITY) {
    this.upload = upload;
    this.limit = limit;
    this.blobs = blobs.slice(0, max);
    this.slots = this.blobs.map((_, index) => ({ index, status: 'uploading', progress: 0, publicId: null, error: null }));
  }

  /** The same array until something changes. */
  getSnapshot = (): ScanSlot[] => this.slots;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Starts every page (at most `limit` at a time, in page order). Resolves when nothing is running or waiting. */
  start(): Promise<void> {
    for (const s of this.slots) if (s.status === 'uploading' && !this.queue.includes(s.index)) this.queue.push(s.index);
    this.pump();
    return this.settled();
  }

  /** Uploads one failed page again. */
  retry(index: number): void {
    const slot = this.slots[index];
    if (this.stopped || !slot || slot.status !== 'failed') return;
    this.patch(index, { status: 'uploading', progress: 0, error: null });
    this.queue.push(index);
    this.pump();
  }

  /** The ids of the pages that are up, in page order. */
  doneIds(): string[] {
    return this.slots.flatMap((s) => (s.status === 'done' && s.publicId ? [s.publicId] : []));
  }

  /** Stops what is running and starts nothing more (the person left the import). */
  abort(): void {
    this.stopped = true;
    this.queue.length = 0;
    this.controller.abort();
    this.release();
  }

  private settled(): Promise<void> {
    if (this.running === 0 && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idle.push(resolve));
  }

  private release(): void {
    if (this.running === 0 && this.queue.length === 0) {
      const waiting = this.idle;
      this.idle = [];
      for (const resolve of waiting) resolve();
    }
  }

  private pump(): void {
    while (!this.stopped && this.running < this.limit && this.queue.length > 0) {
      const index = this.queue.shift();
      if (index !== undefined) void this.run(index);
    }
  }

  private async run(index: number): Promise<void> {
    this.running += 1;
    try {
      const blob = this.blobs[index];
      if (!blob) throw new Error('no page');
      const { publicId } = await this.upload(blob, (fraction) => !this.stopped && this.patch(index, { progress: fraction }), this.controller.signal);
      if (this.stopped) this.onOrphan?.(publicId);
      else this.patch(index, { status: 'done', progress: 1, publicId });
    } catch (e) {
      if (!this.stopped) this.patch(index, { status: 'failed', progress: 0, error: e instanceof Error ? e.message : 'upload failed' });
    } finally {
      this.running -= 1;
      this.pump();
      this.release();
    }
  }

  private patch(index: number, change: Partial<ScanSlot>): void {
    this.slots = this.slots.map((s) => (s.index === index ? { ...s, ...change } : s));
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * Puts the ids of finished uploads into the recipe form's scan list, each at its page position
 * (a page that finished before an earlier one still ends up after it). Pages already applied are
 * not added again, so a page the person removed stays removed; scans they added by hand keep
 * their place.
 */
export function mergeScanIds(current: readonly string[], slots: readonly ScanSlot[], applied: ReadonlySet<number>): { ids: string[]; applied: Set<number> } {
  const ids = [...current];
  const next = new Set(applied);
  const pageOf = new Map<string, number>();
  for (const s of slots) if (s.publicId) pageOf.set(s.publicId, s.index);
  for (const s of slots) {
    if (s.status !== 'done' || !s.publicId || next.has(s.index)) continue;
    next.add(s.index);
    if (ids.includes(s.publicId)) continue;
    const later = ids.findIndex((id) => (pageOf.get(id) ?? -1) > s.index);
    ids.splice(later < 0 ? ids.length : later, 0, s.publicId);
  }
  return { ids, applied: next };
}
