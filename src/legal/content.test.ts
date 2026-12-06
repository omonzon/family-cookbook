import { describe, expect, it } from 'vitest';
import { AI_NOTICE, COOKING_SAFETY_NOTICE, LEGAL, LEGAL_LINKS, LEGAL_UPDATED, LEGAL_VERSION, NOT_ADVICE_NOTICE, PROCESSORS, SITE_CONTACT, needsLegalAcceptance } from './content';

// Phase 8a item 3: the legal texts, the consent version and the AI notices.

describe('LEGAL_VERSION', () => {
  it('is a date the Firestore rules accept (1-20 of [0-9A-Za-z.-])', () => {
    expect(LEGAL_VERSION).toMatch(/^[0-9A-Za-z.-]{1,20}$/);
    expect(LEGAL_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${LEGAL_VERSION}T00:00:00Z`).toISOString().slice(0, 10)).toBe(LEGAL_VERSION);
  });
  it('everyone is asked again when it changes', () => {
    expect(needsLegalAcceptance({})).toBe(true);
    expect(needsLegalAcceptance({ legalVersion: null })).toBe(true);
    expect(needsLegalAcceptance({ legalVersion: '2025-01-01' })).toBe(true);
    expect(needsLegalAcceptance({ legalVersion: LEGAL_VERSION })).toBe(false);
    expect(needsLegalAcceptance({ legalVersion: LEGAL_VERSION }, '2027-01-01')).toBe(true);
    // Still loading: wait for the profile instead of flashing the consent screen.
    expect(needsLegalAcceptance(null)).toBe(false);
  });
});

describe('the documents', () => {
  it('every linked document has a title, an intro and sections', () => {
    expect(LEGAL_LINKS).toEqual(['terms', 'privacy', 'ai', 'accessibility']);
    for (const id of LEGAL_LINKS) {
      const d = LEGAL[id];
      expect(d.id).toBe(id);
      expect(d.path).toBe(`#/${id}`);
      expect(d.title.length).toBeGreaterThan(3);
      expect(d.intro.length).toBeGreaterThan(0);
      expect(d.sections.length).toBeGreaterThanOrEqual(3);
    }
  });
  it('the terms, privacy and accessibility pages say how to reach someone', () => {
    for (const id of ['terms', 'privacy', 'accessibility'] as const) expect(LEGAL[id].sections.some((s) => s.contact)).toBe(true);
    expect(SITE_CONTACT === null || /@/.test(SITE_CONTACT.email)).toBe(true);
  });
  it('the privacy policy renders the processors list and names the consent record', () => {
    expect(LEGAL.privacy.sections.some((s) => s.processors)).toBe(true);
    expect(JSON.stringify(LEGAL.privacy)).toContain('איזו גרסה אישרתם ומתי');
  });
  it('the terms require age 16 and the AI page says it never acts by itself', () => {
    expect(JSON.stringify(LEGAL.terms)).toContain('16');
    const ai = JSON.stringify(LEGAL.ai);
    for (const s of ['אף פעם לא שומרת', 'עלולה לטעות', 'אלרגנים', 'לא עצה תזונתית או רפואית', 'כתיבת קוד']) expect(ai).toContain(s);
  });
  it('no blanket waivers (unenforceable, and they misstate people’s rights)', () => {
    const all = JSON.stringify(LEGAL);
    for (const bad of ['מוותרים בזאת', 'לא תהיה לך כל זכות', 'פוטר מכל אחריות', 'waive', 'agree not to sue']) expect(all).not.toContain(bad);
  });
  it('internal links only, never an outside URL', () => {
    const links = LEGAL_LINKS.flatMap((id) => LEGAL[id].sections.flatMap((s) => (s.link ? [s.link.href] : [])));
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) expect(href).toMatch(/^#\/[a-z]+$/);
  });
});

describe('AI notices', () => {
  it('say it may err, to check temperatures and allergens, and that it is not medical advice', () => {
    expect(AI_NOTICE).toContain('נוצר בעזרת AI, עלול לטעות');
    expect(COOKING_SAFETY_NOTICE).toMatch(/טמפרטורות.*אלרגנים/);
    expect(NOT_ADVICE_NOTICE).toContain('לא עצה תזונתית או רפואית');
  });
});

