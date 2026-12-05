import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoverCard } from './CoverCard';
import { CoverUpload } from './coverUpload';

// IMPORT_PLAN G4/G5: the "תמונה ראשית" card of the import review, with a CoverUpload that has its loading
// and uploading injected.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BLOB = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' });
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

function make(over: { upload?: ConstructorParameters<typeof CoverUpload>[0]['upload']; load?: ConstructorParameters<typeof CoverUpload>[0]['load']; source?: 'url' | 'frame' } = {}) {
  const destroyed: string[] = [];
  const cover = new CoverUpload({
    source: over.source ?? 'url',
    load: over.load ?? (async () => BLOB),
    upload: over.upload ?? (async () => ({ publicId: 'families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_cover_1' })),
    destroy: (id) => destroyed.push(id),
    urls: { create: () => 'blob:preview-1', revoke: () => {} },
  });
  return { cover, destroyed };
}
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const render = (cover: CoverUpload, ownPhoto = false, onSaveWithoutPhoto = vi.fn()) => act(() => root.render(createElement(CoverCard, { cover, ownPhoto, onSaveWithoutPhoto })));

describe('CoverCard', () => {
  it('shows nothing before it starts', () => {
    render(make().cover);
    expect(host.innerHTML).toBe('');
  });

  it('a ready picture: the preview, the checkbox ticked, "הסרה", and the words say it will be the main photo', async () => {
    const { cover } = make();
    cover.start();
    render(cover);
    await settle();
    // Final review M3: a link's photo is a local preview until the save, like a video frame.
    expect(q('import-cover')?.getAttribute('data-status')).toBe('ready');
    expect(host.querySelector('h3')?.textContent).toBe('תמונה ראשית');
    const img = q('import-cover-preview') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:preview-1');
    expect(img.getAttribute('data-aspect')).toBe('3:2');
    expect(img.className).toContain('aspect-[3/2]');
    expect((q('import-cover-include') as HTMLInputElement).checked).toBe(true);
    expect(host.textContent).toContain('להוסיף כתמונה ראשית');
    expect(q('import-cover-remove')?.textContent).toBe('הסרה');
    expect(q('import-cover-state')?.textContent).toBe('התמונה מוכנה, והיא תועלה ותישמר כתמונה הראשית כשתשמרו את המתכון.');
    expect(host.querySelector('progress')).toBeNull();
    expect(q('import-cover-retry')).toBeNull();
  });

  it('once uploaded (by the save) the words say it will be the main photo', async () => {
    const { cover } = make();
    cover.start();
    render(cover);
    await settle();
    await act(async () => void (await cover.uploadNow()));
    expect(q('import-cover')?.getAttribute('data-status')).toBe('done');
    expect(q('import-cover-state')?.textContent).toBe('התמונה מוכנה ותישמר כתמונה הראשית.');
  });

  it('unticking the box keeps the preview but says there will be no main photo; ticking it again brings it back (nothing was uploaded, so nothing is destroyed)', async () => {
    const { cover, destroyed } = make();
    cover.start();
    render(cover);
    await settle();
    act(() => (q('import-cover-include') as HTMLInputElement).click());
    expect(destroyed).toEqual([]);
    expect((q('import-cover-include') as HTMLInputElement).checked).toBe(false);
    expect(q('import-cover-state')?.textContent).toBe('בלי תמונה ראשית מהייבוא.');
    expect(q('import-cover-preview')).not.toBeNull();
    act(() => (q('import-cover-include') as HTMLInputElement).click());
    await settle();
    expect(q('import-cover')?.getAttribute('data-status')).toBe('ready');
  });

  it('with a photo of their own chosen, the box can\'t be ticked back and says why', async () => {
    const { cover } = make();
    cover.start();
    await settle();
    cover.setIncluded(false);
    render(cover, true);
    expect((q('import-cover-include') as HTMLInputElement).disabled).toBe(true);
    expect(q('import-cover-state')?.textContent).toBe('בחרתם תמונה משלכם, אז התמונה הזו לא תתווסף.');
  });

  it('"הסרה" replaces the card with one short line and moves the focus to it', async () => {
    const { cover } = make();
    cover.start();
    render(cover);
    await settle();
    act(() => (q('import-cover-remove') as HTMLButtonElement).click());
    expect(q('import-cover')).toBeNull();
    const note = q('import-cover-note') as HTMLElement;
    expect(note.textContent).toContain('הוסרה');
    expect(document.activeElement).toBe(note);
  });

  it('a picture that could not be had is one muted line, nothing else', async () => {
    const { cover } = make({
      load: async () => {
        throw new Error('image_unavailable');
      },
    });
    cover.start();
    render(cover);
    await settle();
    expect(q('import-cover')).toBeNull();
    expect(host.textContent).toBe('לא הצלחנו להביא את התמונה');
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('a failed upload offers "ניסיון חוזר" and "שמירה בלי תמונה"; the second hands the form to the editor', async () => {
    let n = 0;
    const { cover } = make({
      upload: async () => {
        if (n++ === 0) throw new Error('bad_request');
        return { publicId: 'families/fA7kQ2mZ9xLp3Rt8Wv1N/e2e_cover_2' };
      },
    });
    const onSaveWithoutPhoto = vi.fn();
    cover.start();
    render(cover, false, onSaveWithoutPhoto);
    await settle();
    // The save is what uploads it (and stops when the upload fails).
    await act(async () => void (await cover.uploadNow()));
    expect(q('import-cover')?.getAttribute('data-status')).toBe('failed');
    expect(q('import-cover-state')?.textContent).toBe('העלאת התמונה נכשלה.');
    expect(q('import-cover-preview')).not.toBeNull();
    act(() => (q('import-cover-save-without') as HTMLButtonElement).click());
    expect(onSaveWithoutPhoto).toHaveBeenCalledTimes(1);
    // "ניסיון חוזר" uploads it again (a fresh card: the editor's click above only called the handler).
    act(() => (q('import-cover-retry') as HTMLButtonElement).click());
    await settle();
    expect(q('import-cover')?.getAttribute('data-status')).toBe('done');
  });

  it('Fable review L2: unticking the box while the picture still loads shows it unticked, with the words for "no cover"', async () => {
    const { cover } = make({ load: () => new Promise<Blob>(() => {}) });
    cover.start();
    render(cover);
    expect(q('import-cover')?.getAttribute('data-status')).toBe('loading');
    expect((q('import-cover-include') as HTMLInputElement).checked).toBe(true);
    act(() => (q('import-cover-include') as HTMLInputElement).click());
    expect((q('import-cover-include') as HTMLInputElement).checked).toBe(false);
    expect(q('import-cover-state')?.textContent).toBe('בלי תמונה ראשית מהייבוא.');
    act(() => (q('import-cover-include') as HTMLInputElement).click());
    expect((q('import-cover-include') as HTMLInputElement).checked).toBe(true);
    expect(q('import-cover-state')?.textContent).toBe('מכינים את התמונה…');
  });

  it('Fable review M1: a video frame shows its preview and says it is uploaded only when they save', async () => {
    const { cover, destroyed } = make({ source: 'frame' });
    cover.start();
    render(cover);
    await settle();
    expect(q('import-cover')?.getAttribute('data-status')).toBe('ready');
    expect(q('import-cover-preview')).not.toBeNull();
    expect((q('import-cover-include') as HTMLInputElement).checked).toBe(true);
    expect(q('import-cover-state')?.textContent).toBe('התמונה היא תמונת מסך מהסרטון שלכם, והיא נשארת במכשיר עד שתשמרו את המתכון.');
    expect(host.querySelector('progress')).toBeNull();
    act(() => (q('import-cover-include') as HTMLInputElement).click());
    expect(q('import-cover-state')?.textContent).toBe('בלי תמונה ראשית מהייבוא.');
    expect(destroyed).toEqual([]);
  });

  it('while it uploads: a progress bar, no count in the words', async () => {
    let finish!: (v: { publicId: string }) => void;
    const { cover } = make({
      upload: (_b, onProgress) => {
        onProgress(0.42);
        return new Promise((res) => (finish = res));
      },
    });
    cover.start();
    render(cover);
    await settle();
    void cover.uploadNow();
    await settle();
    expect(q('import-cover-state')?.textContent).toBe('מעלים את התמונה…');
    expect((host.querySelector('progress') as HTMLProgressElement).value).toBeCloseTo(0.42);
    expect(host.textContent).not.toMatch(/\d+%/);
    finish({ publicId: 'x' });
    await settle();
  });
});
