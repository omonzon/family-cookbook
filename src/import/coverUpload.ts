import type { UploadFn } from './scanUploads';

// IMPORT_PLAN G4/G5: the one picture an import offers as the recipe's main photo. The picture is loaded
// (fetched through the Worker, cropped out of a scan, or taken from the person's own video) and shown as a
// preview card, on the device only. It is uploaded to Cloudinary when the person saves with the box ticked
// (final review M3: `needsUploadOnSave` / `uploadNow`, called by the editor's save; a failed upload stops the
// save and the card offers "ניסיון חוזר" and "שמירה בלי תמונה"). The review screen reads this store
// (useSyncExternalStore); the editor puts the id `uploadNow` gives into `coverImageId`.
//
// Every upload this makes is either kept (the recipe uses it), or destroyed (unticked, removed, a
// different photo chosen, or the import left after the upload but before a save): none is left behind in the family's folder.

export type CoverStatus =
  /** Not started. */
  | 'idle'
  /** Getting the picture (the Worker fetch, the crop, the video frame). */
  | 'loading'
  /** Loaded: a local preview only; it is uploaded when they save with the box ticked (Fable review M1 for a video frame, final review M3 for every cover). */
  | 'ready'
  | 'uploading'
  | 'done'
  /** The upload failed; the preview is still there. "ניסיון חוזר" or "שמירה בלי תמונה". */
  | 'failed'
  /** The picture could not be had at all. The review shows one muted line and goes on without it. */
  | 'unavailable'
  /** The box was unticked: the preview stays, nothing is uploaded. */
  | 'excluded'
  /** "הסרה": the card is gone for this import. */
  | 'removed';

export type CoverSource = 'url' | 'crop' | 'frame';

export interface CoverSnapshot {
  status: CoverStatus;
  source: CoverSource;
  /** A blob: URL of what will be uploaded (revoked on dispose). */
  previewUrl: string | null;
  /** 0..1 while uploading. */
  progress: number;
  /** The Cloudinary public id while the upload is up (and wanted). */
  id: string | null;
  /** The box "להוסיף כתמונה ראשית": ticked by default, and set at once whatever the state. */
  included: boolean;
}

export interface CoverUploadOptions {
  source: CoverSource;
  /** Produces the picture to upload (already re-encoded: EXIF-free, at most 1600 px). Throws when it can't. */
  load: (signal: AbortSignal) => Promise<Blob>;
  upload: UploadFn;
  /** Removes an upload from the family's folder (best effort; the caller swallows errors). */
  destroy: (publicId: string) => void;
  urls?: { create: (blob: Blob) => string; revoke: (url: string) => void };
}

export class CoverUpload {
  private snap: CoverSnapshot;
  private blob: Blob | null = null;
  /** The checkbox. On by default. */
  private included = true;
  private disposed = false;
  /** The recipe was saved with this upload: it must survive `dispose()`. */
  private kept = false;
  /** Numbers the uploads, so the answer of an abandoned one is recognised when it lands. */
  private attempt = 0;
  private uploadController: AbortController | null = null;
  private readonly loadController = new AbortController();
  private readonly listeners = new Set<() => void>();
  private readonly opts: CoverUploadOptions;
  private readonly urls: NonNullable<CoverUploadOptions['urls']>;

  constructor(opts: CoverUploadOptions) {
    this.opts = opts;
    this.urls = opts.urls ?? { create: (b) => URL.createObjectURL(b), revoke: (u) => URL.revokeObjectURL(u) };
    this.snap = { status: 'idle', source: opts.source, previewUrl: null, progress: 0, id: null, included: true };
  }