// Item 6: sending recipes to another family's book is a new kind of sharing, so it is described and
// everyone accepts the text again (LEGAL_VERSION is at least the date it shipped).
describe('the privacy policy: sending recipes to another book', () => {
  const privacy = JSON.stringify(LEGAL.privacy);
  const line = (LEGAL.privacy.sections.find((s) => s.title === 'מה נשמר')?.list ?? []).find((l) => l.includes('לספר של משפחה אחרת')) ?? '';
  it('says what travels, who sees it, that nothing is saved without approval, and for how long', () => {
    for (const s of ['הסיפור', 'ממי המתכון', 'התמונות', 'השם', 'האימייל', 'שם הספר', 'כתובת המייל', '30 יום', 'בלי אישור', 'למנהלים ולעורכים']) expect(line, s).toContain(s);
  });
  it('account deletion removes what I sent and my blocked senders', () => {
    expect(privacy).toContain('המתכונים ששלחתם לספרים אחרים');
    expect(privacy).toContain('השולחים שחסמתם');
  });
  it('the consent version was bumped for it', () => {
    expect(LEGAL_VERSION >= '2026-11-16').toBe(true);
    expect(needsLegalAcceptance({ legalVersion: '2026-11-08' })).toBe(true);
  });
});

// Fable final review M3: the privacy policy says what the browser keeps (it keeps more than display settings).
describe('the privacy policy: what the browser keeps', () => {
  const stored = () => (LEGAL.privacy.sections.find((s) => s.title === 'מה נשמר')?.list ?? []).find((l) => l.startsWith('בדפדפן שלכם')) ?? '';
  it('names the unsaved recipe drafts (what they hold, how long, when they go) and the offline copy', () => {
    const line = stored();
    expect(line).toContain('הגדרות תצוגה');
    expect(line).toContain('פרטי ההתחברות');
    // Drafts: title, story and "from whom" are text a person typed.
    expect(line).toContain('טיוטות');
    expect(line).toContain('שם המתכון');
    expect(line).toContain('הסיפור');
    expect(line).toContain('ממי הגיע');
    expect(line).toContain('14 יום');
    expect(line).toContain('התנתקות');
    // The offline copy of the book.
    expect(line).toContain('עותק');
    expect(line).toContain('ללא חיבור');
    expect(line).toContain('אין עוגיות פרסום');
  });

  // Final review M2: a scanned cookbook keeps the AI's reading on the device (IndexedDB), and the Worker fetches a link's photo.
  it('names the book scan store: what it holds, how long, and when it goes', () => {
    const lines = (LEGAL.privacy.sections.find((s) => s.title === 'מה נשמר')?.list ?? []).filter((l) => l.startsWith('בדפדפן שלכם'));
    const line = lines.find((l) => l.includes('ספר מתכונים'));
    expect(line).toBeDefined();
    expect(line).toContain('IndexedDB');
    expect(line).toContain('שם הקובץ');
    expect(line).toContain('הטקסט');
    expect(line).toContain('7 ימים');
    expect(line).toContain('התנתקות');
    expect(line).toContain('אחרי ששומרים');
    expect(line).toContain('העמודים עצמם לא נשמרים');
  });

  it('the Worker line says it also fetches a recipe photo from the linked site', () => {
    const worker = PROCESSORS.find((p) => p.name === 'Cloudflare Workers');
    expect(worker?.purpose).toContain('התמונה');
    expect(worker?.purpose).toContain('האתר שקישרתם');
  });

  // The 0.12.1 / 0.15.1 precedent: device-only storage with the same processors only moves the page date. Sending recipes
  // to another family's book (item 6) stores the recipient's email and copies in Firestore and shows the sender to
  // another family: a material change, so the consent version moved to the day it shipped.
  it('the consent version moved with the transfers (a material change) and the page date matches', () => {
    // Moved again on 2026-11-20 for S5 (below); the transfers' version is behind it.
    expect(LEGAL_VERSION >= '2026-11-18').toBe(true);
    expect(LEGAL_UPDATED).toBe(LEGAL_VERSION.split('-').reverse().join('.'));
  });
});

