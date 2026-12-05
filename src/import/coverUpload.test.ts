import { describe, expect, it, vi } from 'vitest';
import { CoverUpload, type CoverSnapshot } from './coverUpload';

// IMPORT_PLAN G4/G5, and the final review M3: the one picture an import offers as the recipe's main photo. It is
// loaded (fetched, cropped or taken from a video) and shown as a local preview. Nothing is uploaded until the person
// saves with the box ticked (`uploadNow`, called by the editor's save), so a closed tab leaves nothing at Cloudinary.
// Everything here is injected, so no network, canvas or Cloudinary is involved.

const ID = 'families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_cover_1';
const ID2 = 'families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_cover_2';
const BLOB = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' });

/** A promise you resolve by hand. */
function gate<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function make(over: { load?: (signal: AbortSignal) => Promise<Blob>; upload?: (blob: Blob, onProgress: (f: number) => void, signal: AbortSignal) => Promise<{ publicId: string }>; source?: 'url' | 'crop' | 'frame' } = {}) {
  const destroyed: string[] = [];
  const revoked: string[] = [];
  let n = 0;
  const upload = vi.fn(over.upload ?? (async () => ({ publicId: n++ === 0 ? ID : ID2 })));
  const load = vi.fn(over.load ?? (async () => BLOB));
  const cover = new CoverUpload({
    source: over.source ?? 'url',
    load,
    upload,
    destroy: (id) => destroyed.push(id),
    urls: { create: () => 'blob:preview-1', revoke: (u) => revoked.push(u) },
  });
  const seen: CoverSnapshot[] = [];
  cover.subscribe(() => seen.push(cover.getSnapshot()));
  return { cover, load, upload, destroyed, revoked, seen };
}

/** Loaded and showing its preview (nothing uploaded yet). */
async function loaded(t: ReturnType<typeof make>) {
  t.cover.start();
  await tick();
  await tick();
}

/** What a save with the box ticked does: the picture is up, the id is what the recipe stores. */
async function uploaded(t: ReturnType<typeof make>): Promise<string | null> {
  await loaded(t);
  return t.cover.uploadNow();
}

describe('CoverUpload: the normal run', () => {
  it('idle until started, then loading → ready (a local preview only); the upload happens on save', async () => {
    const t = make();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'idle', previewUrl: null, id: null, source: 'url' });
    t.cover.start();
    expect(t.cover.getSnapshot().status).toBe('loading');
    await tick();
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'ready', id: null, previewUrl: 'blob:preview-1' });
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.cover.isWaiting()).toBe(false);
    expect(t.cover.needsUploadOnSave()).toBe(true);
    expect(await t.cover.uploadNow()).toBe(ID);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'done', id: ID, previewUrl: 'blob:preview-1' });
    expect(t.seen.map((s) => s.status)).toEqual(['loading', 'ready', 'uploading', 'done']);
    expect(t.upload).toHaveBeenCalledTimes(1);
  });
  it('start() twice (strict mode runs effects twice) loads once, and still uploads nothing', async () => {
    const t = make();
    t.cover.start();
    t.cover.start();
    await tick();
    await tick();
    expect(t.load).toHaveBeenCalledTimes(1);
    expect(t.upload).not.toHaveBeenCalled();
  });
  it('progress is reported while uploading', async () => {
    const up = gate<{ publicId: string }>();
    const t = make({
      upload: async (_b, onProgress) => {
        onProgress(0.4);
        return up.promise;
      },
    });
    await loaded(t);
    const saving = t.cover.uploadNow();
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'uploading', progress: 0.4 });
    expect(t.cover.isWaiting()).toBe(true);
    up.resolve({ publicId: ID });
    expect(await saving).toBe(ID);
    expect(t.cover.isWaiting()).toBe(false);
  });
  it('the snapshot is the same object until something changes', async () => {
    const t = make();
    const a = t.cover.getSnapshot();
    expect(t.cover.getSnapshot()).toBe(a);
    t.cover.start();
    expect(t.cover.getSnapshot()).not.toBe(a);
  });
});

