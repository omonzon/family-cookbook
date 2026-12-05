import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS } from '../model/importSchema';
import { appendPasted, buttonClip, classifyClipboard, pasteAction, pastedFilesNote, readClipboardInput } from './clipboard';

// IMPORT_PLAN E1: what was pasted decides what the import does. The rules run in a fixed order:
// a PDF, then images, then a single link, then other text, else nothing. Files win over text
// (Word and Google Docs put an image and its text on the clipboard together).

const file = (name: string, type: string, size = 2048) => new File([new Uint8Array(size)], name, { type });

const RECIPE_400 = (
  'עוגת שוקולד של סבתא רחל: מערבבים שלוש כוסות קמח, כוס וחצי סוכר, חצי כוס קקאו ושתי כפיות אבקת אפייה. מוסיפים שלוש ביצים, כוס שמן וכוס מים חמים, ומקציפים עד שהבלילה חלקה. יוצקים לתבנית משומנת ואופים ארבעים דקות בחום של 175 מעלות. ' +
  'לציפוי: מרתיחים חצי כוס שמנת עם מאתיים גרם שוקולד מריר ומערבבים עד שהשוקולד נמס. ' +
  'מצננים מעט ויוצקים על העוגה. מגישים עם תותים טריים ושמנת מוקצפת, ושומרים במקרר עד חמישה ימים.'
).slice(0, 400);

