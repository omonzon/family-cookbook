import { readFileSync } from 'node:fs';
import { parse } from 'acorn';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The "browser too old" notice (public/browser-check.js). The build needs Safari 16.4 or a browser of that
// age; an iPad Air 1 (iOS 12.5.8, Safari 12) would otherwise show a blank white page. The CSP forbids inline
// scripts, so it is a small classic ES5 file loaded before the module script. These tests run the file
// against fake `window`s: one that has everything, and ones that lack one feature at a time.

const SRC = readFileSync('public/browser-check.js', 'utf8');
const MESSAGE = 'הדפדפן במכשיר הזה ישן מדי כדי להפעיל את ספר המתכונים. נסו לפתוח אותו מטלפון או ממחשב עם דפדפן עדכני.';

type Win = Record<string, unknown> & { listeners: Record<string, ((e: unknown) => void)[]> };
function fakeWindow(over: Record<string, unknown> = {}): Win {
  const listeners: Win['listeners'] = {};
  return {
    Array: { prototype: { at: () => 1 } },
    Object: { hasOwn: () => true },
    structuredClone: () => 1,
    RegExp: function (pattern: string) {
      return new RegExp(pattern); // the real one: lookbehind works in Node
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (type: string, cb: (e: unknown) => void) => {
      (listeners[type] ??= []).push(cb);
    },
    listeners,
    ...over,
  } as Win;
}
const run = (win: Win) => new Function('window', 'document', SRC)(win, document);
const notice = () => document.querySelector('[data-browser-too-old]') as HTMLElement | null;

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => {
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  vi.restoreAllMocks();
});

describe('browser-check.js', () => {
  it('is plain ES5 (the very browsers it is for parse nothing newer) with no eval, no inline style and no HTML strings', () => {
    expect(() => parse(SRC, { ecmaVersion: 5, sourceType: 'script' })).not.toThrow();
    for (const banned of ['eval(', 'new Function', 'innerHTML', 'insertAdjacentHTML', 'setAttribute("style"', "setAttribute('style'", 'cssText']) expect(SRC, banned).not.toContain(banned);
  });

  it("a modern browser: nothing changes, the app's root stays", () => {
    run(fakeWindow());
    expect(notice()).toBeNull();
    expect(document.getElementById('root')).not.toBeNull();
  });

  const missing: [string, Record<string, unknown>][] = [
    ['Array.prototype.at', { Array: { prototype: {} } }],
    ['Object.hasOwn', { Object: {} }],
    ['structuredClone', { structuredClone: undefined }],
    [
      'regular-expression lookbehind (Safari 16.4)',
      {
        RegExp: function () {
          throw new SyntaxError('Invalid regular expression: invalid group specifier name');
        },
      },
    ],
  ];
  for (const [name, over] of missing) {
    it(`${name} missing: the Hebrew notice replaces the page and the root is gone`, () => {
      run(fakeWindow(over));
      const el = notice();
      expect(el).not.toBeNull();
      expect(el?.textContent).toContain(MESSAGE);
      expect(el?.getAttribute('dir')).toBe('rtl');
      expect(el?.getAttribute('lang')).toBe('he');
      expect(document.getElementById('root')).toBeNull();
      expect(document.body.children).toHaveLength(1);
    });
  }

  it('styles only through the CSSOM (element.style): never a style attribute written as text, which the CSP forbids', () => {
    const spy = vi.spyOn(Element.prototype, 'setAttribute');
    run(fakeWindow({ structuredClone: undefined }));
    expect(spy.mock.calls.filter(([name]) => String(name).toLowerCase() === 'style')).toEqual([]);
    const el = notice();
    expect(el?.style.maxWidth).not.toBe('');
    expect((el?.querySelector('p') as HTMLElement | null)?.style.fontSize).not.toBe('');
  });

  it('light and dark: follows the system scheme, with different colours for each', () => {
    run(fakeWindow({ structuredClone: undefined, matchMedia: () => ({ matches: false }) }));
    const light = { bg: document.body.style.backgroundColor, fg: document.body.style.color };
    document.body.innerHTML = '<div id="root"></div>';
    document.body.removeAttribute('style');
    run(fakeWindow({ structuredClone: undefined, matchMedia: (q: string) => ({ matches: /dark/.test(q) }) }));
    const dark = { bg: document.body.style.backgroundColor, fg: document.body.style.color };
    expect(light.bg).not.toBe('');
    expect(dark.bg).not.toBe(light.bg);
    expect(dark.fg).not.toBe(light.fg);
  });

  it('a window without matchMedia, and a page without a body, do not throw', () => {
    expect(() => run(fakeWindow({ structuredClone: undefined, matchMedia: undefined }))).not.toThrow();
    expect(notice()).not.toBeNull();
    const win = fakeWindow({ structuredClone: undefined });
    expect(() => new Function('window', 'document', SRC)(win, { body: null, getElementById: () => null })).not.toThrow();
  });

  describe('the backstop: a syntax error before the app has drawn anything', () => {
    const fire = (win: Win, error: unknown) => {
      for (const cb of win.listeners.error ?? []) cb({ error, message: String(error) });
    };
    it('a SyntaxError while the root is still empty shows the notice (the bundle did not parse)', () => {
      const win = fakeWindow();
      run(win);
      expect(notice()).toBeNull();
      fire(win, new SyntaxError('Unexpected token'));
      expect(notice()?.textContent).toContain(MESSAGE);
    });
    it('not once the app has drawn something, and not for any other error', () => {
      const win = fakeWindow();
      run(win);
      fire(win, new TypeError('x is not a function'));
      expect(notice()).toBeNull();
      (document.getElementById('root') as HTMLElement).innerHTML = '<h1>ספר</h1>';
      fire(win, new SyntaxError('a lazy chunk'));
      expect(notice()).toBeNull();
      expect(document.getElementById('root')).not.toBeNull();
    });
    // Fable fix-release review F3: once the entry module has started, a SyntaxError is a runtime one (JSON.parse, new RegExp
    // on input), possibly after a render error emptied the root: never "the browser is too old".
    it('is disarmed once the app has started (data-app-started on <html>), even with an empty root', () => {
      const win = fakeWindow();
      run(win);
      document.documentElement.setAttribute('data-app-started', '');
      try {
        fire(win, new SyntaxError('Unexpected token < in JSON at position 0'));
        expect(notice()).toBeNull();
        expect(document.getElementById('root')).not.toBeNull();
      } finally {
        document.documentElement.removeAttribute('data-app-started');
      }
    });
    it('a resource error (an image, a script that did not load) has no error object and is ignored', () => {
      const win = fakeWindow();
      run(win);
      fire(win, undefined);
      expect(notice()).toBeNull();
    });
  });
});