describe('CoverUpload: when the picture cannot be had', () => {
  it('a failed load is "unavailable": nothing is uploaded, nothing waits', async () => {
    const t = make({
      load: async () => {
        throw new Error('image_unavailable');
      },
    });
    await loaded(t);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'unavailable', previewUrl: null, id: null });
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.cover.isWaiting()).toBe(false);
    expect(t.cover.needsUploadOnSave()).toBe(false);
  });
  it('a failed upload at save is "failed" (the save stops), keeps the preview, and retry() uploads it again', async () => {
    let calls = 0;
    const t = make({
      upload: async () => {
        if (calls++ === 0) throw new Error('bad_request');
        return { publicId: ID };
      },
    });
    expect(await uploaded(t)).toBeNull();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'failed', previewUrl: 'blob:preview-1', id: null });
    expect(t.cover.isWaiting()).toBe(false);
    expect(t.cover.needsUploadOnSave()).toBe(false);
    t.cover.retry();
    expect(t.cover.getSnapshot().status).toBe('uploading');
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'done', id: ID });
  });
  it('retry() does nothing unless the upload failed', async () => {
    const t = make();
    await loaded(t);
    t.cover.retry();
    expect(t.upload).not.toHaveBeenCalled();
    await t.cover.uploadNow();
    t.cover.retry();
    expect(t.upload).toHaveBeenCalledTimes(1);
  });
  it('uploadNow() twice in a row does not upload twice', async () => {
    const t = make();
    await uploaded(t);
    expect(await t.cover.uploadNow()).toBe(ID);
    expect(t.upload).toHaveBeenCalledTimes(1);
  });
});

describe('CoverUpload: the checkbox and "הסרה"', () => {
  it('unticking while it uploads stops the upload; if it still lands at the server, it is destroyed', async () => {
    const up = gate<{ publicId: string }>();
    let signal!: AbortSignal;
    const t = make({
      upload: async (_b, _p, s) => {
        signal = s;
        return up.promise;
      },
    });
    await loaded(t);
    void t.cover.uploadNow();
    await tick();
    t.cover.setIncluded(false);
    expect(signal.aborted).toBe(true);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'excluded', id: null, previewUrl: 'blob:preview-1' });
    up.resolve({ publicId: ID }); // the request had already left: it lands anyway
    await tick();
    expect(t.destroyed).toEqual([ID]);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'excluded', id: null });
  });
  it('unticking after it is up destroys it; ticking again is "ready" again and uploads on the next save (a new id)', async () => {
    const t = make();
    await uploaded(t);
    t.cover.setIncluded(false);
    expect(t.destroyed).toEqual([ID]);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'excluded', id: null });
    t.cover.setIncluded(true);
    expect(t.cover.getSnapshot().status).toBe('ready');
    expect(t.upload).toHaveBeenCalledTimes(1);
    expect(await t.cover.uploadNow()).toBe(ID2);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'done', id: ID2 });
  });
  it('unticking while it still loads: the preview arrives, nothing uploads', async () => {
    const load = gate<Blob>();
    const t = make({ load: () => load.promise });
    t.cover.start();
    t.cover.setIncluded(false);
    load.resolve(BLOB);
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'excluded', previewUrl: 'blob:preview-1' });
    expect(t.upload).not.toHaveBeenCalled();
  });
  it('a failed upload that is unticked stops being a problem', async () => {
    const t = make({
      upload: async () => {
        throw new Error('bad_request');
      },
    });
    await uploaded(t);
    t.cover.setIncluded(false);
    expect(t.cover.getSnapshot().status).toBe('excluded');
    expect(t.cover.isWaiting()).toBe(false);
  });
  it('"הסרה" removes it for good (destroying what was uploaded) and the box cannot be ticked back', async () => {
    const t = make();
    await uploaded(t);
    t.cover.remove();
    expect(t.destroyed).toEqual([ID]);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'removed', id: null });
    t.cover.setIncluded(true);
    expect(t.cover.getSnapshot().status).toBe('removed');
  });
  it('"הסרה" before any save has nothing to destroy (nothing was uploaded)', async () => {
    const t = make();
    await loaded(t);
    t.cover.remove();
    expect(t.destroyed).toEqual([]);
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.revoked).toEqual(['blob:preview-1']);
  });
  it('the id to save is there only while it is included and up', async () => {
    const t = make();
    await loaded(t);
    expect(t.cover.savedId()).toBeNull(); // not uploaded yet: the save uploads it first
    await t.cover.uploadNow();
    expect(t.cover.savedId()).toBe(ID);
    t.cover.setIncluded(false);
    expect(t.cover.savedId()).toBeNull();
  });
});