describe('classifyClipboard: files', () => {
  it('a PDF → pdf', () => {
    const pdf = file('ספר-מתכונים.pdf', 'application/pdf');
    expect(classifyClipboard({ files: [pdf], text: '' })).toEqual({ kind: 'pdf', file: pdf, extra: 0 });
  });

  it('a PDF recognised by its name when the type is empty', () => {
    const pdf = file('מתכוני החג.PDF', '');
    expect(classifyClipboard({ files: [pdf], text: '' })).toMatchObject({ kind: 'pdf', file: pdf });
  });

  it('several files with a PDF among them: the first PDF wins and everything else counts as extra', () => {
    const [img, pdf1, pdf2, img2] = [file('a.jpg', 'image/jpeg'), file('ראשון.pdf', 'application/pdf'), file('שני.pdf', 'application/pdf'), file('b.png', 'image/png')];
    expect(classifyClipboard({ files: [img, pdf1, pdf2, img2], text: '' })).toEqual({ kind: 'pdf', file: pdf1, extra: 3 });
  });

  it('two images → images, in the order they came', () => {
    const [a, b] = [file('IMG_0001.jpg', 'image/jpeg'), file('IMG_0002.png', 'image/png')];
    expect(classifyClipboard({ files: [a, b], text: '' })).toEqual({ kind: 'images', files: [a, b], extra: 0 });
  });

  it.each([
    ['a HEIC with an empty type (iPhone share)', file('IMG_4821.HEIC', '')],
    ['a HEIF named by extension with a generic type', file('סריקה.heif', 'application/octet-stream')],
    ['a PNG-typed file with a HEIC name', file('IMG_4822.heic', 'image/png')],
    ['a WebP', file('wp.webp', 'image/webp')],
  ])('%s → images', (_label, f) => {
    expect(classifyClipboard({ files: [f], text: '' })).toEqual({ kind: 'images', files: [f], extra: 0 });
  });

  it('more images than one request takes: the first ten, the rest counted', () => {
    const files = Array.from({ length: 12 }, (_, i) => file(`עמוד-${i + 1}.jpg`, 'image/jpeg'));
    const r = classifyClipboard({ files, text: '' });
    expect(r).toEqual({ kind: 'images', files: files.slice(0, IMPORT_LIMITS.images), extra: 2 });
  });

  it('an image together with its text (Word, Google Docs): the file wins, the text is ignored', () => {
    const img = file('image.png', 'image/png');
    expect(classifyClipboard({ files: [img], text: RECIPE_400, html: '<p>עוגה</p><img src="x">' })).toEqual({ kind: 'images', files: [img], extra: 0 });
  });

  it('a PDF together with text: the file wins', () => {
    const pdf = file('book.pdf', 'application/pdf');
    expect(classifyClipboard({ files: [pdf], text: 'https://www.savta-recipes.co.il/shakshuka' })).toMatchObject({ kind: 'pdf' });
  });

  it('an unsupported file (.docx) with text → the text', () => {
    const docx = file('מתכון.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(classifyClipboard({ files: [docx], text: RECIPE_400 })).toEqual({ kind: 'text', text: RECIPE_400 });
  });

  it('an unsupported file alone → empty', () => {
    expect(classifyClipboard({ files: [file('notes.docx', 'application/msword')], text: '' })).toEqual({ kind: 'empty' });
  });

  it('does not change what it was given', () => {
    const files = Object.freeze([file('a.jpg', 'image/jpeg'), file('b.pdf', 'application/pdf')]);
    const input = Object.freeze({ files: files as unknown as File[], text: '  x  ' });
    expect(() => classifyClipboard(input)).not.toThrow();
  });
});

describe('classifyClipboard: links', () => {
  it.each([
    ['a website', 'https://www.savta-recipes.co.il/shakshuka', 'https://www.savta-recipes.co.il/shakshuka'],
    ['with spaces and a trailing newline', '  \n  https://www.savta-recipes.co.il/shakshuka?utm_source=ig  \r\n', 'https://www.savta-recipes.co.il/shakshuka?utm_source=ig'],
    ['an Instagram reel', 'https://www.instagram.com/reel/C9xRecipe01/?igsh=MWQ1ZGUxMzBkMA==', 'https://www.instagram.com/reel/C9xRecipe01/?igsh=MWQ1ZGUxMzBkMA=='],
    ['a TikTok link', 'https://www.tiktok.com/@savta_cooks/video/7301234567890123456', 'https://www.tiktok.com/@savta_cooks/video/7301234567890123456'],
    ['a platform link without a scheme', 'www.instagram.com/reel/C9xRecipe01/', 'www.instagram.com/reel/C9xRecipe01/'],
    ['a Hebrew path in the address', 'https://www.mishpacha.example/מתכון/עוגת-שוקולד', 'https://www.mishpacha.example/מתכון/עוגת-שוקולד'],
  ])('%s → link', (_label, text, url) => {
    expect(classifyClipboard({ files: [], text })).toEqual({ kind: 'link', url });
  });

  it('a sentence with a link in the middle is text, not a link', () => {
    const text = 'תראי את המתכון הזה https://www.savta-recipes.co.il/shakshuka הוא ממש טעים';
    expect(classifyClipboard({ files: [], text })).toEqual({ kind: 'text', text });
  });

  it('a title on one line and a link on the next (a typical share) stays text, so it can be edited before importing', () => {
    const text = 'שקשוקה של סבתא\nhttps://www.savta-recipes.co.il/shakshuka';
    expect(classifyClipboard({ files: [], text })).toEqual({ kind: 'text', text });
  });

  it('two links are text (one import takes one link)', () => {
    const text = 'https://www.savta-recipes.co.il/a https://www.savta-recipes.co.il/b';
    expect(classifyClipboard({ files: [], text })).toMatchObject({ kind: 'text' });
  });

  it('a link longer than the request allows is text', () => {
    const text = `https://www.savta-recipes.co.il/${'a'.repeat(IMPORT_LIMITS.url)}`;
    expect(classifyClipboard({ files: [], text })).toMatchObject({ kind: 'text' });
  });

  it('a single word that is not a link is text', () => {
    expect(classifyClipboard({ files: [], text: 'שקשוקה' })).toEqual({ kind: 'text', text: 'שקשוקה' });
  });
});

describe('classifyClipboard: text and nothing', () => {
  it('a Hebrew recipe of 400 characters → text, trimmed', () => {
    expect(RECIPE_400).toHaveLength(400);
    expect(classifyClipboard({ files: [], text: `\n  ${RECIPE_400}  \n` })).toEqual({ kind: 'text', text: RECIPE_400 });
  });

  it('keeps mixed Hebrew and English text as it is', () => {
    const text = 'Challah (חלה): 500 גרם קמח, 7 גרם שמרים, 2 tbsp sugar';
    expect(classifyClipboard({ files: [], text })).toEqual({ kind: 'text', text });
  });

  it('an empty string → empty', () => {
    expect(classifyClipboard({ files: [], text: '' })).toEqual({ kind: 'empty' });
  });

  it('only whitespace → empty', () => {
    expect(classifyClipboard({ files: [], text: ' \n\t \r\n ' })).toEqual({ kind: 'empty' });
  });

  it('a text of 30 000 characters is cut at the length the text mode takes', () => {
    const long = 'מערבבים היטב ואופים. '.repeat(1500).slice(0, 30_000);
    const r = classifyClipboard({ files: [], text: long });
    expect(r.kind).toBe('text');
    if (r.kind === 'text') {
      expect(r.text.length).toBe(IMPORT_LIMITS.text);
      expect(long.startsWith(r.text)).toBe(true);
    }
  });
});

describe('appendPasted (text pasted outside the text box)', () => {
  it('into an empty box: the pasted text', () => {
    expect(appendPasted('', 'עוגת תפוזים')).toBe('עוגת תפוזים');
    expect(appendPasted(' \n ', 'עוגת תפוזים')).toBe('עוגת תפוזים');
  });

  it('into a box with text: after it, separated by a blank line, nothing lost', () => {
    expect(appendPasted('שלוש ביצים  \n', 'וכוס סוכר')).toBe('שלוש ביצים\n\nוכוס סוכר');
  });

  it('a box that holds exactly one link (left by an earlier link import) is replaced, not added to', () => {
    expect(appendPasted('https://www.savta-recipes.co.il/shakshuka\n', 'עוגת תפוזים של דודה רחל')).toBe('עוגת תפוזים של דודה רחל');
  });

  it('a link with words around it in the box is the person\'s text: added to', () => {
    expect(appendPasted('שקשוקה https://www.savta-recipes.co.il/shakshuka', 'וגם עוגה')).toBe('שקשוקה https://www.savta-recipes.co.il/shakshuka\n\nוגם עוגה');
  });

  it('never grows past what the box takes (the pasted end is cut, the earlier text stays)', () => {
    const existing = 'א'.repeat(IMPORT_LIMITS.text - 10);
    const out = appendPasted(existing, 'ב'.repeat(500));
    expect(out).toHaveLength(IMPORT_LIMITS.text);
    expect(out.startsWith(existing)).toBe(true);
  });
});

// IMPORT_PLAN E3: the button reads the clipboard with read() (photos, PDF, text) and falls back to readText().
describe('readClipboardInput', () => {
  /** A clipboard item as the browser gives it: the types it holds and a way to get each one as a Blob. */
  const item = (parts: Record<string, Blob>) => ({ types: Object.keys(parts), getType: async (t: string) => parts[t] as Blob });
  const reader = (over: { read?: unknown; readText?: () => Promise<string> }) => ({ readText: async () => '', ...over }) as unknown as Parameters<typeof readClipboardInput>[0];
  const bytes = (type: string) => new Blob([new Uint8Array(64)], { type });

  it('an image item becomes a File with the image type and a name with the right extension', async () => {
    const input = await readClipboardInput(reader({ read: async () => [item({ 'image/png': bytes('image/png') })] }));
    expect(input.text).toBe('');
    expect(input.files).toHaveLength(1);
    expect(input.files[0]?.type).toBe('image/png');
    expect(input.files[0]?.name).toMatch(/\.png$/);
    expect(classifyClipboard(input).kind).toBe('images');
  });

  it('a PDF item becomes a .pdf File', async () => {
    const input = await readClipboardInput(reader({ read: async () => [item({ 'application/pdf': bytes('application/pdf') })] }));
    expect(input.files[0]?.name).toMatch(/\.pdf$/);
    expect(classifyClipboard(input).kind).toBe('pdf');
  });

  it('a text item gives the text; a link in it is classified as a link', async () => {
    const link = 'https://www.savta-recipes.co.il/shakshuka';
    const input = await readClipboardInput(reader({ read: async () => [item({ 'text/plain': new Blob([`${link}\n`], { type: 'text/plain' }) })] }));
    expect(input.files).toEqual([]);
    expect(classifyClipboard(input)).toEqual({ kind: 'link', url: link });
  });

  it('a picture copied from a web page (image, html and text together) is one image: the file wins', async () => {
    const input = await readClipboardInput(
      reader({
        read: async () => [item({ 'text/html': new Blob(['<img src="x">'], { type: 'text/html' }), 'image/png': bytes('image/png'), 'text/plain': new Blob(['x'], { type: 'text/plain' }) })],
      }),
    );
    expect(input.files).toHaveLength(1);
    expect(classifyClipboard(input).kind).toBe('images');
  });

  it('two items with images give two files, in order, with different names', async () => {
    const input = await readClipboardInput(reader({ read: async () => [item({ 'image/png': bytes('image/png') }), item({ 'image/jpeg': bytes('image/jpeg') })] }));
    expect(input.files.map((f) => f.type)).toEqual(['image/png', 'image/jpeg']);
    expect(new Set(input.files.map((f) => f.name)).size).toBe(2);
  });

  it('an item with a type that is neither a photo, a PDF nor text is ignored', async () => {
    const input = await readClipboardInput(reader({ read: async () => [item({ 'web application/x-custom': bytes('application/x-custom') })] }));
    expect(input).toEqual({ files: [], text: '' });
  });

  it('when read() is missing it uses readText()', async () => {
    const input = await readClipboardInput(reader({ read: undefined, readText: async () => 'עוגת תפוזים של דודה רחל' }));
    expect(input).toEqual({ files: [], text: 'עוגת תפוזים של דודה רחל' });
  });

  it('when read() is rejected (not an error for the person yet) it tries readText()', async () => {
    const input = await readClipboardInput(
      reader({
        read: async () => {
          throw new DOMException('no', 'DataError');
        },
        readText: async () => 'שלוש ביצים',
      }),
    );
    expect(input.text).toBe('שלוש ביצים');
  });

  it('when both are refused, it throws (the button then explains how to paste by hand)', async () => {
    const denied = async () => {
      throw new DOMException('denied', 'NotAllowedError');
    };
    await expect(readClipboardInput(reader({ read: denied, readText: denied }))).rejects.toThrow();
  });
});

describe('pastedFilesNote', () => {
  const img = (n: number) => Array.from({ length: n }, (_, i) => file(`p${i}.png`, 'image/png'));

  it('says nothing when every file was taken', () => {
    expect(pastedFilesNote({ kind: 'images', files: img(3), extra: 0 })).toBeNull();
    expect(pastedFilesNote({ kind: 'link', url: 'https://x.example' })).toBeNull();
  });

  it('photos: counts the files that came, taken and left out together', () => {
    expect(pastedFilesNote({ kind: 'images', files: img(10), extra: 2 })).toBe('הודבקו 12 קבצים; לקחנו את הראשונים');
  });

  it('a PDF with other files says that only the PDF is imported (not "the first ones")', () => {
    expect(pastedFilesNote({ kind: 'pdf', file: file('book.pdf', 'application/pdf'), extra: 3 })).toBe('הודבקו PDF ועוד 3 קבצים; מייבאים רק את ה-PDF');
  });
});

// Fable review of E (M1, M2, L1): where the paste landed and what the box holds decide who pastes.
describe('pasteAction (the paste event)', () => {
  const link = 'https://www.savta-recipes.co.il/shakshuka';
  const png = file('image.png', 'image/png');
  const base = { files: [] as File[], text: '', inField: false, boxText: '' };

  it('M2: in a text field, text on the clipboard is pasted by the browser even when a bitmap came with it (Excel, Office)', () => {
    expect(pasteAction({ ...base, files: [png], text: 'מרכיב\tכמות\nקמח\t3', inField: true })).toEqual({ do: 'native' });
  });

  it('M2: outside a field the file still wins over the text', () => {
    expect(pasteAction({ ...base, files: [png], text: 'מרכיב\tכמות' })).toEqual({ do: 'apply', clip: { kind: 'images', files: [png], extra: 0 }, prevent: true });
  });

  it('a photo copied alone, pasted while the box has the focus, is still taken (nothing for the box to receive)', () => {
    expect(pasteAction({ ...base, files: [png], inField: true, boxText: 'שלוש ביצים' })).toMatchObject({ do: 'apply', prevent: true });
  });

  it('M1: a link pasted into a box that already holds text is left to the browser: typed text is never replaced', () => {
    expect(pasteAction({ ...base, text: link, inField: true, boxText: 'שלוש ביצים וכוס סוכר' })).toEqual({ do: 'native' });
  });

  it('M1: a link pasted into an empty box starts the import', () => {
    expect(pasteAction({ ...base, text: `${link}\n`, inField: true })).toEqual({ do: 'apply', clip: { kind: 'link', url: link }, prevent: true });
  });

  it('a link pasted into a box that holds only an older link (left by an earlier import) starts the import', () => {
    expect(pasteAction({ ...base, text: link, inField: true, boxText: 'https://www.savta-recipes.co.il/old' })).toMatchObject({ do: 'apply', prevent: true });
  });

  it('a link pasted outside a field starts the import whatever the box holds', () => {
    expect(pasteAction({ ...base, text: link, boxText: 'שלוש ביצים' })).toMatchObject({ do: 'apply', clip: { kind: 'link' }, prevent: true });
  });

  it('text in a field is native; text outside a field goes to the box and is not prevented', () => {
    expect(pasteAction({ ...base, text: 'עוגת תפוזים', inField: true })).toEqual({ do: 'native' });
    expect(pasteAction({ ...base, text: 'עוגת תפוזים' })).toEqual({ do: 'apply', clip: { kind: 'text', text: 'עוגת תפוזים' }, prevent: false });
  });

  it('a PDF is taken wherever the focus is', () => {
    const pdf = file('book.pdf', 'application/pdf');
    expect(pasteAction({ ...base, files: [pdf], inField: true })).toMatchObject({ do: 'apply', clip: { kind: 'pdf' }, prevent: true });
  });

  it('nothing usable: the browser keeps it', () => {
    expect(pasteAction({ ...base, text: '  ' })).toEqual({ do: 'native' });
  });
});

describe('buttonClip (the "הדבקה מהלוח" button)', () => {
  const link = 'https://www.savta-recipes.co.il/shakshuka';

  it('M1: a link on the clipboard with typed text in the box is added to the box, not imported', () => {
    expect(buttonClip({ kind: 'link', url: link }, 'שלוש ביצים')).toEqual({ kind: 'text', text: link });
  });

  it('a link with an empty box, or a box holding only a link, is imported', () => {
    expect(buttonClip({ kind: 'link', url: link }, '  ')).toEqual({ kind: 'link', url: link });
    expect(buttonClip({ kind: 'link', url: link }, 'https://www.savta-recipes.co.il/old')).toEqual({ kind: 'link', url: link });
  });

  it('everything else passes through', () => {
    const t = { kind: 'text', text: 'עוגה' } as const;
    expect(buttonClip(t, 'שלוש ביצים')).toBe(t);
    expect(buttonClip({ kind: 'empty' }, 'x')).toEqual({ kind: 'empty' });
  });
});
