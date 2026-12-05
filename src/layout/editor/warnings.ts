import type { LiveViolation } from '../../layout-guards';

// Layout-guard findings in the editor's words (PLAN.md §13א: "הכותרת חורגת מהמסגרת בטלפון").

export type PreviewSize = 'phone' | 'desktop' | 'a4';
export const SIZE_LABELS: Record<PreviewSize, string> = { phone: 'טלפון', desktop: 'מחשב', a4: 'A4' };
const WHERE: Record<PreviewSize, string> = { phone: 'בטלפון', desktop: 'במחשב', a4: 'בעמוד A4' };

type Noun = { text: string; feminine: boolean };

function nounOf(el: Element | undefined): Noun {
  if (!el) return { text: 'העמוד', feminine: false };
  if (el.hasAttribute('data-decor') || el.closest('[data-decor]')) return { text: 'העיטור', feminine: false };
  if (el.tagName === 'IMG') return { text: 'התמונה', feminine: true };
  if (/^H[1-6]$/.test(el.tagName)) return { text: 'הכותרת', feminine: true };
  return { text: 'הטקסט', feminine: false };
}

export function warningText(v: Pick<LiveViolation, 'rule' | 'message' | 'targets' | 'elements'>, size: PreviewSize): string {
  const n = nounOf(v.elements[0]);
  const f = n.feminine;
  const where = WHERE[size];
  switch (v.rule) {
    case 'outside-frame':
      return `${n.text} ${f ? 'חורגת' : 'חורג'} מהמסגרת ${where}`;
    case 'clipped-text':
      return `${n.text} ${f ? 'נחתכת' : 'נחתך'} ${where}`;
    case 'overlap':
      return `${n.text} ${f ? 'עולה' : 'עולה'} על אלמנט אחר ${where}`;
    case 'broken-image':
      return `התמונה לא נטענה או מוצגת ביחס לא נכון ${where}`;
    case 'scrim':
      return `${n.text} ${f ? 'מוצגת' : 'מוצג'} על התמונה בלי שכבת הכהיה ${where}`;
    case 'print':
      return `${n.text} ${f ? 'עלולה' : 'עלול'} להיחתך בהדפסה`;
    default:
      return `העמוד גולל לרוחב ${where}`;
  }
}
