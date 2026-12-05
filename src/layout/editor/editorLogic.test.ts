import { describe, expect, it } from 'vitest';
import { defaultLayout } from '../../model/layout';
import { historyReducer, initHistory } from './history';
import { warningText, type PreviewSize } from './warnings';

describe('undo / redo', () => {
  const a = defaultLayout('classic');
  const b = { ...a, templateId: 'magazine' as const };
  const c = { ...a, templateId: 'festive' as const };
  it('set pushes, undo and redo walk the history, a new set drops the redo branch', () => {
    let h = initHistory(a);
    h = historyReducer(h, { type: 'set', layout: b });
    h = historyReducer(h, { type: 'set', layout: c });
    expect(h.present.templateId).toBe('festive');
    h = historyReducer(h, { type: 'undo' });
    expect(h.present.templateId).toBe('magazine');
    h = historyReducer(h, { type: 'undo' });
    expect(h.present).toBe(a);
    expect(historyReducer(h, { type: 'undo' })).toBe(h); // nothing more to undo
    h = historyReducer(h, { type: 'redo' });
    expect(h.present.templateId).toBe('magazine');
    h = historyReducer(h, { type: 'set', layout: c });
    expect(h.future).toEqual([]);
    expect(historyReducer(h, { type: 'redo' })).toBe(h);
  });
  it('setting the same layout is not a step; reset replaces everything (load their version)', () => {
    let h = initHistory(a);
    h = historyReducer(h, { type: 'set', layout: a });
    expect(h.past).toEqual([]);
    h = historyReducer(h, { type: 'set', layout: b });
    h = historyReducer(h, { type: 'reset', layout: c });
    expect(h).toEqual({ past: [], present: c, future: [] });
  });
  it('keeps at most 100 steps', () => {
    let h = initHistory(a);
    for (let i = 0; i < 130; i++) h = historyReducer(h, { type: 'set', layout: { ...a, blocks: a.blocks.map((x) => ({ ...x, order: x.order + i + 1 })) } });
    expect(h.past.length).toBe(100);
  });
});

describe('Hebrew warnings for layout-guard findings', () => {
  const el = (html: string) => {
    const d = document.createElement('div');
    d.innerHTML = html;
    return d.firstElementChild as Element;
  };
  const w = (rule: Parameters<typeof warningText>[0]['rule'], html: string, size: PreviewSize = 'phone') => warningText({ rule, message: '', targets: [], elements: [el(html)] }, size);
  it('names the element and the size, in plain words', () => {
    expect(w('outside-frame', '<h1>עוגה</h1>')).toBe('הכותרת חורגת מהמסגרת בטלפון');
    expect(w('outside-frame', '<h2>רכיבים</h2>', 'desktop')).toBe('הכותרת חורגת מהמסגרת במחשב');
    expect(w('clipped-text', '<p>טקסט</p>', 'a4')).toBe('הטקסט נחתך בעמוד A4');
    expect(w('overlap', '<img alt="">')).toBe('התמונה עולה על אלמנט אחר בטלפון');
    expect(w('overlap', '<span data-decor></span>')).toBe('העיטור עולה על אלמנט אחר בטלפון');
    expect(w('broken-image', '<img alt="">')).toBe('התמונה לא נטענה או מוצגת ביחס לא נכון בטלפון');
    expect(w('scrim', '<h1>עוגה</h1>')).toBe('הכותרת מוצגת על התמונה בלי שכבת הכהיה בטלפון');
  });
});
