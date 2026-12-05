import { afterEach, describe, expect, it } from 'vitest';
import { isTextEntry } from './textEntry';

// UX B1: the bottom bar hides while something that opens the on-screen keyboard has focus.
afterEach(() => {
  document.body.innerHTML = '';
});

function make(html: string): Element {
  document.body.innerHTML = html;
  const el = document.body.firstElementChild;
  if (!el) throw new Error('no element');
  return el;
}

describe('isTextEntry', () => {
  it('is true for text fields of every keyboard-raising type', () => {
    for (const type of ['text', 'search', 'email', 'url', 'tel', 'number', 'password']) {
      expect(isTextEntry(make(`<input type="${type}" />`)), type).toBe(true);
    }
    expect(isTextEntry(make('<input />'))).toBe(true); // no type = text
  });

  it('is true for a textarea and for editable content', () => {
    expect(isTextEntry(make('<textarea></textarea>'))).toBe(true);
    expect(isTextEntry(make('<div contenteditable="true"></div>'))).toBe(true);
    expect(isTextEntry(make('<div contenteditable=""></div>'))).toBe(true);
  });

  it('is false for controls that open no keyboard', () => {
    for (const type of ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'image', 'hidden']) {
      expect(isTextEntry(make(`<input type="${type}" />`)), type).toBe(false);
    }
    expect(isTextEntry(make('<select><option>א</option></select>'))).toBe(false);
    expect(isTextEntry(make('<button>שמירה</button>'))).toBe(false);
    expect(isTextEntry(make('<a href="#/">ספר</a>'))).toBe(false);
    expect(isTextEntry(make('<div contenteditable="false"></div>'))).toBe(false);
  });

  it('is false for nothing at all (a focus that left the page) and for non-elements', () => {
    expect(isTextEntry(null)).toBe(false);
    expect(isTextEntry(window)).toBe(false);
  });

  it('is false for a disabled or read-only field (it never raises the keyboard)', () => {
    expect(isTextEntry(make('<input disabled />'))).toBe(false);
    expect(isTextEntry(make('<input readonly />'))).toBe(false);
  });
});