describe('CoverUpload: after the save and when the person leaves', () => {
  it('finish() with the id kept: nothing is destroyed, and a later dispose() leaves it alone', async () => {
    const t = make();
    await uploaded(t);
    t.cover.finish([ID, 'families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_scan_9']);
    t.cover.dispose();
    expect(t.destroyed).toEqual([]);
    expect(t.revoked).toEqual(['blob:preview-1']);
  });
  it('finish() without its id (the person chose another photo): it is destroyed', async () => {
    const t = make();
    await uploaded(t);
    t.cover.finish(['families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_cover_mine']);
    expect(t.destroyed).toEqual([ID]);
  });
  it('dispose() of an unsaved import destroys what was uploaded, aborts what runs, and frees the preview', async () => {
    const t = make();
    await uploaded(t); // e.g. a save whose write failed, then the person left
    t.cover.dispose();
    t.cover.dispose(); // twice is the same as once
    expect(t.destroyed).toEqual([ID]);
    expect(t.revoked).toEqual(['blob:preview-1']);
  });
  it('dispose() of an import that was never saved destroys nothing: the preview was local', async () => {
    const t = make();
    await loaded(t);
    t.cover.dispose();
    expect(t.destroyed).toEqual([]);
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.revoked).toEqual(['blob:preview-1']);
  });
  it('dispose() while uploading aborts it; an upload that still lands is destroyed', async () => {
    const up = gate<{ publicId: string }>();
    let signal!: AbortSignal;
    const t = make({
      upload: async (_b, _p, s) => {
        signal = s;
        return up.promise;
      },
    });
    await loaded(t);
    void t.cover.uploadNow();
    await tick();
    t.cover.dispose();
    expect(signal.aborted).toBe(true);
    up.resolve({ publicId: ID });
    await tick();
    expect(t.destroyed).toEqual([ID]);
  });
  it('dispose() while loading: the late picture is dropped, never previewed or uploaded', async () => {
    const load = gate<Blob>();
    const t = make({ load: () => load.promise });
    t.cover.start();
    t.cover.dispose();
    load.resolve(BLOB);
    await tick();
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.cover.getSnapshot().previewUrl).toBeNull();
  });
  it('a started cover aborts the load\'s own signal on dispose', async () => {
    let signal!: AbortSignal;
    const t = make({
      load: (s) => {
        signal = s;
        return new Promise<Blob>(() => {});
      },
    });
    t.cover.start();
    t.cover.dispose();
    expect(signal.aborted).toBe(true);
  });
});

// Fable review L2: the box can be unticked while the picture is still loading, and the card must show it.
describe('CoverUpload: unticking while the picture loads (L2)', () => {
  it('the snapshot says whether the box is ticked, at once, in every state', async () => {
    const load = gate<Blob>();
    const t = make({ load: () => load.promise });
    expect(t.cover.getSnapshot().included).toBe(true);
    t.cover.start();
    t.cover.setIncluded(false);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'loading', included: false });
    expect(t.seen.at(-1)?.included).toBe(false); // subscribers were told
    t.cover.setIncluded(true);
    expect(t.cover.getSnapshot().included).toBe(true);
    t.cover.setIncluded(false);
    load.resolve(BLOB);
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'excluded', included: false });
  });
  it('unticked, "שמירה" no longer waits for the load; ticked again, it does', () => {
    const t = make({ load: () => new Promise<Blob>(() => {}) });
    t.cover.start();
    expect(t.cover.isWaiting()).toBe(true);
    t.cover.setIncluded(false);
    expect(t.cover.isWaiting()).toBe(false);
    t.cover.setIncluded(true);
    expect(t.cover.isWaiting()).toBe(true);
  });
  it('ticking back before the load ends leaves it ready for the save; "הסרה" and unticking after the upload also leave included false', async () => {
    const t = make();
    t.cover.start();
    t.cover.setIncluded(false);
    t.cover.setIncluded(true);
    await tick();
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'ready', included: true, id: null });
    expect(await t.cover.uploadNow()).toBe(ID);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'done', included: true, id: ID });
    t.cover.setIncluded(false);
    expect(t.cover.getSnapshot().included).toBe(false);
    t.cover.setIncluded(true);
    t.cover.remove();
    expect(t.cover.getSnapshot().included).toBe(false);
  });
});

