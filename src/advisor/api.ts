import { directAdvise, hasPersonalGeminiKey } from '../ai/directGemini';
import { shouldRetryOnWorker } from '../ai/aiError';
import { ImportError, call, type ImportDeps } from '../import/api';
import { AdviseRequestSchema, adviseContextOf, adviseResultSchema, type AdviseRequest, type AdviseResult } from '../model/adviseSchema';

// The Worker's /ai/advise (Phase 6). The request is checked with the shared schema before it
// leaves (so a story or a name can't slip in), and the answer is validated again here with the
// same schema the Worker used: ids outside the ones sent are dropped, text is cleaned.

export async function advise(deps: ImportDeps, req: AdviseRequest): Promise<AdviseResult> {
  const parsed = AdviseRequestSchema.safeParse(req);
  if (!parsed.success) throw new ImportError('bad_request', 400, 'invalid request');
  let body: unknown;
  if (hasPersonalGeminiKey()) {
    try {
      const pending = directAdvise(parsed.data, deps.fetch);
      deps.onSent?.();
      body = await pending;
    } catch (e) {
      // Bug 1113b-1: this used to swallow every error and re-run the photo through the Worker on
      // the same key, so a rejected key or a timeout ended as the Worker's "the AI didn't answer".
      if (!shouldRetryOnWorker(e)) throw e;
      body = await call(deps, '/ai/advise', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
    }
  } else {
    body = await call(deps, '/ai/advise', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
  }
  const res = adviseResultSchema(adviseContextOf(parsed.data)).safeParse(body);
  if (!res.success) throw new ImportError('ai_bad_output', 502, 'bad response');
  return res.data;
}

export function adviseErrorMessage(e: unknown): string {
  const text = adviseErrorText(e);
  // Bug 1113b-1: the id matches the Worker's log line, so a report can be traced.
  const rid = e instanceof ImportError ? e.requestId : undefined;
  return rid ? `${text} (מזהה לבירור: ${rid})` : text;
}

function adviseErrorText(e: unknown): string {
  const code = e instanceof ImportError ? e.code : 'unknown';
  const wait = e instanceof ImportError ? e.retryAfterSec : undefined;
  const inSec = wait ? ` בעוד ${wait} שניות` : ' בעוד כמה דקות';
  const personal = hasPersonalGeminiKey();
  switch (code) {
    case 'daily_limit_exceeded':
      // The Worker's per-user daily cap on the family's shared key (S6); the same words as its own message.
      return 'הגעתם למכסת ה-AI היומית למשתמש. נסו שוב מחר או הגדירו מפתח Gemini אישי בהגדרות החשבון.';
    case 'ai_quota':
      return personal
        ? `המכסה של מפתח ה-Gemini האישי שלכם נגמרה לעכשיו. אפשר לשאול שוב${inSec}, או לבדוק את המכסה והחיוב ב-Google AI Studio.`
        : `המכסה החינמית של ה-AI נגמרה לעכשיו. אפשר לשאול שוב${inSec}.`;
    case 'ai_key_rejected':
      return 'Google דחתה את מפתח ה-Gemini האישי שלכם. כדאי לבדוק את המפתח בהגדרות (או להסיר אותו ולהשתמש במפתח של המשפחה).';
    case 'ai_model_unavailable':
      return 'המודל שנבחר למפתח האישי לא זמין יותר בחשבון הזה. אפשר להריץ שוב את בדיקת המפתח בהגדרות כדי לבחור מודל אחר.';
    case 'ai_image_rejected':
      return 'ה-AI לא הצליח לקרוא את התמונה. אפשר לצלם שוב באור טוב יותר, או לכתוב מה יש במקרר.';
    case 'upstream_timeout':
      if (e instanceof ImportError && e.message.includes('Firestore returned 429')) {
        return 'מכסת הקריאות היומית של מסד הנתונים (Firebase חינמי) הסתיימה להיום. אפשר להזין מפתח Gemini אישי בהגדרות או להמתין לאיפוס המכסה היומית.';
      }
      return 'ה-AI לא הספיק לענות בזמן (תמונה לוקחת לו יותר זמן מטקסט). אפשר לנסות שוב בעוד רגע, או לכתוב את הרכיבים במקום התמונה.';
    case 'ai_busy':
      return `שירות ה-AI של Google עמוס כרגע. זה בדרך כלל עובר תוך כמה דקות, אפשר לשאול שוב${inSec}.`;
    case 'rate_limited':
      return `יותר מדי שאלות ברצף. אפשר לשאול שוב${inSec}.`;
    case 'ai_unavailable':
      return 'היועץ לא זמין כרגע. אפשר לחפש בספר בינתיים.';
    case 'ai_bad_output':
    case 'ai_blocked':
      return 'לא הצלחנו לקבל תשובה מסודרת. אפשר לנסח אחרת ולנסות שוב.';
    case 'payload_too_large':
      return 'התמונה גדולה מדי. אפשר לנסות תמונה אחרת.';
    case 'forbidden':
      return 'רק בני המשפחה של הספר הזה יכולים להשתמש ביועץ.';
    case 'unauthenticated':
    case 'email_unverified':
      return 'צריך להתחבר מחדש כדי להשתמש ביועץ.';
    case 'network':
      return 'אין חיבור לרשת. היועץ צריך חיבור.';
    case 'upstream':
      if (e instanceof ImportError && e.message.includes('Firestore returned 429')) {
        return 'מכסת הקריאות היומית של מסד הנתונים (Firebase חינמי) הסתיימה להיום. אפשר להזין מפתח Gemini אישי בהגדרות או להמתין לאיפוס המכסה היומית.';
      }
      return 'שירות ה-AI החזיר שגיאה זמנית. אפשר לנסות שוב בעוד רגע.';
    case 'bad_request':
      return 'משהו בשאלה לא תקין. אפשר לקצר ולנסות שוב.';
    default:
      return 'משהו השתבש. אפשר לנסות שוב.';
  }
}
