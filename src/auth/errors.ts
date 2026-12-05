// Hebrew, friendly messages for auth failures (PLAN.md §12.4). Never show raw Firebase text.

const MESSAGES: Record<string, string> = {
  // Spark allows only 5 sign-in emails a day for the whole project (PLAN.md §4.1).
  'auth/quota-exceeded': 'הגענו למכסת המיילים היומית של האתר. נסו שוב מחר, או התחברו עם Google.',
  'auth/too-many-requests': 'היו יותר מדי ניסיונות. חכו כמה דקות ונסו שוב, או התחברו עם Google.',
  'auth/invalid-email': 'כתובת המייל לא נראית תקינה. בדקו אותה ונסו שוב.',
  'auth/missing-email': 'כתבו כתובת מייל.',
  'auth/invalid-action-code': 'הקישור כבר שומש או שאינו תקין. בקשו קישור חדש.',
  'auth/expired-action-code': 'פג תוקף הקישור. בקשו קישור חדש.',
  'auth/network-request-failed': 'אין חיבור לרשת. בדקו את החיבור ונסו שוב.',
  'auth/popup-blocked': 'הדפדפן חסם את חלון ההתחברות. אפשרו חלונות קופצים ונסו שוב.',
  'auth/user-disabled': 'החשבון הזה הושבת. פנו למנהל המשפחה.',
  'auth/account-exists-with-different-credential':
    'הכתובת הזאת כבר רשומה עם קישור במייל. התחברו עם קישור במייל, ואז חברו את Google מתפריט המשתמש.',
  'auth/credential-already-in-use': 'חשבון ה-Google הזה כבר מחובר למשתמש אחר.',
  'auth/provider-already-linked': 'חשבון Google כבר מחובר למשתמש שלכם.',
  'auth/unauthorized-domain': 'ההתחברות לא מותרת מהכתובת הזאת.',
};

const SILENT = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']);

function codeOf(e: unknown): string | undefined {
  return typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : undefined;
}

export function authErrorMessage(e: unknown): string {
  const code = codeOf(e);
  return (code && MESSAGES[code]) || 'משהו השתבש בהתחברות. נסו שוב בעוד רגע.';
}

export function isSilentAuthError(e: unknown): boolean {
  const code = codeOf(e);
  return code !== undefined && SILENT.has(code);
}

/** Firestore permission/availability errors in Hebrew. */
export function dataErrorMessage(e: unknown): string {
  switch (codeOf(e)) {
    case 'permission-denied':
      return 'אין לכם הרשאה לפעולה הזאת.';
    case 'unavailable':
      return 'אין חיבור לשרת כרגע. השינוי יישמר כשהחיבור יחזור.';
    case 'not-found':
      return 'הפריט לא נמצא.';
    // A write of a recipe created a moment ago waits for the create's server times (src/recipes/saveOrchestrator.ts).
    case 'cookbook/create-not-confirmed':
      return 'המתכון נוצר זה עתה ועוד לא הגיע לשרת (החיבור איטי או מנותק). נסו שוב בעוד רגע.';
    case 'cookbook/create-refused':
      return 'המתכון כבר לא קיים בשרת.';
    default:
      return 'משהו השתבש. נסו שוב בעוד רגע.';
  }
}
