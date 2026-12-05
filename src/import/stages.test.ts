import { describe, expect, it } from 'vitest';
import { IMPORT_PLANS, importWaitNote } from './stages';

// Fable final review M3: photos are uploaded to Cloudinary while the AI answers, so "nothing is saved" is only about the book.
// Fix-release nit: the clause about the photos is for photo imports only (a link or a pasted text has none).
describe('importWaitNote', () => {
  it('photo imports (photos, scan pages, PDF pages): nothing is saved in the book without approval, the photos go up meanwhile and are deleted on cancel', () => {
    const note = importWaitNote(IMPORT_PLANS.images.stages);
    expect(note).toContain('שום דבר לא נשמר בספר בלי שתאשרו');
    expect(note).toContain('הצילומים עולים בינתיים');
    expect(note).toContain('נמחקים אם תבטלו');
    expect(note).not.toContain('שום דבר לא נשמר בלי');
  });

  it('a link, a text or a video: the same promise, without the sentence about photos', () => {
    for (const plan of [IMPORT_PLANS.link, IMPORT_PLANS.text, IMPORT_PLANS.video]) {
      const note = importWaitNote(plan.stages);
      expect(note).toContain('שום דבר לא נשמר בספר בלי שתאשרו');
      expect(note).not.toContain('צילומ');
    }
  });
});