// Fable review M1 (decided) and the final review M3: every kind of cover is a local preview that goes to Cloudinary only
// when the person saves with the box ticked: a frame of their own video (private), and also a link's photo (the Worker's
// fetch is not a person's tap, and a Ctrl+V or `?shared_url=` starts the import with none) and a crop of a scan.
describe.each(['url', 'crop', 'frame'] as const)('CoverUpload: a %s cover uploads only on save (M3)', (source) => {
  it('loads and shows a preview, but nothing is uploaded and nothing waits', async () => {
    const t = make({ source });
    await loaded(t);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'ready', previewUrl: 'blob:preview-1', id: null, included: true, source });
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.cover.isWaiting()).toBe(false);
    expect(t.cover.savedId()).toBeNull();
    expect(t.cover.needsUploadOnSave()).toBe(true);
  });
  it('uploadNow() uploads it and gives the id; the failure is "failed" and gives null; retry() works as before', async () => {
    let calls = 0;
    const t = make({
      source,
      upload: async () => {
        if (calls++ === 0) throw new Error('bad_request');
        return { publicId: ID };
      },
    });
    await loaded(t);
    expect(await t.cover.uploadNow()).toBeNull();
    expect(t.cover.getSnapshot().status).toBe('failed');
    expect(t.cover.needsUploadOnSave()).toBe(false);
    t.cover.retry();
    await tick();
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'done', id: ID });
    expect(t.cover.needsUploadOnSave()).toBe(false);
  });
  it('unticked, it is never uploaded at all; ticked again it is "ready" again, not uploading', async () => {
    const t = make({ source });
    await loaded(t);
    t.cover.setIncluded(false);
    expect(t.cover.getSnapshot()).toMatchObject({ status: 'excluded', included: false });
    expect(t.cover.needsUploadOnSave()).toBe(false);
    expect(await t.cover.uploadNow()).toBeNull();
    t.cover.setIncluded(true);
    expect(t.cover.getSnapshot().status).toBe('ready');
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.destroyed).toEqual([]);
  });
  it('leaving unsaved destroys nothing (there is nothing at Cloudinary) and frees the preview', async () => {
    const t = make({ source });
    await loaded(t);
    t.cover.dispose();
    expect(t.destroyed).toEqual([]);
    expect(t.upload).not.toHaveBeenCalled();
    expect(t.revoked).toEqual(['blob:preview-1']);
  });
});

// Fable review L3: leaving while the save is on its way must not destroy a cover the recipe may hold.
describe('CoverUpload: keeping the cover while the save is pending (L3)', () => {
  it('keep() before the write: leaving (dispose) while it is pending destroys nothing', async () => {
    const t = make();
    await uploaded(t);
    t.cover.keep([ID, 'families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_scan_1']);
    t.cover.dispose();
    expect(t.destroyed).toEqual([]);
  });
  it('a definite refusal un-keeps it: leaving afterwards destroys the upload', async () => {
    const t = make();
    await uploaded(t);
    t.cover.keep([ID]);
    t.cover.unkeep();
    t.cover.dispose();
    expect(t.destroyed).toEqual([ID]);
  });
  it('keep() without our id among the saved ids keeps nothing', async () => {
    const t = make();
    await uploaded(t);
    t.cover.keep(['families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_cover_mine']);
    t.cover.dispose();
    expect(t.destroyed).toEqual([ID]);
  });
});
