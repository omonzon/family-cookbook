import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAiKeyConfig, saveAiKeyConfig } from '../ai/keyStore';
import type { PreparedImage } from '../import/files';
import { DEFAULT_PHOTO_INSTRUCTION, type AdaptRecipe } from '../model/adviseSchema';
import { advise } from './api';
import { AssistantPhotos } from './AssistantPhotos';
import { PHOTO_MESSAGES, assistantRequestFields, onAssistantPaste, useAssistantPhotos, type AssistantPhoto } from './photoAttachments';

// Batch 2 item 2: photos in the recipe editor's AI assistant. A pasted screenshot becomes a
// thumbnail, the remove button takes it away, at most three, and the photos are what is sent.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAM = 'fM3nQ8zLp2Rt7Wv1Xk4J';
const WEBP = 'UklGRlYAAABXRUJQVlA4IEoAAADQAQCdASoBAAEAAkA4JaQAA3AA/vuUAAA=';
const RECIPE: AdaptRecipe = {
  id: 'rBabka7Kq2LmZ0aTq9Xc',
  title: 'בבקה שוקולד של סבתא רחל',
  servings: 10,
  kashrut: 'dairy',
  groups: [{ title: 'בצק', items: [{ qty: 500, unitId: null, unit: 'גרם', name: 'קמח', note: '' }] }],
  steps: [],
  tags: [],
};

/** A fake shrink: each file becomes a different tiny WebP, so the order of the photos is checkable. */
const prepare = vi.fn(async (file: Blob): Promise<PreparedImage> => {
  const name = (file as File).name;
  return { blob: new Blob(['x'], { type: 'image/webp' }), mimeType: 'image/webp', data: `${WEBP.slice(0, 20)}${btoa(encodeURIComponent(name)).replace(/=/g, '')}` };
});
const png = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });

let root: Root | null = null;
let host: HTMLElement | null = null;
let sent: { question: string; images?: unknown[] } | null = null;
let online = true;

function Harness() {
  const state = useAssistantPhotos(prepare);
  return (
    <div>
      <textarea aria-label="מה תרצו שהעוזר יעשה במתכון?" defaultValue="" onPaste={(e) => onAssistantPaste(e, state, online)} />
      <AssistantPhotos state={state} online={online} />
      <button type="button" onClick={() => (sent = assistantRequestFields('', state.photos))}>
        שליחה
      </button>
    </div>
  );
}

async function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Harness />));
}

async function paste(target: Element, files: File[], text = '') {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: { files, getData: (t: string) => (t === 'text/plain' ? text : '') } });
  await act(async () => {
    target.dispatchEvent(ev);
    await Promise.resolve();
  });
  return ev;
}

const $ = (sel: string) => host?.querySelectorAll(sel) ?? [];
const box = () => host?.querySelector('textarea') as HTMLTextAreaElement;
const click = async (el: Element | undefined | null) => act(async () => (el as HTMLElement).click());

beforeEach(() => {
  sent = null;
  online = true;
  prepare.mockClear();
  let n = 0;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:http://localhost/thumb-${(n += 1)}`), revokeObjectURL: vi.fn() }));
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  clearAiKeyConfig();
  vi.unstubAllGlobals();
});