  /** The same object until something changes. */
  getSnapshot = (): CoverSnapshot => this.snap;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<CoverSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of [...this.listeners]) l();
  }

  /** Starts loading (once: a second call, or strict mode's second effect run, does nothing). */
  start(): void {
    if (this.snap.status !== 'idle' || this.disposed) return;
    this.set({ status: 'loading' });
    void this.run();
  }

  private async run(): Promise<void> {
    let blob: Blob;
    try {
      blob = await this.opts.load(this.loadController.signal);
    } catch {
      if (!this.disposed && this.snap.status === 'loading') this.set({ status: 'unavailable' });
      return;
    }
    // Gone while it loaded (left, or "הסרה"): the late picture is dropped, never shown or uploaded.
    if (this.disposed || this.snap.status !== 'loading') return;
    this.blob = blob;
    const previewUrl = this.urls.create(blob);
    // Every kind of cover stays a local preview until the person saves (`uploadNow`): a frame of their own video (Fable review
    // M1), and, since the final review M3, a link's photo and a crop too. Nothing is at Cloudinary while the review is only
    // open, so a closed tab, a `?shared_url=` autostart or a Ctrl+V of a link can leave no orphan upload behind.
    this.set({ status: this.included ? 'ready' : 'excluded', previewUrl });
  }

  /** Starts the upload. Resolves with the id when it is up and wanted, null when it failed or was abandoned. */
  private beginUpload(extra: Partial<CoverSnapshot> = {}): Promise<string | null> {
    const blob = this.blob;
    if (!blob) return Promise.resolve(null);
    const mine = ++this.attempt;
    const ctl = new AbortController();
    this.uploadController = ctl;
    this.set({ status: 'uploading', progress: 0, id: null, ...extra });
    return this.opts
      .upload(
        blob,
        (f) => {
          if (mine === this.attempt && !this.disposed) this.set({ progress: f });
        },
        ctl.signal,
      )
      .then(
        ({ publicId }) => {
          // It landed after it stopped being wanted (unticked, removed, the import left): destroy it, nobody will use it.
          if (mine !== this.attempt || this.disposed || !this.included) {
            this.opts.destroy(publicId);
            return null;
          }
          this.set({ status: 'done', id: publicId, progress: 1 });
          return publicId;
        },
        () => {
          if (mine !== this.attempt || this.disposed || ctl.signal.aborted) return null;
          this.set({ status: 'failed' });
          return null;
        },
      );
  }

  /** The cover is only uploaded when the person saves with the box ticked (a local preview until then). */
  needsUploadOnSave(): boolean {
    return this.snap.status === 'ready' && this.included;
  }

  /** The save of a ready cover: uploads it now. Resolves with the id, or null if it failed (the card then offers a retry). */
  uploadNow(): Promise<string | null> {
    if (this.snap.status === 'done') return Promise.resolve(this.included ? this.snap.id : null);
    if (!this.needsUploadOnSave()) return Promise.resolve(null);
    return this.beginUpload();
  }

  /**
   * The save is on its way (before the write): if the recipe holds our upload, leaving the page meanwhile must not
   * destroy it. `unkeep()` undoes this when the server definitely refuses the write (Fable review L3).
   */
  keep(usedIds: readonly string[]): void {
    this.kept = this.snap.id !== null && usedIds.includes(this.snap.id);
  }

  unkeep(): void {
    this.kept = false;
  }

  /** The checkbox "להוסיף כתמונה ראשית". Unticking stops or destroys the upload; ticking again uploads it again. */
  setIncluded(on: boolean): void {
    if (this.disposed || this.snap.status === 'removed') return;
    if (this.included === on) return;
    this.included = on;
    const s = this.snap.status;
    // The flag is in the snapshot at once, in every state (Fable review L2): the card shows the box as the person set it
    // even while the picture is still loading.
    if (!on) {
      if (s === 'uploading') {
        this.attempt++;
        this.uploadController?.abort();
        this.set({ included: false, status: 'excluded', progress: 0 });
      } else if (s === 'done') {
        if (this.snap.id) this.opts.destroy(this.snap.id);
        this.set({ included: false, status: 'excluded', id: null, progress: 0 });
      } else if (s === 'failed' || s === 'ready') {
        this.set({ included: false, status: 'excluded', progress: 0 });
      } else {
        // 'loading': the picture will arrive as a preview only.
        this.set({ included: false });
      }
    } else if (s === 'excluded' && this.blob) {
      this.set({ included: true, status: 'ready' });
    } else {
      this.set({ included: true });
    }
  }

  /** "הסרה": the card goes away for this import. What was uploaded is destroyed. */
  remove(): void {
    if (this.disposed || this.snap.status === 'removed') return;
    this.included = false;
    this.attempt++;
    this.uploadController?.abort();
    this.loadController.abort();
    if (this.snap.id) this.opts.destroy(this.snap.id);
    if (this.snap.previewUrl) this.urls.revoke(this.snap.previewUrl);
    this.blob = null;
    this.set({ status: 'removed', id: null, previewUrl: null, progress: 0, included: false });
  }

  /** "ניסיון חוזר" after a failed upload. */
  retry(): void {
    if (this.disposed || this.snap.status !== 'failed') return;
    this.beginUpload();
  }

  /** The save has to wait: the picture is still being got or sent (and the person still wants it). */
  isWaiting(): boolean {
    const s = this.snap.status;
    return s === 'uploading' || (s === 'loading' && this.included);
  }

  /** The id that goes into `coverImageId`: only while it is up and wanted. */
  savedId(): string | null {
    return this.snap.status === 'done' && this.included ? this.snap.id : null;
  }

  /**
   * The recipe was saved. `usedIds` are all the photo ids it now holds: if ours isn't among them (the
   * person chose another cover), ours is destroyed; if it is, `dispose()` leaves it alone from now on.
   */
  finish(usedIds: readonly string[]): void {
    const id = this.snap.id;
    this.kept = id !== null && usedIds.includes(id);
    if (id && !this.kept) {
      this.opts.destroy(id);
      this.set({ id: null });
    }
  }

  /** The import is over (left, or this recipe skipped). Stops everything; destroys an upload nobody saved. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.attempt++;
    this.uploadController?.abort();
    this.loadController.abort();
    if (this.snap.id && !this.kept) this.opts.destroy(this.snap.id);
    if (this.snap.previewUrl) this.urls.revoke(this.snap.previewUrl);
    this.blob = null;
  }
}