// S5 (0.17.7): since 0.17 cook mode sends text and sound to Google, the advisor gets nutrition data,
// a copy between books shares its photos, and managers see the book's outgoing transfers. The text
// says so plainly, and everyone accepts it again.
describe('S5: the privacy policy covers cook mode, nutrition, shared photos and outgoing transfers', () => {
  const section = (doc: 'privacy' | 'ai', title: string) => {
    const s = LEGAL[doc].sections.find((x) => x.title === title);
    return [...(s?.paragraphs ?? []), ...(s?.list ?? [])].join('\n');
  };
  const sent = () => section('privacy', 'מה נשלח לבינה המלאכותית (Gemini של Google)');
  const gemini = () => PROCESSORS.find((p) => p.name === 'Google Gemini');

  it('no longer says data goes to Gemini only when you choose to import or ask, or that a copy is fully separate', () => {
    expect(JSON.stringify(LEGAL)).not.toContain('מתכון שמועתק לספר אחר הוא עותק נפרד');
    expect(gemini()?.data.startsWith('רק כשבוחרים בזה:')).toBe(false);
    expect(sent()).not.toMatch(/^רק כשבוחרים בזה/);
  });

  it('the readout: on until turned off, remembered on the device, and which text goes to Google on which devices', () => {
    for (const s of ['הקראה', 'פועלת כברירת מחדל ואפשר לכבות אותה', 'נשמרת במכשיר', 'טקסט השלב', 'המרכיבים', 'הטיימר', 'באייפון ובאייפד', 'קול עברי', 'Google']) expect(sent(), s).toContain(s);
    expect(gemini()?.data).toContain('להקראה');
  });

  it('voice commands: the browser\'s own recognition, and the fallback\'s short clips (how long, how many, the notice)', () => {
    for (const s of ['פקודות קוליות', 'יצרן הדפדפן', 'מצב חלופי', 'קטעי קול קצרים', '2.5 שניות', '6 בדקה', 'הודעה', 'קולות אחרים']) expect(sent(), s).toContain(s);
    expect(gemini()?.data).toContain('קטעי קול');
  });

  it('the advisor: nutrition values per serving, any targets written in the question, and the fridge photo only when added', () => {
    for (const s of ['ערכי תזונה', 'יעדים', 'תמונת מקרר']) expect(sent(), s).toContain(s);
    expect(gemini()?.data).toContain('ערכי תזונה');
  });

  it('emails and phone numbers are removed from import and advisor text only (not from readout text or sound)', () => {
    expect(sent()).toContain('בטקסט ההקראה ובקטעי הקול אין מחיקה כזאת');
  });

  it('who sees what: a copy to another of your books shares the same photo files; managers see and may cancel every transfer from their book', () => {
    const who = section('privacy', 'מי רואה את המידע');
    for (const s of ['התמונות שלו לא משוכפלות', 'אותם קובצי תמונה', 'אף ספר', 'מתחלפת רק בו']) expect(who, s).toContain(s);
    for (const s of ['מנהלי הספר השולח', 'גם אלה ששלחו אחרים', 'כתובת מייל', 'מי שלח', 'לבטל']) expect(who, s).toContain(s);
  });

  it('the daily usage counter at Cloudflare: what it holds, why, and that it goes at the end of the day', () => {
    const stored = section('privacy', 'מה נשמר');
    for (const s of ['מונה', 'רק המספר', 'Cloudflare', 'נמחק בסוף היום']) expect(stored, s).toContain(s);
    const worker = PROCESSORS.find((p) => p.name === 'Cloudflare Workers');
    expect(worker?.data).not.toContain('לא נשמר שם דבר');
    expect(worker?.data).toContain('מונה יומי');
  });

  it('the AI page names cook mode too', () => {
    expect(LEGAL.ai.intro.join(' ')).toContain('מצב בישול');
    expect(section('ai', 'מה נשלח ולאן')).toContain('הקראה');
  });

  it('everyone accepts again: LEGAL_VERSION is at or after the day of this change (moved again 2026-12-06 for the price card)', () => {
    expect(LEGAL_VERSION >= '2026-11-20').toBe(true);
    expect(needsLegalAcceptance({ legalVersion: '2026-11-18' })).toBe(true);
    expect(needsLegalAcceptance({ legalVersion: '2026-11-20' })).toBe(true);
  });
});

// "חשב מחדש" (POST /ai/nutrition): pressing it sends the ingredient list and the number of servings to Gemini.
describe('the privacy policy and the AI page: ״חשב מחדש״ sends the ingredient list', () => {
  const section = (doc: 'privacy' | 'ai', title: string) => {
    const s = LEGAL[doc].sections.find((x) => x.title === title);
    return [...(s?.paragraphs ?? []), ...(s?.list ?? [])].join('\n');
  };
  const line = () => section('privacy', 'מה נשלח לבינה המלאכותית (Gemini של Google)').split('\n').find((l) => l.startsWith('חישוב ערכי תזונה מחדש')) ?? '';

  it('says what is sent (names, quantities, units, number of servings), what is not, who presses it, and that it saves the result', () => {
    const l = line();
    for (const s of ['״חשב מחדש״', 'רשימת המרכיבים', 'שמות', 'כמויות', 'יחידות', 'מספר המנות', 'בלי הערות', 'בלי סיפור', 'בלי שמות של אנשים', 'בלי תמונות', 'נשמרים במתכון', 'רק בלחיצה']) expect(l, s).toContain(s);
  });
  it('emails and phone numbers are removed from this text too, and the daily counter names it', () => {
    expect(section('privacy', 'מה נשלח לבינה המלאכותית (Gemini של Google)')).toContain('של חישוב הערכים התזונתיים לפני השליחה');
    expect(section('privacy', 'מה נשמר')).toContain('לחישוב ערכי תזונה מחדש');
  });
  it('the Gemini processor entry lists it', () => {
    const gemini = PROCESSORS.find((p) => p.name === 'Google Gemini');
    expect(gemini?.purpose).toContain('חישוב ערכי תזונה');
    expect(gemini?.data).toContain('רשימת המרכיבים');
    expect(gemini?.data).toContain('מספר המנות');
  });
  it('the AI page admits this is the one thing the AI result saves at once, and says what it changes', () => {
    const ai = section('ai', 'היא לא עושה דבר בעצמה');
    for (const s of ['היוצא מן הכלל', 'נשמרת מיד', 'רק את הערכים התזונתיים', 'הוזנו ידנית', 'אחרי שאישרתם']) expect(ai, s).toContain(s);
    expect(LEGAL.ai.intro.join(' ')).toContain('חישוב מחדש של הערכים התזונתיים');
    expect(section('ai', 'מה נשלח ולאן')).toContain('רשימת המרכיבים');
  });
});

