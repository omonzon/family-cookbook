import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ui-1113 / CI import.spec.ts:153: pages photographed one after another must stay in the order
// they were taken. Each "add" decoded its photo asynchronously and appended when done, so a big
// first photo that took longer landed after a smaller second one ([0.3, 4.8, 4.8] on CI).

const pending = new Map<string, (b: Blob) => void>();
vi.mock('../images/compress', () => ({
  toDecodableBlob: (f: File) => new Promise<Blob>((resolve) => pending.set(f.name, resolve)),
}));
vi.mock('./files', () => ({ checkImageFile: () => 'ok' }));
vi.mock('./CropEditor', () => ({ CropEditor: () => null }));
vi.mock('./crop', () => ({ cropToCorners: vi.fn() }));
const { ScanQueue } = await import('./ScanQueue');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let urlOf: Map<string, string>;
beforeEach(() => {
  pending.clear();
  urlOf = new Map();
  let n = 0;
  URL.createObjectURL = (b: Blob) => {
    const u = `blob:page-${++n}`;
    urlOf.set(u, (b as File).name ?? '');
    return u;
  };
  URL.revokeObjectURL = () => {};
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function add(name: string) {
  const input = host.querySelector<HTMLInputElement>('[data-testid="scan-input"]');
  if (!input) throw new Error('no scan input');
  const file = new File(['x'], name, { type: 'image/jpeg' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const order = () =>
  [...host.querySelectorAll<HTMLImageElement>('[data-testid="scan-page"] img')].map((i) => urlOf.get(i.getAttribute('src') ?? '') ?? '?');

describe('ScanQueue', () => {
  it('keeps pages in the order they were added, however long each photo takes to decode', async () => {
    act(() => root.render(createElement(ScanQueue, { max: 10, disabled: false, onSubmit: () => {} })));
    add('עמוד-1-רחב.jpg');
    add('עמוד-2-גבוה.jpg');
    add('עמוד-3-רחב.jpg');
    // The second and third photos are ready first; the first (a big one) last.
    await act(async () => pending.get('עמוד-2-גבוה.jpg')?.(new File(['2'], 'עמוד-2-גבוה.jpg')));
    await act(async () => pending.get('עמוד-3-רחב.jpg')?.(new File(['3'], 'עמוד-3-רחב.jpg')));
    await act(async () => pending.get('עמוד-1-רחב.jpg')?.(new File(['1'], 'עמוד-1-רחב.jpg')));
    expect(order()).toEqual(['עמוד-1-רחב.jpg', 'עמוד-2-גבוה.jpg', 'עמוד-3-רחב.jpg']);
  });

  it('counts pages still being read against the limit', async () => {
    act(() => root.render(createElement(ScanQueue, { max: 2, disabled: false, onSubmit: () => {} })));
    add('א.jpg');
    add('ב.jpg');
    add('ג.jpg'); // a third while the first two are still decoding: refused
    expect(host.textContent).toContain('אפשר עד 2 עמודים בסריקה אחת.');
    await act(async () => pending.get('א.jpg')?.(new File(['1'], 'א.jpg')));
    await act(async () => pending.get('ב.jpg')?.(new File(['2'], 'ב.jpg')));
    expect(pending.has('ג.jpg')).toBe(false);
    expect(order()).toEqual(['א.jpg', 'ב.jpg']);
  });
});