describe('photos in the editor assistant', () => {
  it('Ctrl+V of a screenshot in the box adds a thumbnail, and the photo is what is sent', async () => {
    await render();
    const ev = await paste(box(), [png('צילום-מסך-בבקה.png')]);
    expect(ev.defaultPrevented).toBe(true);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(1);
    expect(host?.querySelector('img')?.getAttribute('alt')).toBe('תמונה 1 שצירפתם');
    expect(host?.querySelector('[data-testid="ai-photo-count"]')?.textContent).toBe('1/3 תמונות');
    await click([...$('button')].find((b) => b.textContent === 'שליחה'));
    expect(sent).toEqual({ question: DEFAULT_PHOTO_INSTRUCTION, images: [{ mimeType: 'image/webp', data: expect.stringMatching(/^UklGRl/) as unknown }] });
  });

  it('pasted text stays the browser paste (no photo, not prevented)', async () => {
    await render();
    const ev = await paste(box(), [], 'Preheat the oven to 180°C and bake for 35 minutes');
    expect(ev.defaultPrevented).toBe(false);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(0);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('the remove button takes that photo away and keeps the others in order', async () => {
    await render();
    await paste(box(), [png('דף-1.png'), png('דף-2.png')]);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(2);
    await click($('[data-testid="ai-photo-remove"]')[0]);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(1);
    expect(host?.querySelector('[data-testid="ai-photo-remove"]')?.getAttribute('aria-label')).toBe('הסרת תמונה 1');
    await click([...$('button')].find((b) => b.textContent === 'שליחה'));
    expect(sent?.images).toHaveLength(1);
    expect((sent?.images?.[0] as { data: string }).data).toContain(btoa(encodeURIComponent('דף-2.png')).replace(/=/g, ''));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/thumb-1');
  });

  it('takes at most three: a fourth is refused with a Hebrew message and the buttons turn off', async () => {
    await render();
    await paste(box(), [png('1.png'), png('2.png'), png('3.png'), png('4.png')]);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(3);
    expect(host?.querySelector('[data-testid="ai-photo-error"]')?.textContent).toBe(PHOTO_MESSAGES.someLeftOut(3));
    expect((host?.querySelector('[data-testid="ai-photo-attach"]') as HTMLButtonElement).disabled).toBe(true);
    await paste(box(), [png('5.png')]);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(3);
    expect(host?.querySelector('[data-testid="ai-photo-error"]')?.textContent).toBe(PHOTO_MESSAGES.full);
    expect(prepare).toHaveBeenCalledTimes(3);
  });

  it('offline: the attach button is off, and a paste explains why instead of adding', async () => {
    online = false;
    await render();
    expect((host?.querySelector('[data-testid="ai-photo-attach"]') as HTMLButtonElement).disabled).toBe(true);
    await paste(box(), [png('offline.png')]);
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(0);
    expect(host?.textContent).toContain(PHOTO_MESSAGES.offline);
  });

  it('a file that is not a picture is refused without trying to read it', async () => {
    await render();
    const input = host?.querySelector('[data-testid="ai-photo-input"]') as HTMLInputElement;
    expect(input.accept).toBe('image/*');
    Object.defineProperty(input, 'files', { value: [new File(['%PDF'], 'מתכון.txt', { type: 'text/plain' })], configurable: true });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(prepare).not.toHaveBeenCalled();
    expect(host?.querySelector('[data-testid="ai-photo-error"]')?.textContent).toBe(PHOTO_MESSAGES.badFile);
  });

  it('the paste button shows only where the browser can read pictures, and adds the clipboard image', async () => {
    await render();
    expect(host?.querySelector('[data-testid="ai-photo-paste"]')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    vi.stubGlobal('navigator', { ...navigator, onLine: true, clipboard: { read: async () => [{ types: ['image/png'], getType: async () => blob }], readText: async () => '' } });
    await render();
    await click(host?.querySelector('[data-testid="ai-photo-paste"]'));
    await act(async () => Promise.resolve());
    expect($('[data-testid="ai-photo-thumb"]')).toHaveLength(1);
  });
});

describe('assistantRequestFields', () => {
  const photo = (data: string): AssistantPhoto => ({ key: data, url: 'blob:x', part: { mimeType: 'image/webp', data } });
  it('words only, words and photos, photos only, nothing', () => {
    expect(assistantRequestFields('  חלק את הרכיבים לבצק ומילוי ', [])).toEqual({ question: 'חלק את הרכיבים לבצק ומילוי' });
    expect(assistantRequestFields('הוסף רק את שלבי ההכנה', [photo(WEBP)])).toEqual({ question: 'הוסף רק את שלבי ההכנה', images: [{ mimeType: 'image/webp', data: WEBP }] });
    expect(assistantRequestFields('   ', [photo(WEBP)])?.question).toBe('השלם מה שחסר מהצילום');
    expect(assistantRequestFields('', [])).toBeNull();
  });
});

describe('the personal-key path sends the photos to Gemini too', () => {
  it('inline data inside the data markers, never through the Worker', async () => {
    saveAiKeyConfig({ geminiKey: 'AIzaSyD3m0-FakeKeyForTests_x9Lq2Rt8Wv1N', keyTier: 'paid' });
    const bodies: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      bodies.push(`${url} ${String(init?.body ?? '')}`);
      const draft = { title: RECIPE.title, titleOriginal: '', story: '', servings: 10, prepMin: null, cookMin: null, kashrut: 'dairy', groups: [{ title: 'בצק', items: [{ qty: 500, unitId: null, unitText: 'גרם', name: 'קמח', note: '', optional: false, original: '' }] }], steps: [{ text: 'מגלגלים את הבצק וממלאים בשוקולד.', original: '' }], courseIds: [], mainIngredientIds: [], cuisineIds: [], dietIds: [], occasionIds: [], hashtags: [], uncertain: [], sourceLanguage: 'he' };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'ok', answer: 'הוספתי את שלבי ההכנה מהצילום.', matches: [], ideas: [], changes: [], recipe: draft }) }] } }] });
    }) as unknown as typeof fetch;
    const res = await advise(
      { workerUrl: 'http://127.0.0.1:8797', getToken: async () => 'tok-abc-1234567890', fetch: f },
      { familyId: FAM, mode: 'adapt', adaptation: 'custom', missing: '', question: '', recipe: RECIPE, options: { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [] }, images: [{ mimeType: 'image/webp', data: WEBP }] },
    );
    expect(res.recipe?.steps[0]?.text).toBe('מגלגלים את הבצק וממלאים בשוקולד.');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('generativelanguage');
    expect(bodies[0]).toContain(`"inline_data":{"mime_type":"image/webp","data":"${WEBP}"}`);
    expect(bodies[0]).toContain('a photo of the recipe follows');
  });
});