// "שאל על המתכון": a question about the open recipe sends the question and the recipe's content
// (no names, no story) to Google Gemini. A text update only: LEGAL_VERSION stays.
describe('the privacy policy and the AI page: "שאל על המתכון"', () => {
  const section = (doc: 'privacy' | 'ai', title: string) => {
    const s = LEGAL[doc].sections.find((x) => x.title === title);
    return [...(s?.paragraphs ?? []), ...(s?.list ?? [])].join('\n');
  };
  const line = () => section('privacy', 'מה נשלח לבינה המלאכותית (Gemini של Google)').split('\n').find((l) => l.includes('שאל על המתכון')) ?? '';

  it('says the question and the recipe content go to Google Gemini, without names or the story, and nothing is saved', () => {
    const l = line();
    for (const s of ['״שאל על המתכון״', 'השאלה', 'תוכן המתכון', 'Gemini של Google', 'בלי שמות של אנשים', 'בלי הסיפור', 'לא נשמר']) expect(l, s).toContain(s);
  });
  it('the AI page names it too', () => {
    expect(section('ai', 'מה נשלח ולאן')).toContain('״שאל על המתכון״');
  });
  it('is a text update only: it did not move the version (S5 set 2026-11-20; the price card moved it later)', () => {
    expect(LEGAL_VERSION >= '2026-11-20').toBe(true);
  });
});

// Family star ratings ("כמה טעים"): one doc per member under a recipe, in Firestore. Same processor and
// the same kind of family content as "הכנתי את זה", so a text update only.
describe('privacy: family star ratings', () => {
  const section = (title: string) => {
    const s = LEGAL.privacy.sections.find((x) => x.title === title);
    return [...(s?.paragraphs ?? []), ...(s?.list ?? [])].join('\n');
  };
  it('names the ratings among what is stored, who sees what, and what account deletion removes', () => {
    expect(section('מה נשמר')).toContain('דירוגים בכוכבים');
    expect(section('מי רואה את המידע')).toContain('הדירוג בכוכבים');
    expect(section('מחיקה והזכויות שלכם')).toContain('הדירוגים בכוכבים');
  });
  it('is a text update only: it did not move the version (S5 set 2026-11-20; the price card moved it later)', () => {
    expect(LEGAL_VERSION >= '2026-11-20').toBe(true);
  });
});

// The price card (השוואת מחירים) reads public files from GitHub Pages in the browser: a new host that sees
// the visitor's address, so LEGAL_VERSION moved to 2026-12-06 and everyone accepts again.
describe('the privacy policy: the price card', () => {
  it('moved the consent version to the day it shipped, with the page date matching', () => {
    expect(LEGAL_VERSION >= '2026-12-06').toBe(true);
    expect(needsLegalAcceptance({ legalVersion: '2026-11-20' })).toBe(true);
  });
  const line = () => (LEGAL.privacy.sections.find((s) => s.title === 'מה נשמר')?.list ?? []).find((l) => l.startsWith('השוואת מחירים')) ?? '';
  it('says where the files come from, what GitHub sees, and that the location stays on the device', () => {
    for (const s of ['GitHub Pages', 'כתובת ה-IP', 'רק במכשיר', 'לא נשלח ולא נשמר', 'רק כשפותחים', '12 שעות']) expect(line(), s).toContain(s);
  });
  it('lists the host as a processor with exactly the browser host the CSP allows', () => {
    const p = PROCESSORS.find((x) => x.name === 'GitHub Pages');
    expect(p?.browserHosts).toEqual(['omonzon.github.io']);
    expect(p?.data).toContain('המיקום');
  });
});
